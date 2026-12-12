import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { PhotoPicker } from '../components/PhotoPicker';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { loadUploaded, mediaUrl, smallestImage } from '../lib/media';
import { asWidget, otherWidget, widgetErrorMessage, WIDGET_NAMES, type ReviewsWidget } from '../lib/reviewsWidget';
import {
  checkReview, cleanDraft, draftOf, emptyDraft, isLive, LIMITS, monthYear, moveId, notShownReason, ratingProblem, reviewErrorMessage, SOURCES, starsText, whereText,
  type FieldErrors, type Review, type ReviewDraft,
} from '../lib/reviews';
import type { Pick, UploadedMedia } from '../lib/slots';
import { supabase } from '../lib/supabase';

// Reviews (Phase 13, stage 13.4): add the customer reviews shown on the home page and the offer page, with an optional
// photo, and the Google rating for the offer page. Everything is a draft until an owner publishes.

const COLUMNS = 'id, position, author, car, body, rating, review_date, source, photo_media, photo_alt, on_home, on_offer, genuine, visible';
const photoUrl = (m: UploadedMedia | undefined) => { const f = m && smallestImage(m); return m && f ? mediaUrl(m.id, f.file) : null; };

function Stars({ n }: { n: number }) {
  return <span className="text-lg tracking-tight text-amber-500" role="img" aria-label={starsText(n)}>{'★'.repeat(n)}<span className="text-concrete">{'★'.repeat(5 - n)}</span></span>;
}

