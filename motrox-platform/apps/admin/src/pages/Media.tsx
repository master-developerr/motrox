import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { UploadPanel } from '../components/UploadPanel';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/select';
import { archiveMedia, largestImage, loadUploaded, mediaUrl, previewUrl, videoFile } from '../lib/media';
import { loadMedia, loadOverrides, removeOverrides, saveOverride } from '../lib/overrides';
import { fileName, formatBytes, fmtDate, mediaValue, siteUrl, type MediaEntry, type OverrideMap, type Pick, type UploadedMedia } from '../lib/slots';
import { cn } from '../lib/utils';

function MediaContent() {
  const [media, setMedia] = useState<MediaEntry[] | null>(null);
  const [uploads, setUploads] = useState<UploadedMedia[]>([]);
  const [edits, setEdits] = useState<OverrideMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [folder, setFolder] = useState('all');
  const [q, setQ] = useState('');
  const [unused, setUnused] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<'image' | 'video' | null>(null);

  useEffect(() => {
    Promise.all([loadMedia(), loadOverrides()])
      .then(([m, e]) => { setMedia(m); setEdits(e); })
      .catch(() => setError('Could not load the photo library. Reload the page.'));
    loadUploaded().then(setUploads).catch(() => undefined);
  }, []);

  const folders = useMemo(() => ['all', ...[...new Set((media ?? []).map((m) => m.folder))].sort()], [media]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (media ?? []).filter((m) => (folder === 'all' || m.folder === folder) && (!unused || m.uses.length === 0) && (!term || m.src.toLowerCase().includes(term) || m.alts.some((a) => a.toLowerCase().includes(term))));
  }, [media, folder, q, unused]);
  const current = media?.find((m) => m.src === selected) ?? null;
  const replacedEdit = current && edits ? edits.get(current.gkey) : undefined;
  const replacedByName = replacedEdit
    ? typeof replacedEdit.value.src === 'string' ? fileName(replacedEdit.value.src)
      : uploads.find((u) => u.id === replacedEdit.value.media)?.name ?? 'an uploaded photo'
    : undefined;

  async function replaceEverywhere(pick: Pick) {
    if (!current) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const value = pick.type === 'site' ? mediaValue(pick.entry) : { media: pick.media.id };
      await saveOverride(current.gkey, 'image', value);
      setEdits((prev) => new Map(prev ?? []).set(current.gkey, { key: current.gkey, kind: 'image', value }));
      if (pick.type === 'upload') setUploads((u) => (u.some((x) => x.id === pick.media.id) ? u : [pick.media, ...u]));
      setNotice(`${fileName(current.src)} will be replaced by ${pick.type === 'site' ? fileName(pick.entry.src) : pick.media.name} everywhere it is used, once an owner publishes. A place with its own edit keeps it.`);
    } catch (e) {
      setError((e as Error).message);
    }
    setPicking(false);
    setBusy(false);
  }
  async function reset() {
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      await removeOverrides([current.gkey]);
      setEdits((prev) => { const m = new Map(prev ?? []); m.delete(current.gkey); return m; });
      setNotice(`${fileName(current.src)} is back to the original everywhere (places with their own edit keep it).`);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function remove(m: UploadedMedia) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await archiveMedia(m.id);
      setUploads((u) => u.filter((x) => x.id !== m.id));
      setNotice(`“${m.name}” was removed from the library. Releases that already used it still work.`);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const pagesUsing = current ? [...new Set(current.uses.map((u) => u.page))] : [];

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Photo library</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          Every photo on the website{media ? ` (${media.length} files)` : ''} and everything you upload. To change one photo on one page, open that page under Pages. To change a photo everywhere it appears, select it here.
        </p>
      </div>
      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle>Your uploads</CardTitle>
          <CardDescription>New photos and videos. Photos are resized for the website automatically; videos are MP4 files up to 40 MB. After uploading, use them from a page (Pages) or replace a photo everywhere (below).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={adding === 'image' ? 'default' : 'outline'} onClick={() => setAdding(adding === 'image' ? null : 'image')}>Upload a photo</Button>
            <Button size="sm" variant={adding === 'video' ? 'default' : 'outline'} onClick={() => setAdding(adding === 'video' ? null : 'video')}>Upload a video</Button>
          </div>
          {adding ? <UploadPanel kind={adding} onDone={(m) => { setUploads((u) => [m, ...u]); setAdding(null); setNotice(`“${m.name}” was uploaded.`); }} /> : null}
          {uploads.length === 0 ? <p className="text-sm text-gunmetal">Nothing uploaded yet.</p> : (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {uploads.map((m) => {
                const preview = previewUrl(m);
                const v = videoFile(m);
                return (
                  <li key={m.id} className="overflow-hidden rounded-xl border border-concrete bg-white">
                    {m.kind === 'video' && v ? (
                      <video src={mediaUrl(m.id, v.file)} poster={preview ?? undefined} controls muted preload="metadata" className="h-40 w-full bg-carbon object-contain" />
                    ) : preview ? (
                      <img src={mediaUrl(m.id, (largestImage(m) ?? m.files[0]!).file)} alt={m.alt ?? ''} loading="lazy" className="h-40 w-full bg-concrete object-contain" />
                    ) : <span className="grid h-40 place-items-center bg-concrete text-sm text-gunmetal">No preview</span>}
                    <div className="space-y-1 p-3 text-sm">
                      <b className="block truncate">{m.name}</b>
                      <p className="text-gunmetal">{m.kind === 'video' ? 'Video' : 'Photo'}{m.width && m.height ? ` · ${m.width} x ${m.height}` : ''} · {formatBytes(m.bytes)} · {fmtDate(m.created_at)}</p>
                      {m.alt ? <p className="text-gunmetal">“{m.alt}”</p> : m.kind === 'image' ? <p className="text-amber-900">No description yet. Add one when you use it.</p> : null}
                      <Button size="sm" variant="ghost" className="-ml-3 text-red-deep" disabled={busy} onClick={() => remove(m)}>Remove from the library</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <h2 className="text-2xl">Photos on the website</h2>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-10 w-60" placeholder="Search by name or description" aria-label="Search photos" value={q} onChange={(e) => setQ(e.target.value)} />
        {folders.map((f) => (
          <button key={f} type="button" onClick={() => setFolder(f)} className={cn('rounded-full px-3 py-1 text-sm font-medium', folder === f ? 'bg-carbon text-white' : 'bg-concrete text-carbon hover:bg-alloy/30')}>
            {f === 'all' ? 'All' : f}
          </button>
        ))}
        <label className="ml-2 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-red" checked={unused} onChange={(e) => setUnused(e.target.checked)} /> Not used on any page</label>
      </div>
      {!media && !error ? <p className="text-gunmetal" role="status">Loading…</p> : null}

      {current ? (
        <Card className="border-carbon">
          <CardHeader>
            <CardTitle>{fileName(current.src)}</CardTitle>
            <CardDescription>
              <span className="font-mono">{current.src}</span> · {current.width && current.height ? `${current.width} x ${current.height}` : 'vector image'} · {formatBytes(current.bytes)}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col gap-4 sm:flex-row">
              <img src={siteUrl(current.src)} alt={current.alts[0] ?? ''} className="max-h-64 w-full rounded-lg bg-concrete object-contain sm:w-80" />
              <div className="min-w-0 flex-1 space-y-2 text-sm">
                {replacedByName ? <p><Badge className="bg-amber-100 normal-case text-amber-900">Replaced everywhere (draft)</Badge> by <b>{replacedByName}</b></p> : null}
                <p className="text-gunmetal">{current.uses.length ? `Used in ${current.uses.length} ${current.uses.length === 1 ? 'place' : 'places'} on ${pagesUsing.length} ${pagesUsing.length === 1 ? 'page' : 'pages'}.` : 'Not used on any page yet. Use it from a page: open the page, choose Replace the photo, and pick this one.'}</p>
                {pagesUsing.length ? (
                  <ul className="flex flex-wrap gap-x-4 gap-y-1">
                    {pagesUsing.slice(0, 12).map((p) => <li key={p}><Link to={`/content/pages/${p}`} className="font-medium text-red hover:underline">{p}</Link></li>)}
                    {pagesUsing.length > 12 ? <li className="text-gunmetal">and {pagesUsing.length - 12} more</li> : null}
                  </ul>
                ) : null}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" disabled={busy || current.uses.length === 0} onClick={() => setPicking((p) => !p)}>Replace everywhere</Button>
                  {replacedEdit ? <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>Reset to the original</Button> : null}
                  <Button size="sm" variant="ghost" onClick={() => { setSelected(null); setPicking(false); }}>Close</Button>
                </div>
              </div>
            </div>
            {picking ? <PhotoPicker current={current.src} onPick={replaceEverywhere} onClose={() => setPicking(false)} /> : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {shown.map((m) => {
          const replaced = edits?.get(m.gkey);
          return (
            <button key={m.src} type="button" onClick={() => { setSelected(m.src); setPicking(false); setNotice(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              className={cn('overflow-hidden rounded-xl border bg-white text-left transition-colors hover:border-red', m.src === selected ? 'border-red' : 'border-concrete')}>
              <img src={siteUrl(m.srcset?.[0]?.src ?? m.src)} alt={m.alts[0] ?? ''} loading="lazy" className="h-32 w-full bg-concrete object-cover" />
              <span className="block px-3 py-2 text-xs">
                <b className="block truncate">{fileName(m.src)}</b>
                <span className="text-gunmetal">{m.uses.length ? `used ${m.uses.length}x` : 'not used yet'}{replaced ? ' · replaced' : ''}</span>
              </span>
            </button>
          );
        })}
      </div>
      {media && shown.length === 0 ? <p className="py-6 text-center text-gunmetal">No photos match.</p> : null}
    </div>
  );
}

export function Media() {
  return <Protected>{() => <MediaContent />}</Protected>;
}
