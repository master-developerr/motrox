import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Select } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import {
  blogErrorMessage, checkPost, dateText, emptyDraft, LIMITS, previewHtml, readMinutes, serviceLabel, slugify, type BlogDraft, type BlogPost, type FieldErrors,
} from '../lib/blog';
import { largestImage, loadUploaded, mediaUrl } from '../lib/media';
import { loadPageIndex } from '../lib/overrides';
import { siteUrl, type Pick, type UploadedMedia } from '../lib/slots';
import { supabase } from '../lib/supabase';

const COLUMNS = 'id, slug, old_slugs, status, title, seo_title, description, category, author, published_on, modified_on, read_minutes, hero_media, hero_src, hero_srcset, hero_alt, services, body';

function Field({ label, error, help, children, id }: { label: string; error?: string; help?: string; children: React.ReactNode; id: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p className="text-sm font-medium text-red-deep" role="alert">{error}</p> : help ? <p className="text-sm text-gunmetal">{help}</p> : null}
    </div>
  );
}

function BlogEditorContent() {
  const { id = 'new' } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const [draft, setDraft] = useState<BlogDraft | null>(isNew ? emptyDraft() : null);
  const [saved, setSaved] = useState<BlogPost | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState({ slug: !isNew, seo: !isNew, minutes: !isNew });
  const [picking, setPicking] = useState(false);
  const [uploaded, setUploaded] = useState<Map<string, UploadedMedia>>(new Map());
  const [serviceChoices, setServiceChoices] = useState<{ page: string; title: string }[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    loadUploaded().then((l) => setUploaded(new Map(l.map((m) => [m.id, m])))).catch(() => undefined);
    loadPageIndex().then((p) => setServiceChoices(p.filter((x) => x.group === 'services' && x.page !== 'services/index.html'))).catch(() => undefined);
    supabase.from('blog_posts').select('category').limit(500).then(({ data }) => setCategories([...new Set(((data ?? []) as { category: string }[]).map((r) => r.category))].sort()));
  }, []);

  useEffect(() => {
    if (isNew) return;
    supabase.from('blog_posts').select(COLUMNS).eq('id', Number(id)).single().then(({ data, error: e }) => {
      if (e || !data) return setError('Could not load this post. Go back and try again.');
      const p = data as unknown as BlogPost;
      setSaved(p);
      const { id: _id, old_slugs: _o, modified_on: _m, ...rest } = p;
      setDraft(rest);
    });
  }, [id, isNew]);

  const set = <K extends keyof BlogDraft>(key: K, value: BlogDraft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));
  const heroUrl = useMemo(() => {
    if (!draft) return null;
    if (draft.hero_media) { const m = uploaded.get(draft.hero_media); const f = m && largestImage(m); return m && f ? mediaUrl(m.id, f.file) : null; }
    return draft.hero_src ? siteUrl(draft.hero_src) : null;
  }, [draft, uploaded]);

  if (!draft) {
    return <div className="space-y-4"><Link to="/content/blog" className="text-sm font-medium text-red hover:underline">← Blog</Link>{error ? <FormError message={error} /> : <p className="text-gunmetal" role="status">Loading…</p>}</div>;
  }

  const onTitle = (title: string) => setDraft((d) => d && ({
    ...d, title,
    slug: touched.slug ? d.slug : slugify(title),
    seo_title: touched.seo ? d.seo_title : title ? `${title} | Motrox`.slice(0, LIMITS.seoTitle) : '',
  }));
  const onBody = (body: string) => setDraft((d) => d && ({ ...d, body, read_minutes: touched.minutes ? d.read_minutes : readMinutes(body) }));

  function pickHero(p: Pick) {
    if (p.type === 'upload') setDraft((d) => d && ({ ...d, hero_media: p.media.id, hero_src: null, hero_srcset: null, hero_alt: d.hero_alt.trim() ? d.hero_alt : p.media.alt ?? p.media.name }));
    else {
      const e = p.entry;
      const srcset = e.srcset?.length ? e.srcset : e.width ? [{ src: e.src, w: e.width }] : null;
      if (!srcset) return setError('This file cannot be used as the photo of a post. Choose a photo.');
      setDraft((d) => d && ({ ...d, hero_media: null, hero_src: e.src, hero_srcset: srcset, hero_alt: d.hero_alt.trim() ? d.hero_alt : e.alts[0] ?? '' }));
    }
    setPicking(false);
  }

  async function save() {
    if (!draft) return;
    const clean: BlogDraft = { ...draft, title: draft.title.trim(), seo_title: draft.seo_title.trim(), description: draft.description.trim(), category: draft.category.trim(), author: draft.author.trim(), hero_alt: draft.hero_alt.trim(), body: draft.body.trim(), services: draft.services.map((s) => ({ ...s, label: s.label.trim() })) };
    const found = checkPost(clean);
    setErrors(found);
    setNotice(null);
    if (Object.keys(found).length > 0) return setError('Some details need fixing. They are marked below.');
    setError(null);
    setBusy(true);
    const payload = { ...clean, hero_media: clean.hero_media, hero_src: clean.hero_media ? null : clean.hero_src, hero_srcset: clean.hero_media ? null : clean.hero_srcset };
    if (isNew) {
      const { data, error: e } = await supabase.from('blog_posts').insert(payload).select('id').single();
      setBusy(false);
      if (e || !data) return setError(blogErrorMessage(e?.message));
      navigate(`/content/blog/${(data as { id: number }).id}`, { replace: true });
      return;
    }
    const { error: e } = await supabase.from('blog_posts').update(payload).eq('id', Number(id));
    if (e) setError(blogErrorMessage(e.message));
    else {
      setNotice(clean.status === 'published' ? 'Saved. It goes on the website when an owner publishes on the Content screen.' : 'Saved as a draft.');
      const { data } = await supabase.from('blog_posts').select(COLUMNS).eq('id', Number(id)).single();
      if (data) setSaved(data as unknown as BlogPost);
    }
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    const { error: e } = await supabase.from('blog_posts').delete().eq('id', Number(id));
    setBusy(false);
    if (e) return setError(blogErrorMessage(e.message));
    navigate('/content/blog', { replace: true });
  }

  const slugChanged = saved && saved.status === 'published' && saved.slug !== draft.slug;
  const addable = serviceChoices.filter((s) => !draft.services.some((x) => x.path === s.page));

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content/blog" className="text-sm font-medium text-red hover:underline">← Blog</Link>
        <h1 className="mt-1 text-3xl">{isNew ? 'Write a new post' : 'Edit post'}</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">Changes are saved as a draft of the website. A post marked Published goes live when an owner publishes on the Content screen.</p>
      </div>
      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}

      <Card>
        <CardHeader><CardTitle>The post</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field id="title" label="Title" error={errors.title}><Input id="title" value={draft.title} maxLength={LIMITS.title} onChange={(e) => onTitle(e.target.value)} /></Field></div>
          <Field id="category" label="Category" error={errors.category} help="For example Servicing, Safety, Maintenance. Shown above the title and as a filter."><Input id="category" list="blog-categories" value={draft.category} maxLength={LIMITS.category} onChange={(e) => set('category', e.target.value)} /><datalist id="blog-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field id="date" label="Date" error={errors.published_on} help={draft.published_on ? dateText(draft.published_on) : undefined}><Input id="date" type="date" value={draft.published_on} onChange={(e) => set('published_on', e.target.value)} /></Field>
          <Field id="author" label="By" error={errors.author}><Input id="author" value={draft.author} maxLength={LIMITS.author} onChange={(e) => set('author', e.target.value)} /></Field>
          <Field id="minutes" label="Reading time (minutes)" error={errors.read_minutes} help="Worked out from the length of the article. Change it if you like."><Input id="minutes" type="number" min={1} max={60} value={draft.read_minutes} onChange={(e) => { setTouched((t) => ({ ...t, minutes: true })); set('read_minutes', Number(e.target.value)); }} /></Field>
          <div className="sm:col-span-2"><Field id="summary" label="Summary (shown on the blog page and by Google)" error={errors.description} help={`${draft.description.trim().length} of ${LIMITS.description} characters`}><Textarea id="summary" rows={3} value={draft.description} onChange={(e) => set('description', e.target.value)} /></Field></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Photo at the top</CardTitle><CardDescription>Shown large above the article, in the blog list and when the post is shared.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col gap-4 sm:flex-row">
            {heroUrl ? <img src={heroUrl} alt={draft.hero_alt || 'No description yet'} className="h-40 w-full rounded-lg bg-concrete object-cover sm:w-64" /> : <span className="grid h-40 w-full place-items-center rounded-lg bg-concrete text-sm text-gunmetal sm:w-64">{draft.hero_media || draft.hero_src ? 'Preview not available' : 'No photo yet'}</span>}
            <div className="min-w-0 flex-1 space-y-2">
              <Button size="sm" variant="outline" onClick={() => setPicking((p) => !p)}>{draft.hero_media || draft.hero_src ? 'Choose a different photo' : 'Choose a photo'}</Button>
              {errors.hero ? <p className="text-sm font-medium text-red-deep" role="alert">{errors.hero}</p> : null}
              <Field id="hero-alt" label="Description of the photo (alt text)" error={errors.hero_alt}><Input id="hero-alt" value={draft.hero_alt} maxLength={LIMITS.alt} onChange={(e) => set('hero_alt', e.target.value)} /></Field>
            </div>
          </div>
          {picking ? <PhotoPicker onPick={pickHero} onClose={() => setPicking(false)} /> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>The article</CardTitle><CardDescription>Write plain text. A blank line starts a new paragraph. Start a line with <code>## </code> for a heading, <code>- </code> for a list item, or <code>&gt; </code> for a highlighted note. Use <code>**bold**</code> and <code>[link text](address)</code>.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="body">Article</Label>
            <Textarea id="body" rows={18} className="font-mono text-sm" value={draft.body} onChange={(e) => onBody(e.target.value)} />
            {errors.body ? <p className="text-sm font-medium text-red-deep" role="alert">{errors.body}</p> : <p className="text-sm text-gunmetal">{draft.body.trim().length} of {LIMITS.body} characters</p>}
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-medium">Preview</span>
            <div className="max-h-[27rem] space-y-3 overflow-y-auto rounded-xl border border-concrete bg-white p-4 text-sm leading-relaxed [&_a]:text-red [&_a]:underline [&_h2]:mt-4 [&_h2]:text-xl [&_li]:ml-5 [&_li]:list-disc [&_p.note]:rounded-lg [&_p.note]:bg-paper [&_p.note]:p-3 [&_p]:my-2" dangerouslySetInnerHTML={{ __html: previewHtml(draft.body) }} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Related services</CardTitle><CardDescription>Shown beside the article (up to {LIMITS.services}).</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {draft.services.map((s, i) => (
            <div key={s.path} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-gunmetal">{s.path}</span>
              <Input className="h-10 max-w-xs" aria-label={`Name shown for ${s.path}`} value={s.label} maxLength={60} onChange={(e) => set('services', draft.services.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Button size="sm" variant="ghost" className="text-red-deep" onClick={() => set('services', draft.services.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          {errors.services ? <p className="text-sm font-medium text-red-deep" role="alert">{errors.services}</p> : null}
          {draft.services.length < LIMITS.services && addable.length > 0 ? (
            <Select aria-label="Add a related service" value="" onChange={(e) => { const c = serviceChoices.find((x) => x.page === e.target.value); if (c) set('services', [...draft.services, { path: c.page, label: serviceLabel(c.title) }]); }}>
              <option value="">Add a related service…</option>
              {addable.map((s) => <option key={s.page} value={s.page}>{serviceLabel(s.title)}</option>)}
            </Select>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Address and search results</CardTitle><CardDescription>How the post appears in the browser tab and on Google.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field id="slug" label="Web address" error={errors.slug} help={`www.motroxauto.ae/blog/${draft.slug || '…'}.html`}><Input id="slug" value={draft.slug} maxLength={LIMITS.slug} onChange={(e) => { setTouched((t) => ({ ...t, slug: true })); set('slug', e.target.value); }} /></Field>
          <Field id="seo" label="Page title (browser tab and Google)" error={errors.seo_title} help={`${draft.seo_title.trim().length} of ${LIMITS.seoTitle} characters`}><Input id="seo" value={draft.seo_title} onChange={(e) => { setTouched((t) => ({ ...t, seo: true })); set('seo_title', e.target.value); }} /></Field>
          {slugChanged ? <p className="text-sm text-amber-900 sm:col-span-2" role="status">This post is published. If you change its address, the old address will send visitors to the new one.</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Draft or published</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Select aria-label="State" value={draft.status} onChange={(e) => set('status', e.target.value as BlogDraft['status'])}>
            <option value="draft">Draft: only for you, not on the website</option>
            <option value="published">Published: goes on the website when an owner publishes</option>
          </Select>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
            {!isNew && saved?.status === 'draft' ? (confirmDelete ? (
              <>
                <Button variant="outline" className="border-red text-red-deep" disabled={busy} onClick={remove}>Yes, delete this draft</Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
              </>
            ) : <Button variant="ghost" className="text-red-deep" onClick={() => setConfirmDelete(true)}>Delete this draft</Button>) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function BlogEditor() {
  return <Protected>{() => <BlogEditorContent />}</Protected>;
}