function Editor({ initial, uploaded, onUploaded, busy, onSave, onCancel, title }: {
  initial: ReviewDraft; uploaded: Map<string, UploadedMedia>; onUploaded: (m: UploadedMedia) => void; busy: boolean;
  onSave: (d: ReviewDraft) => Promise<string | null>; onCancel: () => void; title: string;
}) {
  const [d, setD] = useState<ReviewDraft>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const set = <K extends keyof ReviewDraft>(k: K, v: ReviewDraft[K]) => setD((p) => ({ ...p, [k]: v }));
  const photo = d.photo_media ? photoUrl(uploaded.get(d.photo_media)) : null;
  const err = (k: keyof FieldErrors) => (errors[k] ? <p className="text-sm text-red-deep" role="alert">{errors[k]}</p> : null);

  function pick(p: Pick) {
    if (p.type !== 'upload') return setError('For a customer photo, upload it here (use "Upload a new photo"). Website photos are not customer photos.');
    onUploaded(p.media);
    setD((prev) => ({ ...prev, photo_media: p.media.id, photo_alt: prev.photo_alt || (prev.author.trim() ? `${prev.author.trim()}${prev.car ? ` with their ${prev.car}` : ''}` : p.media.alt) }));
    setPicking(false);
    setError(null);
  }
  async function save() {
    const problems = checkReview(d);
    setErrors(problems);
    if (Object.keys(problems).length) return setError('Check the fields marked in red.');
    setError(await onSave(cleanDraft(d)));
  }

  return (
    <Card className="border-red/40">
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="rv-author">Customer name</Label>
            <Input id="rv-author" value={d.author} maxLength={LIMITS.author} placeholder="For example: Sara K." onChange={(e) => set('author', e.target.value)} />
            {err('author')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rv-car">Car (optional)</Label>
            <Input id="rv-car" value={d.car ?? ''} maxLength={LIMITS.car} placeholder="For example: BMW X5" onChange={(e) => set('car', e.target.value)} />
            {err('car')}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rv-body">What the customer said</Label>
          <Textarea id="rv-body" rows={4} value={d.body} maxLength={LIMITS.body + 50} onChange={(e) => set('body', e.target.value)} />
          <p className="text-sm text-gunmetal">{d.body.trim().length} of {LIMITS.body} characters. Use the customer&rsquo;s own words; do not change what they meant.</p>
          {err('body')}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Stars</legend>
            <div className="flex gap-1" role="radiogroup" aria-label="Stars">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={d.rating === n} aria-label={starsText(n)} onClick={() => set('rating', n)}
                  className={`h-10 w-10 rounded-lg border text-lg ${d.rating >= n ? 'border-amber-400 bg-amber-50 text-amber-500' : 'border-concrete bg-white text-concrete'}`}>★</button>
              ))}
            </div>
            {err('rating')}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="rv-date">Date of the review (optional)</Label>
            <Input id="rv-date" type="date" value={d.review_date ?? ''} onChange={(e) => set('review_date', e.target.value || null)} />
            {err('review_date')}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rv-source">Where it was written</Label>
            <select id="rv-source" className="h-11 w-full rounded-lg border border-concrete bg-white px-3 text-sm" value={d.source} onChange={(e) => set('source', e.target.value as ReviewDraft['source'])}>
              {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <p className="text-sm text-gunmetal">Shown under the name, so visitors know where it came from.</p>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Photo (optional): the customer or their car</Label>
          <div className="flex flex-wrap items-center gap-4">
            {photo ? <img src={photo} alt={d.photo_alt ?? ''} className="h-20 w-20 rounded-full bg-concrete object-cover" /> : <span className="grid h-20 w-20 place-items-center rounded-full bg-concrete text-xs text-gunmetal">No photo</span>}
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setPicking((p) => !p)}>{d.photo_media ? 'Choose a different photo' : 'Add a photo'}</Button>
                {d.photo_media ? <Button type="button" size="sm" variant="ghost" onClick={() => { set('photo_media', null); set('photo_alt', null); }}>Remove the photo</Button> : null}
              </div>
              <p className="text-sm text-gunmetal">Shown as a small round picture beside the name. Only add a photo the customer agreed to share.</p>
            </div>
          </div>
          {picking ? <PhotoPicker current={d.photo_media ?? undefined} onPick={pick} onClose={() => setPicking(false)} /> : null}
          {d.photo_media ? (
            <div className="space-y-1.5">
              <Label htmlFor="rv-alt">Description of the photo (alt text)</Label>
              <Input id="rv-alt" value={d.photo_alt ?? ''} maxLength={LIMITS.alt} onChange={(e) => set('photo_alt', e.target.value)} />
              {err('photo_alt')}
            </div>
          ) : null}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Where it shows</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-red" checked={d.on_home} onChange={(e) => set('on_home', e.target.checked)} /> Home page</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-red" checked={d.on_offer} onChange={(e) => set('on_offer', e.target.checked)} /> Offer page</label>
          {err('where')}
        </fieldset>

        <div className={`space-y-3 rounded-xl border p-4 ${d.genuine ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'}`}>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1 accent-red" checked={d.genuine} onChange={(e) => set('genuine', e.target.checked)} />
            <span><b>This is a real review from a real customer, and I may show it.</b> A review is put on the website only when this is ticked. Never tick it for a review that was written or changed by anyone other than the customer.</span>
          </label>
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="accent-red" checked={d.visible} onChange={(e) => set('visible', e.target.checked)} /> Visible (untick to hide it without deleting it)</label>
        </div>

        <div className="rounded-xl border border-concrete bg-paper p-4" aria-label="Preview">
          <p className="mb-2 text-xs uppercase tracking-wide text-gunmetal">How it will read</p>
          <p className="text-base">&ldquo;{d.body.trim() || '…'}&rdquo;</p>
          <p className="mt-2 flex flex-wrap items-center gap-3 text-sm"><b>{d.author.trim() || 'Customer name'}</b>{d.car?.trim() ? <span className="text-gunmetal">{d.car.trim()}</span> : null}<Stars n={d.rating} /></p>
          <p className="text-xs text-gunmetal">{d.source} review{monthYear(d.review_date) ? `, ${monthYear(d.review_date)}` : ''}</p>
        </div>

        <FormError message={error} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save the review'}</Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function RatingCard({ rating, count, onSave, busy }: { rating: number | null; count: number | null; onSave: (rating: number | null, count: number | null) => Promise<string | null>; busy: boolean }) {
  const [r, setR] = useState(rating === null ? '' : String(rating));
  const [c, setC] = useState(count === null ? '' : String(count));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setR(rating === null ? '' : String(rating)); setC(count === null ? '' : String(count)); }, [rating, count]);
  const parsed = ratingProblem(r, c);
  const dirty = parsed.rating !== rating || parsed.count !== count || parsed.error !== null;

  async function save() {
    setSaved(false);
    if (parsed.error) return setError(parsed.error);
    setError(await onSave(parsed.rating, parsed.count));
    setSaved(true);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Google rating on the offer page</CardTitle>
        <CardDescription>The big number and &ldquo;Google rating from N reviews&rdquo; at the top of the offer page&rsquo;s reviews. Type the real figures from your Google Business profile. They show only when both are filled in; leave both empty to keep the placeholder.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:max-w-md sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="g-rating">Rating (1 to 5)</Label><Input id="g-rating" inputMode="decimal" placeholder="4.9" value={r} onChange={(e) => { setR(e.target.value); setSaved(false); }} /></div>
          <div className="space-y-1.5"><Label htmlFor="g-count">Number of reviews</Label><Input id="g-count" inputMode="numeric" placeholder="212" value={c} onChange={(e) => { setC(e.target.value); setSaved(false); }} /></div>
        </div>
        <FormError message={error} />
        <div className="flex items-center gap-3"><Button size="sm" disabled={busy || !dirty} onClick={save}>Save</Button>{saved && !error ? <span className="text-sm text-emerald-800" role="status">Saved as a draft.</span> : null}</div>
      </CardContent>
    </Card>
  );
}

