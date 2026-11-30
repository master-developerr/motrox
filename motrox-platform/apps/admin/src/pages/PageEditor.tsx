import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { loadOverrides, loadPage, removeOverrides, saveOverride } from '../lib/overrides';
import { largestImage, loadUploaded, mediaUrl, videoFile } from '../lib/media';
import {
  defaultScope, effectiveImage, effectiveMeta, effectiveText, fileName, imageEditValue, regionOrder, seoHint, shapeWarning, siteUrl, textProblem,
  type ImageSlot, type MetaName, type MetaSlot, type Override, type OverrideKind, type OverrideMap, type PageManifest, type Pick, type Scope, type TextSlot, type UploadedMedia, type VideoSlot,
} from '../lib/slots';

interface Store {
  edits: OverrideMap;
  save(key: string, kind: OverrideKind, value: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

const EDITED = <Badge className="bg-amber-100 normal-case text-amber-900">Edited (draft)</Badge>;

function Buttons({ dirty, busy, edited, onSave, onReset, error }: { dirty: boolean; busy: boolean; edited: boolean; onSave: () => void; onReset: () => void; error: string | null }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!dirty || busy} onClick={onSave}>{busy ? 'Saving…' : 'Save'}</Button>
        {edited ? <Button size="sm" variant="ghost" disabled={busy} onClick={onReset}>Reset to the original</Button> : null}
        {!dirty && !edited ? <span className="text-sm text-gunmetal">Nothing changed.</span> : null}
      </div>
      {error ? <p className="text-sm font-medium text-red-deep" role="alert">{error}</p> : null}
    </div>
  );
}

function ScopePick({ scope, setScope, places, noun }: { scope: Scope; setScope: (s: Scope) => void; places: number; noun: string }) {
  if (places < 2) return null;
  return (
    <fieldset className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      <legend className="sr-only">Where to change it</legend>
      <label className="flex items-center gap-2"><input type="radio" className="accent-red" checked={scope === 'place'} onChange={() => setScope('place')} /> Only here</label>
      <label className="flex items-center gap-2"><input type="radio" className="accent-red" checked={scope === 'everywhere'} onChange={() => setScope('everywhere')} /> Everywhere this {noun} appears ({places} places)</label>
    </fieldset>
  );
}

