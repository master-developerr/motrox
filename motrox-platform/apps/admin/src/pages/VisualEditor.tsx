import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { ImageCard, META, MetaField, TextCard } from '../components/EditCards';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { loadPage, loadPageIndex } from '../lib/overrides';
import { largestImage, loadUploaded, mediaUrl, uploadPhotoFile } from '../lib/media';
import { applyEdits, elementFor, hitAt, markSelected, photoFrom, previewDoc } from '../lib/preview';
import { effectiveImage, imageEditValue, isSharedText, previewFileName, siteUrl, type PageIndexEntry, type PageManifest, type UploadedMedia } from '../lib/slots';
import { useEditStore } from '../lib/useEditStore';

// Edit on the page (Phase 13): the real page, with every text and photo clickable. Click one and change it in the
// panel beside the page; the page shows the change straight away. The page here is a copy used only by the admin
// (scripts and tracking removed): the website itself changes only when an owner publishes.

const DEVICES = [
  { id: 'desktop', label: 'Computer', width: 1280 },
  { id: 'tablet', label: 'Tablet', width: 820 },
  { id: 'phone', label: 'Phone', width: 390 },
] as const;
type Device = (typeof DEVICES)[number]['id'];

type Selected = { kind: 'text' | 'image'; key: string } | null;

const GROUP_NAME: Record<string, string> = { pages: 'Main pages', services: 'Service pages', blog: 'Blog', offer: 'Offer page' };

function useBox() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 640 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: Math.max(480, window.innerHeight - 230) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  return { ref, size };
}