// One click to move the home page's Google reviews between SociableKIT and Trustindex.
//  * To Trustindex: the choice is saved and is live at once, with no publishing (the home page asks for it when it loads, and then never loads SociableKIT).
//  * Back to SociableKIT: the choice is saved and published, so the website is rebuilt (about 3 minutes).
// Owners with two-factor only, like the Meta Pixel and Google Analytics screens.
function WidgetCard() {
  const [state, setState] = useState<'loading' | 'unavailable' | 'ready'>('loading');
  const [current, setCurrent] = useState<ReviewsWidget>('sociablekit');
  const [waiting, setWaiting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([supabase.from('tracking_settings').select('reviews_widget').single(), supabase.rpc('content_has_changes')]);
    if (s.error || !s.data) return setState('unavailable');
    setCurrent(asWidget((s.data as { reviews_widget?: unknown }).reviews_widget));
    setWaiting(c.data === true);
    setState('ready');
  }, []);
  useEffect(() => { void load(); }, [load]);

  const next = otherWidget(current);

  async function switchNow() {
    setBusy(true); setError(null); setMessage(null); setConfirm(false);
    const saved = await supabase.rpc('set_reviews_widget', { p_widget: next });
    if (saved.error) {
      setBusy(false);
      return setError(widgetErrorMessage(saved.error.message, 'save'));
    }
    if (next === 'trustindex') {
      setMessage('Switched to Trustindex. It is live now: no publishing needed, and SociableKIT is no longer loaded, so it counts no views.');
      setBusy(false);
      await load();
      return;
    }
    const published = await supabase.rpc('publish_release', { p_note: `Reviews widget: ${WIDGET_NAMES[next]}` });
    if (published.error) {
      setBusy(false);
      await load();
      return setError(widgetErrorMessage(published.error.message, 'publish'));
    }
    setMessage('Switched to SociableKIT and published. The website is rebuilt in about 3 minutes; until then the home page keeps showing Trustindex.');
    setBusy(false);
    await load();
  }

  if (state === 'loading') return null;
  if (state === 'unavailable') {
    return <p className="rounded-xl border border-concrete bg-paper px-4 py-3 text-sm">The reviews widget switch is not available. Only an owner signed in with two-factor can use it, and it needs the latest database update.</p>;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Home page Google reviews widget</CardTitle>
        <CardDescription>
          The home page shows your Google reviews with <b>{WIDGET_NAMES[current]}</b> right now. If SociableKIT stops showing (its free views run out), switch to Trustindex: it is live at once, needs no publishing and has no view limit. Switching back to SociableKIT publishes and rebuilds the website.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <FormError message={error} />
        {message ? <p className="text-sm font-medium text-emerald-800" role="status">{message}</p> : null}
        {confirm ? (
          <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm" role="alert">
            <p>There are other changes saved as drafts (text, photos, reviews or blog). Publishing puts <b>all of them</b> on the website too. Switch anyway?</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy} onClick={switchNow}>Yes, switch to {WIDGET_NAMES[next]} and publish</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Button disabled={busy} onClick={() => (waiting && next === 'sociablekit' ? setConfirm(true) : void switchNow())}>{busy ? 'Switching…' : `Switch to ${WIDGET_NAMES[next]}`}</Button>
        )}
        <p className="text-sm text-gunmetal">Both widgets show the same Google reviews, each in its own look. When Trustindex is chosen, SociableKIT is never loaded, so it counts no views.</p>
      </CardContent>
    </Card>
  );
}

