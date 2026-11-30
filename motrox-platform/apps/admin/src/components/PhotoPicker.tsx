import { useEffect, useMemo, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { loadMedia } from '../lib/overrides';
import { fileName, siteUrl, type MediaEntry } from '../lib/slots';
import { cn } from '../lib/utils';

/** Choose a photo from the library (every photo already on the website). */
export function PhotoPicker({ current, onPick, onClose }: { current?: string; onPick: (entry: MediaEntry) => void; onClose: () => void }) {
  const [media, setMedia] = useState<MediaEntry[] | null>(null);
  const [error, setError] = useState(false);
  const [folder, setFolder] = useState('all');
  const [q, setQ] = useState('');

  useEffect(() => {
    loadMedia().then(setMedia).catch(() => setError(true));
  }, []);

  const folders = useMemo(() => ['all', ...[...new Set((media ?? []).map((m) => m.folder))].sort()], [media]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (media ?? []).filter(
      (m) => (folder === 'all' || m.folder === folder) && (!term || m.src.toLowerCase().includes(term) || m.alts.some((a) => a.toLowerCase().includes(term))),
    );
  }, [media, folder, q]);

  return (
    <div className="space-y-3 rounded-2xl border border-carbon bg-white p-4 shadow-lg" role="dialog" aria-label="Choose a photo">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg">Choose a photo</h3>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-10 w-56" placeholder="Search by name or description" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search photos" />
        {folders.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFolder(f)}
            className={cn('rounded-full px-3 py-1 text-sm font-medium', folder === f ? 'bg-carbon text-white' : 'bg-concrete text-carbon hover:bg-alloy/30')}
          >
            {f === 'all' ? 'All' : f}
          </button>
        ))}
      </div>
      {error ? <p className="text-sm text-red-deep" role="alert">Could not load the photo library.</p> : null}
      {!media && !error ? <p className="text-sm text-gunmetal" role="status">Loading…</p> : null}
      <div className="grid max-h-[26rem] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((m) => (
          <button
            key={m.src}
            type="button"
            onClick={() => onPick(m)}
            className={cn('group overflow-hidden rounded-xl border bg-paper text-left transition-colors hover:border-red', m.src === current ? 'border-red' : 'border-concrete')}
          >
            <img src={siteUrl(m.srcset?.[0]?.src ?? m.src)} alt={m.alts[0] ?? ''} loading="lazy" className="h-28 w-full bg-concrete object-cover" />
            <span className="block px-2 py-1.5 text-xs">
              <b className="block truncate">{fileName(m.src)}</b>
              <span className="text-gunmetal">{m.width && m.height ? `${m.width} x ${m.height}` : 'vector'}{m.uses.length ? ` · used ${m.uses.length}x` : ' · not used yet'}</span>
            </span>
          </button>
        ))}
        {media && shown.length === 0 ? <p className="col-span-full py-6 text-center text-sm text-gunmetal">No photos match.</p> : null}
      </div>
    </div>
  );
}