function MetaField({ slot, name, label, help, store, multiline }: { slot: MetaSlot; name: 'title' | 'description'; label: string; help: string; store: Store; multiline?: boolean }) {
  const view = effectiveMeta(slot, store.edits);
  const [value, setValue] = useState(view.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(view.text), [view.text]);
  const dirty = value.trim() !== view.text;
  const hint = seoHint(name, value);

  async function save() {
    const problem = textProblem(value, 'meta');
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      if (value.trim() === slot.text) await store.remove([slot.key]);
      else await store.save(slot.key, 'meta', { text: value.trim() });
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function reset() {
    setBusy(true);
    try { await store.remove([slot.key]); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2"><Label htmlFor={slot.key}>{label}</Label>{view.edited ? EDITED : null}</div>
      {multiline ? <Textarea id={slot.key} rows={3} value={value} onChange={(e) => setValue(e.target.value)} /> : <Input id={slot.key} value={value} onChange={(e) => setValue(e.target.value)} />}
      <p className={hint ? 'text-sm text-amber-900' : 'text-sm text-gunmetal'}>{value.trim().length} characters. {hint ?? help}</p>
      {view.edited ? <p className="text-sm text-gunmetal">Original: {slot.text}</p> : null}
      <Buttons dirty={dirty} busy={busy} edited={view.edited} onSave={save} onReset={reset} error={error} />
    </div>
  );
}

function TextCard({ slot, store }: { slot: TextSlot; store: Store }) {
  const view = effectiveText(slot, store.edits);
  const [value, setValue] = useState(view.text);
  const [scope, setScope] = useState<Scope>(view.source === 'everywhere' ? 'everywhere' : view.source === 'place' ? 'place' : defaultScope(slot));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(view.text), [view.text]);
  const dirty = value.trim() !== view.text;

  async function save() {
    const problem = textProblem(value, 'text');
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const key = scope === 'place' ? slot.key : slot.gkey;
      const other = scope === 'place' ? null : slot.key;
      if (value.trim() === slot.text) await store.remove([key, ...(other ? [other] : [])].filter((k) => store.edits.has(k)));
      else {
        await store.save(key, 'text', { text: value.trim() });
        if (other && store.edits.has(other)) await store.remove([other]);
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function reset() {
    setBusy(true);
    try { await store.remove([slot.key, slot.gkey].filter((k) => store.edits.has(k))); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  if (slot.managed) {
    return (
      <li className="rounded-xl border border-concrete bg-paper p-4 text-sm">
        <span className="text-xs uppercase tracking-wide text-gunmetal">{slot.label}</span>
        <p className="mt-1">{slot.text}</p>
        <p className="mt-1 text-gunmetal">{slot.managed === 'gallery' ? <>Changed under <Link to="/content/gallery" className="font-medium text-red hover:underline">Gallery</Link>.</> : slot.managed === 'blog' ? <>Changed under <Link to="/content/blog" className="font-medium text-red hover:underline">Blog</Link>.</> : <>Changed under <Link to="/content/site" className="font-medium text-red hover:underline">Site details</Link>, so it stays the same on every page.</>}</p>
      </li>
    );
  }
  return (
    <li className="space-y-2 rounded-xl border border-concrete bg-white p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-gunmetal">
        <span>{slot.label}</span>
        {slot.pages > 1 ? <span className="normal-case">· on {slot.pages} pages</span> : null}
        {view.source !== 'original' ? EDITED : null}
      </div>
      <Textarea aria-label={`${slot.label}: ${slot.text.slice(0, 40)}`} rows={Math.min(8, Math.max(2, Math.ceil(value.length / 80)))} className="min-h-0" value={value} onChange={(e) => setValue(e.target.value)} />
      <ScopePick scope={scope} setScope={setScope} places={slot.places} noun="text" />
      {view.source !== 'original' ? <p className="text-sm text-gunmetal">Original: {slot.text}</p> : null}
      <Buttons dirty={dirty} busy={busy} edited={view.source !== 'original'} onSave={save} onReset={reset} error={error} />
    </li>
  );
}

const uploadedImageUrl = (m: UploadedMedia) => { const f = largestImage(m); return f ? mediaUrl(m.id, f.file) : ''; };

function ImageCard({ slot, store, uploaded }: { slot: ImageSlot; store: Store; uploaded: Map<string, UploadedMedia> }) {
  if (slot.managed) return <ManagedImage slot={slot} />;
  return <EditableImageCard slot={slot} store={store} uploaded={uploaded} />;
}

function ManagedImage({ slot }: { slot: ImageSlot }) {
  return (
    <li className="flex items-center gap-4 rounded-xl border border-concrete bg-paper p-3 text-sm">
      <img src={siteUrl(slot.src)} alt={slot.alt} loading="lazy" className="h-16 w-16 rounded-lg bg-concrete object-cover" />
      <p className="text-gunmetal">{slot.managed === 'blog' ? <>{fileName(slot.src)} belongs to a blog post. Change it under <Link to="/content/blog" className="font-medium text-red hover:underline">Blog</Link>.</> : <>{fileName(slot.src)} is part of the gallery. Change it under <Link to="/content/gallery" className="font-medium text-red hover:underline">Gallery</Link>.</>}</p>
    </li>
  );
}

function EditableImageCard({ slot, store, uploaded }: { slot: ImageSlot; store: Store; uploaded: Map<string, UploadedMedia> }) {
  const view = effectiveImage(slot, store.edits);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [alt, setAlt] = useState(view.alt);
  const [scope, setScope] = useState<Scope>(view.source === 'everywhere' ? 'everywhere' : 'place');
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setAlt(view.alt), [view.alt]);
  const altChanged = alt.trim() !== view.alt;
  const dirty = picked !== null || altChanged;
  const warning = picked ? shapeWarning({ width: slot.width, height: slot.height }, picked.type === 'site' ? picked.entry : picked.media) : null;

  async function save() {
    const problem = textProblem(alt, 'alt');
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const value = imageEditValue({ picked, altChanged, alt, scope, slot, edits: store.edits });
      const key = scope === 'place' ? slot.key : slot.gkey;
      await store.save(key, 'image', value);
      if (scope === 'everywhere' && store.edits.has(slot.key)) await store.remove([slot.key]);
      setPicked(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function reset() {
    setBusy(true);
    try { await store.remove([slot.key, slot.gkey].filter((k) => store.edits.has(k))); setPicked(null); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  const viewMedia = view.mediaId ? uploaded.get(view.mediaId) : undefined;
  const shownUrl = picked ? (picked.type === 'site' ? siteUrl(picked.entry.src) : uploadedImageUrl(picked.media)) : viewMedia ? uploadedImageUrl(viewMedia) : view.mediaId ? '' : siteUrl(view.src);
  const pickedName = picked ? (picked.type === 'site' ? fileName(picked.entry.src) : picked.media.name) : null;
  const nowName = viewMedia ? viewMedia.name : view.mediaId ? 'an uploaded photo' : fileName(view.src);
  const replaced = view.source !== 'original' && (view.mediaId !== null || typeof view.edit?.value.src === 'string');
  return (
    <li className="space-y-3 rounded-xl border border-concrete bg-white p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-gunmetal">
        <span>Photo</span>
        <span className="normal-case">· {fileName(slot.src)}{slot.places > 1 ? ` · used in ${slot.places} places` : ''}</span>
        {view.source !== 'original' ? EDITED : null}
      </div>
      <div className="flex flex-col gap-4 sm:flex-row">
        {shownUrl ? <img src={shownUrl} alt={alt || 'No description yet'} className="h-40 w-full rounded-lg bg-concrete object-contain sm:w-56" loading="lazy" /> : <span className="grid h-40 w-full place-items-center rounded-lg bg-concrete text-sm text-gunmetal sm:w-56">Preview not available</span>}
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor={`${slot.key}-alt`}>Description of the photo (alt text)</Label>
          <Input id={`${slot.key}-alt`} value={alt} maxLength={300} onChange={(e) => setAlt(e.target.value)} />
          <p className="text-sm text-gunmetal">Describe what the photo shows. It is read aloud to people who cannot see it and helps Google understand the page.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setChoosing((c) => !c)}>{picked || replaced ? 'Choose a different photo' : 'Replace the photo'}</Button>
            {pickedName ? <span className="text-sm">New: <b>{pickedName}</b></span> : replaced ? <span className="text-sm">Now showing: <b>{nowName}</b></span> : null}
          </div>
          {warning ? <p className="text-sm text-amber-900" role="status">{warning}</p> : null}
          <ScopePick scope={scope} setScope={setScope} places={slot.places} noun="photo" />
        </div>
      </div>
      {choosing ? <PhotoPicker current={picked ? (picked.type === 'site' ? picked.entry.src : picked.media.id) : view.mediaId ?? view.src} onPick={(p) => { setPicked(p); if (p.type === 'upload' && !alt.trim() && p.media.alt) setAlt(p.media.alt); setChoosing(false); }} onClose={() => setChoosing(false)} /> : null}
      {view.source !== 'original' ? <p className="text-sm text-gunmetal">Original: {fileName(slot.src)}{slot.alt ? ` · “${slot.alt}”` : ''}</p> : null}
      <Buttons dirty={dirty} busy={busy} edited={view.source !== 'original'} onSave={save} onReset={reset} error={error} />
    </li>
  );
}

function VideoCard({ slot, store, uploaded }: { slot: VideoSlot; store: Store; uploaded: Map<string, UploadedMedia> }) {
  const edit = store.edits.get(slot.key) ?? store.edits.get(slot.gkey);
  const currentId = typeof edit?.value.media === 'string' ? edit.value.media : null;
  const current = currentId ? uploaded.get(currentId) : undefined;
  const [picked, setPicked] = useState<UploadedMedia | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = picked ?? current;
  const file = shown ? videoFile(shown) : undefined;
  const poster = shown?.files.find((f) => f.role === 'poster');

  async function save() {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await store.save(slot.key, 'video', { media: picked.id });
      if (store.edits.has(slot.gkey)) await store.remove([slot.gkey]);
      setPicked(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function reset() {
    setBusy(true);
    try { await store.remove([slot.key, slot.gkey].filter((k) => store.edits.has(k))); setPicked(null); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <li className="space-y-3 rounded-xl border border-concrete bg-white p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-gunmetal">
        <span>Background video</span>
        {edit ? EDITED : null}
      </div>
      <div className="flex flex-col gap-4 sm:flex-row">
        {shown && file ? (
          <video src={mediaUrl(shown.id, file.file)} poster={poster ? mediaUrl(shown.id, poster.file) : undefined} controls muted preload="metadata" className="max-h-48 w-full rounded-lg bg-carbon sm:w-72" />
        ) : (
          <span className="grid h-32 w-full place-items-center rounded-lg bg-concrete px-4 text-center text-sm text-gunmetal sm:w-72">
            {slot.missing ? 'No video yet. This spot is waiting for one.' : 'The video that comes with the page'}
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p className="text-gunmetal">{shown ? <>Showing <b className="text-carbon">{shown.name}</b>.</> : slot.missing ? 'Visitors see the still picture until you add a video.' : 'Visitors see the video that comes with the page.'}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setChoosing((c) => !c)}>{shown ? 'Choose a different video' : 'Add a video'}</Button>
        </div>
      </div>
      {choosing ? <PhotoPicker kind="video" current={shown?.id} onPick={(p) => { if (p.type === 'upload') setPicked(p.media); setChoosing(false); }} onClose={() => setChoosing(false)} /> : null}
      <Buttons dirty={picked !== null} busy={busy} edited={!!edit} onSave={save} onReset={reset} error={error} />
    </li>
  );
}

const META: { name: MetaName; label: string; help: string; multiline?: boolean }[] = [
  { name: 'title', label: 'Page title (browser tab and Google)', help: 'The social-sharing titles follow this one when they matched it.' },
  { name: 'description', label: 'Description Google shows under the title', help: 'The social-sharing descriptions follow this one when they matched it.', multiline: true },
];

function PageEditorContent() {
  const { '*': page = '' } = useParams();
  const [data, setData] = useState<PageManifest | null>(null);
  const [edits, setEdits] = useState<OverrideMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [uploaded, setUploaded] = useState<Map<string, UploadedMedia>>(new Map());

  useEffect(() => {
    setData(null);
    setError(null);
    Promise.all([loadPage(page), loadOverrides()])
      .then(([d, e]) => { setData(d); setEdits(e); })
      .catch(() => setError('Could not load this page. Go back and try again.'));
    loadUploaded().then((list) => setUploaded(new Map(list.map((m) => [m.id, m])))).catch(() => undefined);
  }, [page]);

  const store = useMemo<Store | null>(() => {
    if (!edits) return null;
    return {
      edits,
      async save(key, kind, value) {
        await saveOverride(key, kind, value);
        setEdits((prev) => new Map(prev ?? []).set(key, { key, kind, value } as Override));
      },
      async remove(keys) {
        await removeOverrides(keys);
        setEdits((prev) => {
          const m = new Map(prev ?? []);
          keys.forEach((k) => m.delete(k));
          return m;
        });
      },
    };
  }, [edits]);

  const match = useCallback((t: TextSlot) => {
    const term = q.trim().toLowerCase();
    if (!term || !store) return true;
    return t.text.toLowerCase().includes(term) || effectiveText(t, store.edits).text.toLowerCase().includes(term);
  }, [q, store]);

  if (!data || !store) {
    return (
      <div className="space-y-4">
        <Link to="/content/pages" className="text-sm font-medium text-red hover:underline">← All pages</Link>
        {error ? <FormError message={error} /> : <p className="text-gunmetal" role="status">Loading…</p>}
      </div>
    );
  }

  const mainTexts = data.texts.filter((t) => t.region === 'Page' && match(t));
  const otherRegions = regionOrder.filter((r) => r !== 'Page').map((r) => ({ r, items: data.texts.filter((t) => t.region === r && match(t)) })).filter((g) => g.items.length);

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content/pages" className="text-sm font-medium text-red hover:underline">← All pages</Link>
        <h1 className="mt-1 text-3xl">{data.title}</h1>
        <p className="mt-1 text-sm text-gunmetal">
          <span className="font-mono">{data.page}</span> ·{' '}
          <a href={siteUrl(data.page)} target="_blank" rel="noopener noreferrer" className="font-medium text-red hover:underline">View the live page</a>
        </p>
        <p className="mt-2 max-w-3xl text-gunmetal">Changes are saved as a draft. Visitors see them only after an owner publishes on the Content screen.</p>
      </div>

      {data.managedBy === 'blog' ? (
        <p className="rounded-xl border border-concrete bg-paper px-4 py-3 text-sm" role="status">
          This page is made from the <Link to="/content/blog" className="font-medium text-red hover:underline">Blog</Link> screen. Its title, description, photo and article are changed there. The menu and footer below are shared with every page and can be changed here.
        </p>
      ) : (
      <Card>
        <CardHeader>
          <CardTitle>Title and search description</CardTitle>
          <CardDescription>What Google and social media show for this page.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {META.map((m) => (data.meta[m.name] ? <MetaField key={m.name} slot={data.meta[m.name]!} name={m.name as 'title' | 'description'} label={m.label} help={m.help} multiline={m.multiline} store={store} /> : null))}
        </CardContent>
      </Card>
      )}

      {data.videos.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-2xl">Video <span className="text-base font-normal text-gunmetal">({data.videos.length})</span></h2>
          <ul className="space-y-4">{data.videos.map((s) => <VideoCard key={s.key} slot={s} store={store} uploaded={uploaded} />)}</ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-2xl">Photos <span className="text-base font-normal text-gunmetal">({data.images.length})</span></h2>
        {data.images.length === 0 ? <p className="text-gunmetal">This page has no photos.</p> : <ul className="space-y-4">{data.images.map((s) => <ImageCard key={s.key} slot={s} store={store} uploaded={uploaded} />)}</ul>}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl">Text <span className="text-base font-normal text-gunmetal">({data.texts.length})</span></h2>
          <Input className="max-w-xs" placeholder="Find text on this page" aria-label="Find text on this page" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <p className="max-w-3xl text-sm text-gunmetal">Each box is one piece of text, in the order it appears. Headings, buttons and menu items are here too. Formatting (colours, bold, links) stays as designed; only the words change.</p>
        {mainTexts.length === 0 ? <p className="text-gunmetal">{q ? 'No text on this page matches.' : 'No text.'}</p> : <ul className="space-y-3">{mainTexts.map((t) => <TextCard key={t.key} slot={t} store={store} />)}</ul>}
        {otherRegions.map((g) => (
          <details key={g.r} className="rounded-2xl border border-concrete bg-white p-4" open={!!q}>
            <summary className="cursor-pointer text-lg font-semibold">{g.r === 'Menu' ? 'Menu' : g.r === 'Form' ? 'Enquiry form' : g.r} <span className="text-sm font-normal text-gunmetal">({g.items.length}; most are shared with every page)</span></summary>
            <ul className="mt-3 space-y-3">{g.items.map((t) => <TextCard key={t.key} slot={t} store={store} />)}</ul>
          </details>
        ))}
      </section>
    </div>
  );
}

export function PageEditor() {
  return <Protected>{() => <PageEditorContent />}</Protected>;
}
