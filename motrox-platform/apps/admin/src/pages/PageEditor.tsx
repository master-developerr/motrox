import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Badge } from '../components/ui/select';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { Buttons, EDITED, ImageCard, TextCard, VideoCard, type Store } from '../components/EditCards';
import { loadOverrides, loadPage, removeOverrides, saveOverride } from '../lib/overrides';
import { loadUploaded } from '../lib/media';
import {
  effectiveMeta, effectiveText, isSharedText, regionOrder, seoHint, siteUrl, textProblem,
  type MetaName, type MetaSlot, type Override, type OverrideKind, type OverrideMap, type PageManifest, type TextSlot, type UploadedMedia,
} from '../lib/slots';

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
      <p className={hint ? 'text-sm text-amber-900' : 'text-sm text-gunmetal'}>{hint ?? `${value.trim().length} characters. ${help}`}</p>
      {view.edited ? <p className="text-sm text-gunmetal">Original: {slot.text}</p> : null}
      <Buttons dirty={dirty} busy={busy} edited={view.edited} onSave={save} onReset={reset} error={error} />
    </div>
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

  // the menu, footer, enquiry form, logo and repeated photos are the same on every page: they are changed once under Shared sections
  const ownTexts = data.texts.filter((t) => !isSharedText(t));
  const ownImages = data.images.filter((i) => !i.shared);
  const hiddenShared = data.texts.length - ownTexts.length + data.images.length - ownImages.length;
  const mainTexts = ownTexts.filter((t) => t.region === 'Page' && match(t));
  const otherRegions = regionOrder.filter((r) => r !== 'Page').map((r) => ({ r, items: ownTexts.filter((t) => t.region === r && match(t)) })).filter((g) => g.items.length);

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

      {hiddenShared > 0 ? (
        <p className="rounded-xl border border-concrete bg-paper px-4 py-3 text-sm" role="status">
          This page also shows {hiddenShared} things that are the same on every page: the menu, footer, enquiry form, logo and a few repeated photos. They are changed once, for all pages, under{' '}
          <Link to="/content/shared" className="font-medium text-red hover:underline">Shared sections</Link>, so they are not listed here.
        </p>
      ) : null}

      {data.videos.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-2xl">Video <span className="text-base font-normal text-gunmetal">({data.videos.length})</span></h2>
          <ul className="space-y-4">{data.videos.map((s) => <VideoCard key={s.key} slot={s} store={store} uploaded={uploaded} />)}</ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-2xl">Photos <span className="text-base font-normal text-gunmetal">({ownImages.length})</span></h2>
        {ownImages.length === 0 ? <p className="text-gunmetal">This page has no photos of its own.</p> : <ul className="space-y-4">{ownImages.map((s) => <ImageCard key={s.key} slot={s} store={store} uploaded={uploaded} />)}</ul>}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl">Text <span className="text-base font-normal text-gunmetal">({ownTexts.length})</span></h2>
          <Input className="max-w-xs" placeholder="Find text on this page" aria-label="Find text on this page" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <p className="max-w-3xl text-sm text-gunmetal">Each box is one piece of text, in the order it appears. Headings, buttons and menu items are here too. Formatting (colours, bold, links) stays as designed; only the words change.</p>
        {mainTexts.length === 0 ? <p className="text-gunmetal">{q ? 'No text on this page matches.' : 'No text.'}</p> : <ul className="space-y-3">{mainTexts.map((t) => <TextCard key={t.key} slot={t} store={store} />)}</ul>}
        {otherRegions.map((g) => (
          <details key={g.r} className="rounded-2xl border border-concrete bg-white p-4" open={!!q}>
            <summary className="cursor-pointer text-lg font-semibold">{g.r === 'Menu' ? 'Menu' : g.r === 'Form' ? 'Enquiry form' : g.r} <span className="text-sm font-normal text-gunmetal">({g.items.length})</span></summary>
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
