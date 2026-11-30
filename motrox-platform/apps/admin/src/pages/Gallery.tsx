import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge, Select } from '../components/ui/select';
import {
  captionProblem, categoryKey, CAPTION_MAX, fromWebsitePhoto, galleryErrorMessage, labelProblem, LAYOUT_OPTIONS, MAX_PHOTOS, moveId, nextPosition,
  sortItems, startingCaption, suggestLayout, type GalleryCategory, type GalleryItem,
} from '../lib/gallery';
import { largestImage, loadUploaded, mediaUrl, smallestImage } from '../lib/media';
import { siteUrl, type Pick, type UploadedMedia } from '../lib/slots';
import { supabase } from '../lib/supabase';

const ITEM_COLUMNS = 'id, position, src, full_src, w, h, media, caption, category, layout, visible';

function ItemRow({ item, index, last, categories, uploaded, onSave, onMove, onRemove, busy }: {
  item: GalleryItem; index: number; last: boolean; categories: GalleryCategory[]; uploaded: Map<string, UploadedMedia>;
  onSave: (id: number, patch: Partial<GalleryItem>) => Promise<string | null>; onMove: (id: number, d: -1 | 1) => void; onRemove: (id: number) => void; busy: boolean;
}) {
  const [caption, setCaption] = useState(item.caption);
  const [category, setCategory] = useState(item.category);
  const [layout, setLayout] = useState(item.layout);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setCaption(item.caption); setCategory(item.category); setLayout(item.layout); }, [item.caption, item.category, item.layout]);
  const dirty = caption.trim() !== item.caption || category !== item.category || layout !== item.layout;
  const media = item.media ? uploaded.get(item.media) : undefined;
  const thumb = item.media ? (media ? (() => { const f = smallestImage(media); return f ? mediaUrl(media.id, f.file) : ''; })() : '') : siteUrl(item.src ?? '');

  async function save() {
    const problem = captionProblem(caption);
    if (problem) return setError(problem);
    setError(await onSave(item.id, { caption: caption.trim(), category, layout }));
  }

  return (
    <li className={`flex flex-col gap-4 rounded-xl border bg-white p-4 sm:flex-row ${item.visible ? 'border-concrete' : 'border-dashed border-alloy bg-paper'}`}>
      <div className="flex shrink-0 gap-3 sm:flex-col">
        {thumb ? <img src={thumb} alt={item.caption} loading="lazy" className="h-28 w-28 rounded-lg bg-concrete object-cover" /> : <span className="grid h-28 w-28 place-items-center rounded-lg bg-concrete text-xs text-gunmetal">No preview</span>}
        <div className="flex items-center gap-1 sm:justify-center">
          <Button size="sm" variant="outline" className="h-9 px-3" disabled={busy || index === 0} onClick={() => onMove(item.id, -1)} aria-label={`Move photo ${index + 1} up`}>↑</Button>
          <Button size="sm" variant="outline" className="h-9 px-3" disabled={busy || last} onClick={() => onMove(item.id, 1)} aria-label={`Move photo ${index + 1} down`}>↓</Button>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-gunmetal">
          <span>Photo {index + 1}</span>
          {item.media ? <span className="normal-case">· uploaded</span> : null}
          {!item.visible ? <Badge className="bg-concrete normal-case text-gunmetal">Hidden</Badge> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`cap-${item.id}`}>Caption (also the description for people who cannot see the photo)</Label>
          <Input id={`cap-${item.id}`} value={caption} maxLength={CAPTION_MAX} onChange={(e) => setCaption(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">Category
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
          </label>
          <label className="flex items-center gap-2 text-sm">Tile shape
            <Select value={layout} onChange={(e) => setLayout(e.target.value)}>{LAYOUT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-red" checked={item.visible} disabled={busy} onChange={(e) => void onSave(item.id, { visible: e.target.checked })} />
            Show on the website
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!dirty || busy} onClick={save}>Save</Button>
          {confirm ? (
            <>
              <Button size="sm" variant="outline" className="border-red text-red-deep" disabled={busy} onClick={() => { setConfirm(false); onRemove(item.id); }}>Yes, remove this photo</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            </>
          ) : <Button size="sm" variant="ghost" className="text-red-deep" disabled={busy} onClick={() => setConfirm(true)}>Remove from the gallery</Button>}
        </div>
        {error ? <p className="text-sm font-medium text-red-deep" role="alert">{error}</p> : null}
      </div>
    </li>
  );
}

function GalleryContent() {
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [categories, setCategories] = useState<GalleryCategory[]>([]);
  const [uploaded, setUploaded] = useState<Map<string, UploadedMedia>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    const [i, c] = await Promise.all([
      supabase.from('gallery_items').select(ITEM_COLUMNS).order('position', { ascending: true }).order('id', { ascending: true }),
      supabase.from('gallery_categories').select('key, label, position').order('position', { ascending: true }).order('key', { ascending: true }),
    ]);
    if (i.error || c.error) return setError('Could not load the gallery. Reload the page.');
    setItems(sortItems((i.data ?? []) as GalleryItem[]));
    setCategories((c.data ?? []) as GalleryCategory[]);
  }, []);

  useEffect(() => {
    void load();
    loadUploaded().then((list) => setUploaded(new Map(list.map((m) => [m.id, m])))).catch(() => undefined);
  }, [load]);

  async function run(action: () => PromiseLike<{ error: { message?: string } | null }>, success?: string): Promise<string | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error: e } = await action();
    let message: string | null = null;
    if (e) { message = galleryErrorMessage(e.message); setError(message); } else if (success) setNotice(success);
    await load();
    setBusy(false);
    return message;
  }

  const save = (id: number, patch: Partial<GalleryItem>) => run(() => supabase.from('gallery_items').update(patch).eq('id', id));
  const remove = (id: number) => void run(() => supabase.from('gallery_items').delete().eq('id', id), 'Removed from the gallery (the photo itself is not deleted).');
  const move = (id: number, d: -1 | 1) => items && void run(() => supabase.rpc('reorder_gallery', { p_ids: moveId(items.map((x) => x.id), id, d) }));

  async function add(pick: Pick) {
    setPicking(false);
    if (!items || categories.length === 0) return setError('Add a category first.');
    try {
      const base = { position: nextPosition(items), category: categories[0]!.key, visible: true };
      if (pick.type === 'upload') {
        const f = largestImage(pick.media);
        await run(() => supabase.from('gallery_items').insert({ ...base, media: pick.media.id, caption: startingCaption(pick.media.alt, pick.media.name), layout: suggestLayout(f?.w, f?.h) }), 'Added to the end of the gallery. Check the caption and category.');
      } else {
        const p = fromWebsitePhoto(pick.entry);
        await run(() => supabase.from('gallery_items').insert({ ...base, src: p.src, full_src: p.full_src, w: p.w, h: p.h, caption: startingCaption(pick.entry.alts[0], pick.entry.src.split('/').pop() ?? ''), layout: suggestLayout(pick.entry.width, pick.entry.height) }), 'Added to the end of the gallery. Check the caption and category.');
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function addCategory() {
    const problem = labelProblem(newLabel);
    if (problem) return setError(problem);
    const message = await run(() => supabase.from('gallery_categories').insert({ key: categoryKey(newLabel, categories.map((c) => c.key)), label: newLabel.trim(), position: categories.length + 1 }), 'Category added.');
    if (!message) setNewLabel('');
  }
  const renameCategory = (key: string, label: string) => {
    const problem = labelProblem(label);
    if (problem) return setError(problem);
    void run(() => supabase.from('gallery_categories').update({ label: label.trim() }).eq('key', key));
  };

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items ?? []) m.set(i.category, (m.get(i.category) ?? 0) + 1);
    return m;
  }, [items]);
  const shownCount = (items ?? []).filter((i) => i.visible).length;
  const list = (items ?? []).filter((i) => filter === 'all' || i.category === filter);

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Gallery</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          The photos on the Gallery page, in the order they appear. Add photos you uploaded or any photo already on the website, write a caption, choose a category and a tile shape, hide a photo without losing it, or move it up and down. Changes are saved as a draft and go live when an owner publishes.
        </p>
        <p className="mt-1 text-sm text-gunmetal">{items ? `${shownCount} of ${items.length} photos shown on the website (up to ${MAX_PHOTOS}).` : ''}</p>
      </div>
      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle>Categories</CardTitle>
          <CardDescription>The filter buttons above the photos. A category with no visible photos is left out. Up to 12.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="grid gap-2 sm:grid-cols-2">
            {categories.map((c) => (
              <li key={c.key} className="flex items-center gap-2">
                <CategoryName category={c} count={counts.get(c.key) ?? 0} busy={busy} onRename={renameCategory} onDelete={(k) => void run(() => supabase.from('gallery_categories').delete().eq('key', k), 'Category removed.')} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-10 max-w-xs" placeholder="New category name" aria-label="New category name" maxLength={40} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
            <Button size="sm" variant="outline" disabled={busy || !newLabel.trim()} onClick={addCategory}>Add category</Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => setPicking((p) => !p)} disabled={busy}>Add a photo</Button>
        <label className="flex items-center gap-2 text-sm">Show
          <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All photos</option>
            {categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </Select>
        </label>
      </div>
      {picking ? <PhotoPicker onPick={(p) => void add(p)} onClose={() => setPicking(false)} /> : null}

      {!items && !error ? <p className="text-gunmetal" role="status">Loading…</p> : null}
      {items && items.length === 0 ? <p className="text-gunmetal">The gallery is empty. Add a photo.</p> : null}
      <ul className="space-y-3">
        {list.map((it) => {
          const index = (items ?? []).indexOf(it);
          return <ItemRow key={it.id} item={it} index={index} last={index === (items?.length ?? 0) - 1} categories={categories} uploaded={uploaded} onSave={save} onMove={move} onRemove={remove} busy={busy} />;
        })}
      </ul>
    </div>
  );
}

function CategoryName({ category, count, busy, onRename, onDelete }: { category: GalleryCategory; count: number; busy: boolean; onRename: (key: string, label: string) => void; onDelete: (key: string) => void }) {
  const [label, setLabel] = useState(category.label);
  useEffect(() => setLabel(category.label), [category.label]);
  return (
    <>
      <Input className="h-10" aria-label={`Name of the category ${category.label}`} maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} />
      <span className="whitespace-nowrap text-sm text-gunmetal">{count} {count === 1 ? 'photo' : 'photos'}</span>
      <Button size="sm" variant="outline" disabled={busy || label.trim() === category.label} onClick={() => onRename(category.key, label)}>Rename</Button>
      <Button size="sm" variant="ghost" className="text-red-deep" disabled={busy || count > 0} title={count > 0 ? 'Move or remove its photos first' : 'Remove this category'} onClick={() => onDelete(category.key)}>Remove</Button>
    </>
  );
}

export function Gallery() {
  return <Protected>{() => <GalleryContent />}</Protected>;
}
