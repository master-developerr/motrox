import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { ImageCard, TextCard } from '../components/EditCards';
import { Card, CardContent, CardDescription, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { useEditStore } from '../lib/useEditStore';
import { loadShared } from '../lib/overrides';
import { loadUploaded } from '../lib/media';
import { effectiveText, sharedImageSlot, sharedTextSlot, type SharedManifest, type UploadedMedia } from '../lib/slots';

// Shared sections (Phase 13): everything that is the same on every page, listed once and changed once.

export const TEXT_GROUPS: { id: string; title: string; regions: string[]; help: string }[] = [
  { id: 'top', title: 'Top bar', regions: ['Header'], help: 'The bar across the top of every page.' },
  { id: 'menu', title: 'Navigation menu', regions: ['Menu'], help: 'The menu links, on the top bar and in the phone menu.' },
  { id: 'side', title: 'Phone menu panel', regions: ['Side panel'], help: 'The panel that opens from the menu button on a phone.' },
  { id: 'footer', title: 'Footer', regions: ['Footer'], help: 'The links, headings and small print at the bottom of every page.' },
  { id: 'form', title: 'Enquiry form', regions: ['Form'], help: 'The labels, options and messages of the enquiry form.' },
  { id: 'other', title: 'Other text repeated on many pages', regions: ['Page'], help: 'Buttons and headings that appear on many pages, such as the call-to-action bands and the step numbers.' },
];

function SharedContent() {
  const { store, error } = useEditStore();
  const [data, setData] = useState<SharedManifest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<Map<string, UploadedMedia>>(new Map());
  const [q, setQ] = useState('');

  useEffect(() => {
    loadShared().then(setData).catch(() => setLoadError('Could not load the shared sections. Reload the page.'));
    loadUploaded().then((list) => setUploaded(new Map(list.map((m) => [m.id, m])))).catch(() => undefined);
  }, []);

  const term = q.trim().toLowerCase();
  const textGroups = useMemo(() => {
    if (!data || !store) return [];
    return TEXT_GROUPS.map((g) => ({
      ...g,
      items: data.texts.filter((t) => g.regions.includes(t.region)).filter((t) => {
        if (!term) return true;
        const slot = sharedTextSlot(t);
        return t.text.toLowerCase().includes(term) || effectiveText(slot, store.edits).text.toLowerCase().includes(term);
      }),
    })).filter((g) => g.items.length > 0);
  }, [data, store, term]);

  const brandImages = data?.images.filter((i) => i.regions.includes('Header') || i.regions.includes('Footer')) ?? [];
  const repeatedImages = data?.images.filter((i) => !i.regions.includes('Header') && !i.regions.includes('Footer')) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Shared sections</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          Everything here is the same on every page: the top bar and logo, the menu, the footer and the enquiry form. Change it once and it changes on all pages. Changes are saved as a draft and go live when an owner publishes.
        </p>
        <p className="mt-2 max-w-3xl text-sm text-gunmetal">
          The phone numbers, email and address are changed under <Link to="/content/site" className="font-medium text-red hover:underline">Site details</Link>.
        </p>
      </div>
      <FormError message={error ?? loadError} />
      {!data || !store ? (error || loadError ? null : <p className="text-gunmetal" role="status">Loading…</p>) : (
        <>
          {brandImages.length > 0 ? (
            <section className="space-y-3">
              <h2 className="text-2xl">Logo <span className="text-base font-normal text-gunmetal">(top bar, menu panel and footer)</span></h2>
              <ul className="space-y-4">{brandImages.map((i) => <ImageCard key={i.gkey} slot={sharedImageSlot(i)} store={store} uploaded={uploaded} everywhere pages={i.pages} />)}</ul>
            </section>
          ) : null}

          {repeatedImages.length > 0 ? (
            <details className="rounded-2xl border border-concrete bg-white p-4">
              <summary className="cursor-pointer text-lg font-semibold">Photos repeated on many pages <span className="text-sm font-normal text-gunmetal">({repeatedImages.length})</span></summary>
              <p className="mt-2 text-sm text-gunmetal">These photos appear on several pages, so a change here changes every place they are used.</p>
              <ul className="mt-3 space-y-4">{repeatedImages.map((i) => <ImageCard key={i.gkey} slot={sharedImageSlot(i)} store={store} uploaded={uploaded} everywhere pages={i.pages} />)}</ul>
            </details>
          ) : null}

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 className="text-2xl">Text <span className="text-base font-normal text-gunmetal">({data.texts.length})</span></h2>
              <Input className="max-w-xs" placeholder="Find text in shared sections" aria-label="Find text in shared sections" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {textGroups.length === 0 ? <p className="text-gunmetal">No shared text matches.</p> : null}
            {textGroups.map((g) => (
              <Card key={g.id}>
                <details open={!!term || g.id === 'menu'}>
                  <summary className="cursor-pointer px-6 py-4">
                    <CardTitle className="inline text-lg">{g.title}</CardTitle> <span className="text-sm text-gunmetal">({g.items.length})</span>
                    <CardDescription className="mt-1">{g.help}</CardDescription>
                  </summary>
                  <CardContent className="pt-0">
                    <ul className="space-y-3">{g.items.map((t) => <TextCard key={t.gkey} slot={sharedTextSlot(t)} store={store} />)}</ul>
                  </CardContent>
                </details>
              </Card>
            ))}
          </section>
        </>
      )}
    </div>
  );
}

export function Shared() {
  return <Protected>{() => <SharedContent />}</Protected>;
}
