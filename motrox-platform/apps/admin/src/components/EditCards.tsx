import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { PhotoPicker } from './PhotoPicker';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Badge } from './ui/select';
import { Textarea } from './ui/textarea';
import { largestImage, mediaUrl, videoFile } from '../lib/media';
import {
  defaultScope, effectiveImage, effectiveMeta, effectiveText, fileName, imageEditValue, seoHint, shapeWarning, siteUrl, textProblem,
  type ImageSlot, type MetaName, type MetaSlot, type OverrideKind, type OverrideMap, type Pick, type Scope, type TextSlot, type UploadedMedia, type VideoSlot,
} from '../lib/slots';

// The edit cards used by the page editor and the Shared sections screen: one card per piece of text, photo or video.

export interface Store {
  edits: OverrideMap;
  save(key: string, kind: OverrideKind, value: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export const EDITED = <Badge className="bg-amber-100 normal-case text-amber-900">Edited (draft)</Badge>;

export function Buttons({ dirty, busy, edited, onSave, onReset, error }: { dirty: boolean; busy: boolean; edited: boolean; onSave: () => void; onReset: () => void; error: string | null }) {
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

export function ScopePick({ scope, setScope, places, noun }: { scope: Scope; setScope: (s: Scope) => void; places: number; noun: string }) {
  if (places < 2) return null;
  return (
    <fieldset className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      <legend className="sr-only">Where to change it</legend>
      <label className="flex items-center gap-2"><input type="radio" className="accent-red" checked={scope === 'place'} onChange={() => setScope('place')} /> Only here</label>
      <label className="flex items-center gap-2"><input type="radio" className="accent-red" checked={scope === 'everywhere'} onChange={() => setScope('everywhere')} /> Everywhere this {noun} appears ({places} places)</label>
    </fieldset>
  );
}

export function TextCard({ slot, store, onDraft }: { slot: TextSlot; store: Store; onDraft?: (text: string | null) => void }) {
  const view = effectiveText(slot, store.edits);
  const [value, setValue] = useState(view.text);
  const [scope, setScope] = useState<Scope>(view.source === 'everywhere' ? 'everywhere' : view.source === 'place' ? 'place' : defaultScope(slot));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setValue(view.text); onDraft?.(null); }, [view.text]); // eslint-disable-line react-hooks/exhaustive-deps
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
        <p className="mt-1 text-gunmetal">{slot.managed === 'gallery' ? <>Changed under <Link to="/content/gallery" className="font-medium text-red hover:underline">Gallery</Link>.</> : slot.managed === 'blog' ? <>Changed under <Link to="/content/blog" className="font-medium text-red hover:underline">Blog</Link>.</> : slot.managed === 'reviews' ? <>Changed under <Link to="/content/reviews" className="font-medium text-red hover:underline">Reviews</Link>.</> : <>Changed under <Link to="/content/site" className="font-medium text-red hover:underline">Site details</Link>, so it stays the same on every page.</>}</p>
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
      <Textarea aria-label={`${slot.label}: ${slot.text.slice(0, 40)}`} rows={Math.min(8, Math.max(2, Math.ceil(value.length / 80)))} className="min-h-0" value={value} onChange={(e) => { setValue(e.target.value); onDraft?.(e.target.value); }} />
      <ScopePick scope={scope} setScope={setScope} places={slot.places} noun="text" />
      {view.source !== 'original' ? <p className="text-sm text-gunmetal">Original: {slot.text}</p> : null}
      <Buttons dirty={dirty} busy={busy} edited={view.source !== 'original'} onSave={save} onReset={reset} error={error} />
    </li>
  );
}

export const uploadedImageUrl = (m: UploadedMedia) => { const f = largestImage(m); return f ? mediaUrl(m.id, f.file) : ''; };

export function ImageCard({ slot, store, uploaded, everywhere, pages, compact }: { slot: ImageSlot; store: Store; uploaded: Map<string, UploadedMedia>; everywhere?: boolean; pages?: number; compact?: boolean }) {
  if (slot.managed) return <ManagedImage slot={slot} />;
  return <EditableImageCard slot={slot} store={store} uploaded={uploaded} everywhere={everywhere} pages={pages} compact={compact} />;
}

export function ManagedImage({ slot }: { slot: ImageSlot }) {
  return (
    <li className="flex items-center gap-4 rounded-xl border border-concrete bg-paper p-3 text-sm">
      <img src={siteUrl(slot.src)} alt={slot.alt} loading="lazy" className="h-16 w-16 rounded-lg bg-concrete object-cover" />
      <p className="text-gunmetal">{slot.managed === 'blog' ? <>{fileName(slot.src)} belongs to a blog post. Change it under <Link to="/content/blog" className="font-medium text-red hover:underline">Blog</Link>.</> : <>{fileName(slot.src)} is part of the gallery. Change it under <Link to="/content/gallery" className="font-medium text-red hover:underline">Gallery</Link>.</>}</p>
    </li>
  );
}

export function EditableImageCard({ slot, store, uploaded, everywhere, pages, compact }: { slot: ImageSlot; store: Store; uploaded: Map<string, UploadedMedia>; everywhere?: boolean; pages?: number; compact?: boolean }) {
  const view = effectiveImage(slot, store.edits);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [alt, setAlt] = useState(view.alt);
  const [scope, setScope] = useState<Scope>(everywhere || view.source === 'everywhere' ? 'everywhere' : 'place');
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
        <span className="normal-case">· {fileName(slot.src)}{pages ? ` · on ${pages} pages` : slot.places > 1 ? ` · used in ${slot.places} places` : ''}</span>
        {view.source !== 'original' ? EDITED : null}
      </div>
      <div className={compact ? 'flex flex-col gap-4' : 'flex flex-col gap-4 sm:flex-row'}>
        {shownUrl ? <img src={shownUrl} alt={alt || 'No description yet'} className={`h-40 w-full rounded-lg bg-concrete object-contain ${compact ? '' : 'sm:w-56'}`} loading="lazy" /> : <span className={`grid h-40 w-full place-items-center rounded-lg bg-concrete text-sm text-gunmetal ${compact ? '' : 'sm:w-56'}`}>Preview not available</span>}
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

export function VideoCard({ slot, store, uploaded }: { slot: VideoSlot; store: Store; uploaded: Map<string, UploadedMedia> }) {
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

export function MetaField({ slot, name, label, help, store, multiline }: { slot: MetaSlot; name: 'title' | 'description'; label: string; help: string; store: Store; multiline?: boolean }) {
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
      <p className={hint ? 'text-sm text-amber-900' : 'text-sm text-gunmetal'}>{hint ?? `${value.trim().length} characters. ${help}`}</p>
      {view.edited ? <p className="text-sm text-gunmetal">Original: {slot.text}</p> : null}
      <Buttons dirty={dirty} busy={busy} edited={view.edited} onSave={save} onReset={reset} error={error} />
    </div>
  );
}

export const META: { name: MetaName; label: string; help: string; multiline?: boolean }[] = [
  { name: 'title', label: 'Page title (browser tab and Google)', help: 'The social-sharing titles follow this one when they matched it.' },
  { name: 'description', label: 'Description Google shows under the title', help: 'The social-sharing descriptions follow this one when they matched it.', multiline: true },
];