function VisualEditorContent() {
  const { '*': page = '' } = useParams();
  const navigate = useNavigate();
  const { store, error: storeError } = useEditStore();
  const [data, setData] = useState<PageManifest | null>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState<PageIndexEntry[]>([]);
  const [uploaded, setUploaded] = useState<Map<string, UploadedMedia>>(new Map());
  const [selected, setSelected] = useState<Selected>(null);
  const [draft, setDraft] = useState<{ key: string; text: string } | null>(null);
  const [device, setDevice] = useState<Device>('desktop');
  const [ready, setReady] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const [dropMsg, setDropMsg] = useState<{ tone: 'busy' | 'ok' | 'error'; text: string } | null>(null);
  // the latest page and edits, for the handlers that are attached once when the preview loads
  const live = useRef<{ data: PageManifest | null; store: ReturnType<typeof useEditStore>['store'] }>({ data: null, store: null });
  live.current = { data, store };
  const { ref: box, size } = useBox();

  useEffect(() => {
    setData(null); setSrcDoc(null); setError(null); setSelected(null); setDraft(null); setReady(false);
    loadPage(page).then(setData).catch(() => setError('Could not load this page. Go back and try again.'));
    fetch(`/preview/${previewFileName(page)}`)
      .then((r) => { if (!r.ok) throw new Error(); return r.text(); })
      .then((html) => setSrcDoc(previewDoc(html, page)))
      .catch(() => setError('Could not load the preview of this page. Go back and try again.'));
  }, [page]);
  useEffect(() => {
    loadPageIndex().then(setIndex).catch(() => undefined);
    loadUploaded().then((list) => setUploaded(new Map(list.map((m) => [m.id, m])))).catch(() => undefined);
  }, []);

  const imageUrl = useCallback((id: string) => {
    const m = uploaded.get(id);
    const f = m && largestImage(m);
    return m && f ? mediaUrl(m.id, f.file) : null;
  }, [uploaded]);

  // a photo file dropped onto a photo on the page: upload it and use it there, saved as a draft like any other edit
  const replaceByDrop = useCallback(async (key: string, file: File) => {
    const { data: pg, store: st } = live.current;
    const slot = pg?.images.find((i) => i.key === key);
    if (!pg || !st || !slot) return;
    if (slot.managed) return setDropMsg({ tone: 'error', text: slot.managed === 'blog' ? 'That photo belongs to a blog post: change it under Blog.' : 'That photo is part of the gallery: change it under Gallery.' });
    try {
      setDropMsg({ tone: 'busy', text: 'Preparing and uploading the photo…' });
      const media = await uploadPhotoFile(file, effectiveImage(slot, st.edits).alt);
      setUploaded((prev) => new Map(prev).set(media.id, media));
      const scope = slot.shared ? 'everywhere' : 'place';
      const value = imageEditValue({ picked: { type: 'upload', media }, altChanged: false, alt: '', scope, slot, edits: st.edits });
      await st.save(scope === 'place' ? slot.key : slot.gkey, 'image', value);
      if (scope === 'everywhere' && st.edits.has(slot.key)) await st.remove([slot.key]);
      setSelected({ kind: 'image', key });
      setDropMsg({ tone: 'ok', text: slot.shared ? 'Replaced everywhere this photo is used. Use "Reset to the original" in the panel to undo.' : 'Replaced, and saved as a draft. Use "Reset to the original" in the panel to undo.' });
    } catch (e) {
      setDropMsg({ tone: 'error', text: (e as Error).message });
    }
  }, []);

  // a file dropped anywhere else on the admin must not make the browser open it and leave the editor
  useEffect(() => {
    const stop = (e: DragEvent) => {
      const onFileInput = (e.target as Element | null)?.closest?.('input[type=file]');
      if (!onFileInput && Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);

  // when the preview has loaded: make everything on it clickable and stop it going anywhere
  const onFrameLoad = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    let hover: Element | null = null;
    doc.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const hit = hitAt(doc, e.clientX, e.clientY, e.target);
      if (hit) { setSelected({ kind: hit.kind, key: hit.key }); setDraft(null); } else { setSelected(null); setDraft(null); }
    }, true);
    doc.addEventListener('submit', (e) => e.preventDefault(), true);
    doc.addEventListener('mousemove', (e) => {
      const hit = hitAt(doc, e.clientX, e.clientY, e.target);
      const el = hit?.el ?? null;
      if (el === hover) return;
      hover?.classList.remove('mx-hover');
      el?.classList.add('mx-hover');
      hover = el;
    });
    // dragging a photo file over the page: the photo under it is outlined; dropping uploads it and replaces that photo
    let dropEl: Element | null = null;
    const clearDrop = () => { dropEl?.classList.remove('mx-drop'); dropEl = null; };
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    doc.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const hit = hitAt(doc, e.clientX, e.clientY, e.target);
      const el = hit?.kind === 'image' ? hit.el : null;
      if (el !== dropEl) { clearDrop(); el?.classList.add('mx-drop'); dropEl = el; }
    });
    doc.addEventListener('dragleave', (e) => { if (!e.relatedTarget) clearDrop(); });
    doc.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      clearDrop();
      const { file, problem } = photoFrom(e.dataTransfer);
      if (problem) return setDropMsg({ tone: 'error', text: problem });
      if (!file) return;
      const hit = hitAt(doc, e.clientX, e.clientY, e.target);
      if (!hit || hit.kind !== 'image') return setDropMsg({ tone: 'error', text: 'Drop the file onto a photo on the page to replace it.' });
      void replaceByDrop(hit.key, file);
    });
    setReady(true);
  }, [replaceByDrop]);

  // show the saved edits (and what is being typed) on the page
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!ready || !doc || !data || !store) return;
    applyEdits(doc, data, store.edits, imageUrl, draft);
  }, [ready, data, store, imageUrl, draft]);

  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!ready || !doc) return;
    markSelected(doc, selected ? elementFor(doc, selected.key) : null);
  }, [ready, selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setSelected(null); setDraft(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const dev = DEVICES.find((d) => d.id === device) as (typeof DEVICES)[number];
  const scale = Math.min(1, size.w / dev.width);
  const groups = useMemo(() => ['pages', 'services', 'blog', 'landing'].map((g) => ({ id: g, items: index.filter((p) => p.group === g) })).filter((g) => g.items.length), [index]);
  const textSlot = selected?.kind === 'text' ? data?.texts.find((t) => t.key === selected.key) : undefined;
  const imageSlot = selected?.kind === 'image' ? data?.images.find((i) => i.key === selected.key) : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link to="/content/pages" className="text-sm font-medium text-red hover:underline">← All pages</Link>
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">Page</span>
          <select aria-label="Page" className="max-w-xs rounded-lg border border-concrete bg-white px-3 py-2 text-sm" value={page} onChange={(e) => navigate(`/content/edit/${e.target.value}`)}>
            {groups.map((g) => (
              <optgroup key={g.id} label={GROUP_NAME[g.id] ?? g.id}>
                {g.items.map((p) => <option key={p.page} value={p.page}>{p.title.split('|')[0]?.trim() || p.page}</option>)}
              </optgroup>
            ))}
            {groups.length === 0 ? <option value={page}>{page}</option> : null}
          </select>
        </label>
        <div role="group" aria-label="Screen size" className="flex overflow-hidden rounded-lg border border-concrete bg-white text-sm">
          {DEVICES.map((d) => (
            <button key={d.id} type="button" aria-pressed={device === d.id} onClick={() => setDevice(d.id)} className={`px-3 py-2 ${device === d.id ? 'bg-carbon text-white' : 'hover:bg-paper'}`}>{d.label}</button>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-4 text-sm">
          <Link to={`/content/pages/${page}`} className="font-medium text-red hover:underline">Edit as a list</Link>
          <a href={siteUrl(page)} target="_blank" rel="noopener noreferrer" className="font-medium text-red hover:underline">View the live page</a>
        </span>
      </div>
      <p className="text-sm text-gunmetal">Click any text or photo on the page to change it. To replace a photo, you can also <b>drag a photo file from your computer onto it</b>. Changes are saved as a draft and go live when an owner publishes.</p>
      {dropMsg ? <p className={`text-sm font-medium ${dropMsg.tone === 'error' ? 'text-red-deep' : dropMsg.tone === 'ok' ? 'text-emerald-800' : 'text-gunmetal'}`} role={dropMsg.tone === 'error' ? 'alert' : 'status'}>{dropMsg.text}</p> : null}
      <FormError message={error ?? storeError} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div ref={box} className="min-w-0">
          {srcDoc && data ? (
            <div className="mx-auto overflow-hidden rounded-xl border border-concrete bg-white shadow-sm" style={{ width: dev.width * scale, height: size.h }}>
              <iframe
                ref={frame}
                title={`Preview of ${data.title}`}
                sandbox="allow-same-origin"
                srcDoc={srcDoc}
                onLoad={onFrameLoad}
                style={{ width: dev.width, height: size.h / scale, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', background: '#fff' }}
              />
            </div>
          ) : error ? null : <p className="text-gunmetal" role="status">Loading the page…</p>}
        </div>

        <aside className="min-w-0 space-y-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto" aria-label="Edit the selected item">
          {!data || !store ? null : textSlot ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xl">Text</h2>
                <Button size="sm" variant="ghost" onClick={() => { setSelected(null); setDraft(null); }}>Done</Button>
              </div>
              {isSharedText(textSlot) ? <p className="rounded-xl border border-concrete bg-paper px-3 py-2 text-sm">This is the same on every page, so a change here changes every page. (It is also listed under <Link to="/content/shared" className="font-medium text-red hover:underline">Shared sections</Link>.)</p> : null}
              <ul><TextCard key={textSlot.key} slot={textSlot} store={store} onDraft={(t) => setDraft(t === null ? null : { key: textSlot.key, text: t })} /></ul>
            </div>
          ) : imageSlot ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xl">Photo</h2>
                <Button size="sm" variant="ghost" onClick={() => { setSelected(null); setDraft(null); }}>Done</Button>
              </div>
              {imageSlot.shared ? <p className="rounded-xl border border-concrete bg-paper px-3 py-2 text-sm">This photo is used on many pages, so a change here changes it everywhere. (It is also listed under <Link to="/content/shared" className="font-medium text-red hover:underline">Shared sections</Link>.)</p> : null}
              <ul><ImageCard key={imageSlot.key} slot={imageSlot} store={store} uploaded={uploaded} everywhere={!!imageSlot.shared} compact /></ul>
            </div>
          ) : selected ? (
            <p className="rounded-xl border border-concrete bg-paper px-4 py-3 text-sm" role="status">That item is not listed in the editor. Use <Link to={`/content/pages/${page}`} className="font-medium text-red hover:underline">Edit as a list</Link>.</p>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>This page</CardTitle>
                <CardDescription>Click anything on the page to change it. Or change what Google shows for this page here.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {data.managedBy === 'blog' ? (
                  <p className="text-sm">This page is made from the <Link to="/content/blog" className="font-medium text-red hover:underline">Blog</Link> screen. Its title, description, photo and article are changed there.</p>
                ) : META.map((m) => (data.meta[m.name] ? <MetaField key={m.name} slot={data.meta[m.name]!} name={m.name as 'title' | 'description'} label={m.label} help={m.help} multiline={m.multiline} store={store} /> : null))}
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

export function VisualEditor() {
  return <Protected>{() => <VisualEditorContent />}</Protected>;
}
