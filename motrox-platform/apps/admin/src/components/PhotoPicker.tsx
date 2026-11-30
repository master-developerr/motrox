import { useEffect, useMemo, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { UploadPanel } from './UploadPanel';
import { loadMedia } from '../lib/overrides';
import { loadUploaded, previewUrl } from '../lib/media';
import { fileName, siteUrl, type MediaEntry, type Pick, type UploadedMedia } from '../lib/slots';
import { cn } from '../lib/utils';

/** Choose a photo or video: one you upload now, one uploaded before, or (photos) one already on the website. */
export function PhotoPicker({ kind = 'image', current, onPick, onClose }: { kind?: 'image' | 'video'; current?: string; onPick: (pick: Pick) => void; onClose: () => void }) {
  const [site, setSite] = useState<MediaEntry[] | null>(null);
  const [uploaded, setUploaded] = useState<UploadedMedia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'uploads' | 'site'>('uploads');
  const [folder, setFolder] = useState('all');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (kind === 'image') loadMedia().then(setSite).catch(() => setError('Could not load the website photos.'));
    loadUploaded().then(setUploaded).catch(() => setError('Could not load your uploads.'));
  }, [kind]);

  const folders = useMemo(() => ['all', ...[...new Set((site ?? []).map((m) => m.folder))].sort()], [site]);
  const term = q.trim().toLowerCase();
  const shownSite = useMemo(
    () => (site ?? []).filter((m) => (folder === 'all' || m.folder === folder) && (!term || m.src.toLowerCase().includes(term) || m.alts.some((a) => a.toLowerCase().includes(term)))),
    [site, folder, term],
  );
  const shownUploads = (uploaded ?? []).filter((m) => m.kind === kind && (!term || m.name.toLowerCase().includes(term) || (m.alt ?? '').toLowerCase().includes(term)));
  const noun = kind === 'image' ? 'photo' : 'video';

  return (
    <div className="space-y-3 rounded-2xl border border-carbon bg-white p-4 shadow-lg" role="dialog" aria-label={`Choose a ${noun}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg">Choose a {noun}</h3>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel upload' : `Upload a new ${noun}`}</Button>
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
      {adding ? <UploadPanel kind={kind} onDone={(m) => { setUploaded((u) => [m, ...(u ?? [])]); setAdding(false); onPick({ type: 'upload', media: m }); }} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-10 w-56" placeholder="Search by name or description" value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Search ${noun}s`} />
        {kind === 'image' ? (
          <>
            <button type="button" onClick={() => setTab('uploads')} className={cn('rounded-full px-3 py-1 text-sm font-semibold', tab === 'uploads' ? 'bg-red text-white' : 'bg-concrete text-carbon')}>Uploaded ({shownUploads.length})</button>
            <button type="button" onClick={() => setTab('site')} className={cn('rounded-full px-3 py-1 text-sm font-semibold', tab === 'site' ? 'bg-red text-white' : 'bg-concrete text-carbon')}>On the website ({site?.length ?? 0})</button>
            {tab === 'site' ? folders.map((f) => (
              <button key={f} type="button" onClick={() => setFolder(f)} className={cn('rounded-full px-3 py-1 text-sm font-medium', folder === f ? 'bg-carbon text-white' : 'bg-concrete text-carbon hover:bg-alloy/30')}>{f === 'all' ? 'All' : f}</button>
            )) : null}
          </>
        ) : null}
      </div>
      {error ? <p className="text-sm text-red-deep" role="alert">{error}</p> : null}
      {!uploaded && !error ? <p className="text-sm text-gunmetal" role="status">Loading…</p> : null}
      <div className="grid max-h-[26rem] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
        {(kind === 'video' || tab === 'uploads') ? shownUploads.map((m) => {
          const preview = previewUrl(m);
          return (
            <button key={m.id} type="button" onClick={() => onPick({ type: 'upload', media: m })} className={cn('overflow-hidden rounded-xl border bg-paper text-left transition-colors hover:border-red', m.id === current ? 'border-red' : 'border-concrete')}>
              {preview ? <img src={preview} alt={m.alt ?? ''} loading="lazy" className="h-28 w-full bg-concrete object-cover" /> : <span className="grid h-28 place-items-center bg-concrete text-sm text-gunmetal">{kind === 'video' ? 'Video' : 'Photo'}</span>}
              <span className="block px-2 py-1.5 text-xs"><b className="block truncate">{m.name}</b><span className="text-gunmetal">{m.width && m.height ? `${m.width} x ${m.height}` : ''} uploaded</span></span>
            </button>
          );
        }) : shownSite.map((m) => (
          <button key={m.src} type="button" onClick={() => onPick({ type: 'site', entry: m })} className={cn('overflow-hidden rounded-xl border bg-paper text-left transition-colors hover:border-red', m.src === current ? 'border-red' : 'border-concrete')}>
            <img src={siteUrl(m.srcset?.[0]?.src ?? m.src)} alt={m.alts[0] ?? ''} loading="lazy" className="h-28 w-full bg-concrete object-cover" />
            <span className="block px-2 py-1.5 text-xs"><b className="block truncate">{fileName(m.src)}</b><span className="text-gunmetal">{m.width && m.height ? `${m.width} x ${m.height}` : 'vector'}{m.uses.length ? ` · used ${m.uses.length}x` : ' · not used yet'}</span></span>
          </button>
        ))}
        {uploaded && (kind === 'video' || tab === 'uploads') && shownUploads.length === 0 ? <p className="col-span-full py-6 text-center text-sm text-gunmetal">No {noun}s uploaded yet. Use “Upload a new {noun}”.</p> : null}
        {site && kind === 'image' && tab === 'site' && shownSite.length === 0 ? <p className="col-span-full py-6 text-center text-sm text-gunmetal">No photos match.</p> : null}
      </div>
      {kind === 'video' ? <p className="text-xs text-gunmetal">Videos are MP4 files up to 40 MB. A still picture is taken from the video to show before it plays.</p> : null}
    </div>
  );
}