function ReviewsContent() {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [rating, setRating] = useState<{ google_rating: number | null; google_review_count: number | null }>({ google_rating: null, google_review_count: null });
  const [uploaded, setUploaded] = useState<Map<string, UploadedMedia>>(new Map());
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [r, s] = await Promise.all([
      supabase.from('reviews').select(COLUMNS).order('position', { ascending: true }).order('id', { ascending: true }),
      supabase.from('review_settings').select('google_rating, google_review_count').single(),
    ]);
    if (r.error || s.error) return setError('Could not load the reviews. Reload the page.');
    setReviews((r.data ?? []) as Review[]);
    setRating({ google_rating: s.data?.google_rating === null || s.data?.google_rating === undefined ? null : Number(s.data.google_rating), google_review_count: s.data?.google_review_count ?? null });
  }, []);
  useEffect(() => { void load(); loadUploaded().then((l) => setUploaded(new Map(l.map((m) => [m.id, m])))).catch(() => undefined); }, [load]);

  const addUploaded = useCallback((m: UploadedMedia) => setUploaded((p) => new Map(p).set(m.id, m)), []);
  const run = useCallback(async (job: () => PromiseLike<{ error: { message?: string } | null }>, success: string): Promise<string | null> => {
    setBusy(true); setError(null); setNote(null);
    const { error: e } = await job();
    setBusy(false);
    if (e) { const text = reviewErrorMessage(e.message); setError(text); return text; }
    setNote(success);
    await load();
    return null;
  }, [load]);

  const ids = useMemo(() => (reviews ?? []).map((r) => r.id), [reviews]);
  const move = (id: number, dir: -1 | 1) => run(() => supabase.rpc('reorder_reviews', { p_ids: moveId(ids, id, dir) }), 'Order saved as a draft.');
  const save = async (id: number | 'new', d: ReviewDraft) => {
    const res = await run(() => (id === 'new' ? supabase.from('reviews').insert(d) : supabase.from('reviews').update(d).eq('id', id)), id === 'new' ? 'Review added as a draft.' : 'Review saved as a draft.');
    if (!res) setEditing(null);
    return res;
  };
  const live = (reviews ?? []).filter(isLive).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
          <h1 className="mt-1 text-3xl">Reviews</h1>
          <p className="mt-1 max-w-3xl text-gunmetal">
            The customer reviews on the <b>home page</b> and the <b>offer page</b>. A review goes on the website only when it is <b>visible</b> and marked as a <b>real customer review</b>, and only after an owner publishes. Until then the pages keep their placeholder cards.
          </p>
        </div>
        {editing === null && (reviews?.length ?? 0) < LIMITS.reviews ? <Button onClick={() => { setEditing('new'); setNote(null); }}>Add a review</Button> : null}
      </div>
      <WidgetCard />
      <FormError message={error} />
      {note ? <p className="text-sm font-medium text-emerald-800" role="status">{note} It goes on the website when an owner publishes on the <Link to="/content" className="underline">Content</Link> screen.</p> : null}

      {editing === 'new' ? <Editor key="new" title="Add a review" initial={emptyDraft()} uploaded={uploaded} onUploaded={addUploaded} busy={busy} onSave={(d) => save('new', d)} onCancel={() => setEditing(null)} /> : null}

      {!reviews ? (error ? null : <p className="text-gunmetal" role="status">Loading…</p>) : (
        <>
          <section className="space-y-3" aria-label="All reviews">
            <h2 className="text-2xl">All reviews <span className="text-base font-normal text-gunmetal">({reviews.length} of {LIMITS.reviews}; {live} will show on the website)</span></h2>
            {reviews.length === 0 ? <p className="rounded-xl border border-concrete bg-paper px-4 py-3 text-sm">No reviews yet. The pages show their placeholder cards. Add a review, tick &ldquo;real customer review&rdquo;, then publish.</p> : (
              <ul className="space-y-3">
                {reviews.map((r, i) => {
                  if (editing === r.id) return <li key={r.id}><Editor title="Edit the review" initial={draftOf(r)} uploaded={uploaded} onUploaded={addUploaded} busy={busy} onSave={(d) => save(r.id, d)} onCancel={() => setEditing(null)} /></li>;
                  const why = notShownReason(r);
                  const url = r.photo_media ? photoUrl(uploaded.get(r.photo_media)) : null;
                  return (
                    <li key={r.id} className={`flex flex-col gap-4 rounded-xl border p-4 sm:flex-row ${why ? 'border-dashed border-alloy bg-paper' : 'border-concrete bg-white'}`}>
                      <div className="flex shrink-0 items-start gap-3 sm:flex-col sm:items-center">
                        {url ? <img src={url} alt={r.photo_alt ?? ''} className="h-14 w-14 rounded-full bg-concrete object-cover" /> : <span className="grid h-14 w-14 place-items-center rounded-full bg-concrete text-lg text-gunmetal" aria-hidden="true">{r.author.slice(0, 1).toUpperCase()}</span>}
                        <span className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-9 px-3" disabled={busy || i === 0} onClick={() => move(r.id, -1)} aria-label={`Move ${r.author} up`}>↑</Button>
                          <Button size="sm" variant="outline" className="h-9 px-3" disabled={busy || i === reviews.length - 1} onClick={() => move(r.id, 1)} aria-label={`Move ${r.author} down`}>↓</Button>
                        </span>
                      </div>
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <b>{r.author}</b>{r.car ? <span className="text-sm text-gunmetal">{r.car}</span> : null}<Stars n={r.rating} />
                          {why ? <Badge className="bg-amber-100 normal-case text-amber-900">{why}</Badge> : <Badge className="bg-emerald-100 normal-case text-emerald-900">Will show: {whereText(r)}</Badge>}
                        </div>
                        <p className="text-sm">&ldquo;{r.body}&rdquo;</p>
                        <p className="text-xs text-gunmetal">{r.source}{monthYear(r.review_date) ? `, ${monthYear(r.review_date)}` : ''}</p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(r.id); setNote(null); }}>Edit</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => supabase.from('reviews').update({ visible: !r.visible }).eq('id', r.id), r.visible ? 'Hidden (a draft change).' : 'Visible again (a draft change).')}>{r.visible ? 'Hide' : 'Show'}</Button>
                          {confirmDelete === r.id ? (
                            <>
                              <Button size="sm" disabled={busy} onClick={() => { setConfirmDelete(null); void run(() => supabase.from('reviews').delete().eq('id', r.id), 'Review deleted from the draft.'); }}>Yes, delete it</Button>
                              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>Cancel</Button>
                            </>
                          ) : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDelete(r.id)}>Delete</Button>}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <RatingCard rating={rating.google_rating} count={rating.google_review_count} busy={busy} onSave={(g, n) => run(() => supabase.from('review_settings').update({ google_rating: g, google_review_count: n }).eq('id', 1), 'Google rating saved as a draft.')} />
        </>
      )}
    </div>
  );
}

export function Reviews() {
  return <Protected>{() => <ReviewsContent />}</Protected>;
}
