import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge } from '../components/ui/select';
import { liveVersion, publishErrorMessage, STATE_LABEL, stateHint, type ReleaseState } from '../lib/content';
import { fmtDubai } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useStaffNames } from '../lib/staffNames';
import { useLiveRefresh } from '../lib/useLiveRefresh';
import { cn } from '../lib/utils';
import type { Identity } from '../providers/identity';

interface ReleaseRow {
  version: number;
  note: string | null;
  restored_from: number | null;
  created_by: string | null;
  created_at: string;
  deploy_state: ReleaseState;
  deploy_message: string | null;
  /** Set when the old saved copy was removed to keep the database small (migration 019). Absent before it is applied. */
  thinned_at?: string | null;
}

const STATE_STYLE: Record<ReleaseState, string> = {
  pending: 'bg-amber-100 text-amber-900',
  requested: 'bg-amber-100 text-amber-900',
  ready: 'bg-green-100 text-green-900',
  failed: 'bg-red/10 text-red-deep',
  superseded: 'bg-concrete text-gunmetal',
};

function ContentScreen({ me }: { me: Identity }) {
  const isOwner = me.role === 'owner';
  const names = useStaffNames();
  const [releases, setReleases] = useState<ReleaseRow[] | null>(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<number | null>(null);

  const load = useCallback(async () => {
    const COLUMNS = 'version, note, restored_from, created_by, created_at, deploy_state, deploy_message';
    const list = (columns: string) => supabase.from('content_releases').select(columns).order('version', { ascending: false }).limit(30);
    const [first, changes] = await Promise.all([list(`${COLUMNS}, thinned_at`), supabase.rpc('content_has_changes')]);
    // before migration 019 the thinned_at column does not exist: ask again without it so this screen keeps working
    const rel = first.error ? await list(COLUMNS) : first;
    if (rel.error) return setError('Could not load the releases. Reload the page.');
    setReleases((rel.data ?? []) as unknown as ReleaseRow[]);
    setHasChanges(changes.data === true);
  }, []);

  const live = useLiveRefresh(['content_releases'], () => void load());

  async function act(key: string, run: () => PromiseLike<{ error: { message?: string } | null }>, success: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    const { error: actionError } = await run();
    if (actionError) setError(publishErrorMessage(actionError.message));
    else setNotice(success);
    await load();
    setBusy(null);
  }

  async function publish(e: FormEvent) {
    e.preventDefault();
    await act('publish', () => supabase.rpc('publish_release', { p_note: note.trim() || null }), 'Published. The website is rebuilt within a few minutes; watch the status below.');
    setNote('');
  }

  const liveV = releases ? liveVersion(releases) : null;
  const latest = releases?.[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Content</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          Staff change the website’s photos, text and details as drafts; an owner presses Publish; the website is rebuilt and goes live. Every publish is a numbered release you can go back to.
        </p>
      </div>

      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}
      {live === 'offline' ? (
        <p className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <span>Live connection lost. Build progress will not update by itself.</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>Refresh</Button>
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>What visitors see now</CardTitle>
            <CardDescription>
              {liveV !== null ? `The live website was built from release ${liveV}.` : 'No finished build yet.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {latest && latest.version !== liveV ? (
              <p className={cn('rounded-xl px-4 py-3', latest.deploy_state === 'failed' ? 'bg-red/10 text-red-deep' : 'bg-amber-50 text-amber-900')}>
                Release {latest.version} is not live yet: <strong>{STATE_LABEL[latest.deploy_state]}</strong>. {stateHint(latest.deploy_state)}
                {latest.deploy_message ? <span className="mt-1 block font-medium">{latest.deploy_message}</span> : null}
              </p>
            ) : null}
            <p className={hasChanges ? 'font-medium text-amber-900' : 'text-gunmetal'}>
              {hasChanges ? 'There are saved changes that are not published yet.' : 'There are no unpublished changes.'}
            </p>
            <ul className="space-y-1 font-medium">
              <li><Link to="/content/pages" className="text-red hover:underline">Pages: click any text or photo on the page to change it →</Link></li>
              <li><Link to="/content/shared" className="text-red hover:underline">Shared sections: menu, footer, enquiry form and logo, changed once for every page →</Link></li>
              <li><Link to="/content/media" className="text-red hover:underline">Photo library: every photo on the website, and uploads →</Link></li>
              <li><Link to="/content/gallery" className="text-red hover:underline">Gallery: add, caption, reorder and hide photos →</Link></li>
              <li><Link to="/content/blog" className="text-red hover:underline">Blog: write and publish articles →</Link></li>
              <li><Link to="/content/reviews" className="text-red hover:underline">Reviews: customer reviews for the home page and the offer page →</Link></li>
              {isOwner ? <li><Link to="/content/meta-pixel" className="text-red hover:underline">Meta Pixel: paste the code from Meta to track Facebook and Instagram adverts →</Link></li> : null}
              {isOwner ? <li><Link to="/content/google-analytics" className="text-red hover:underline">Google Analytics: paste the Google tag to see visits and conversions →</Link></li> : null}
              <li><Link to="/content/site" className="text-red hover:underline">Site details: phone, WhatsApp, email, address, hours, company →</Link></li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Publish</CardTitle>
            <CardDescription>
              {isOwner ? 'Makes the saved changes live. Visitors see them after the website is rebuilt, usually within a few minutes.' : 'Only an owner can publish. Save your changes and ask an owner to publish them.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isOwner ? (
              <form onSubmit={publish} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="note">What changed? (optional)</Label>
                  <Input id="note" maxLength={200} placeholder="For example: new WhatsApp number" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                <Button type="submit" disabled={busy !== null || !hasChanges}>
                  {busy === 'publish' ? 'Publishing…' : 'Publish to the website'}
                </Button>
                {!hasChanges ? <p className="text-sm text-gunmetal">Nothing to publish.</p> : null}
              </form>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Releases</CardTitle>
          <CardDescription>Newest first. Restoring puts an earlier release’s details back as a new release.</CardDescription>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-y border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr>
                <th className="px-5 py-3 font-semibold">Release</th>
                <th className="px-3 py-3 font-semibold">When</th>
                <th className="px-3 py-3 font-semibold">By</th>
                <th className="px-3 py-3 font-semibold">Note</th>
                <th className="px-3 py-3 font-semibold">State</th>
                {isOwner ? <th className="px-5 py-3 text-right font-semibold">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {releases === null ? (
                <tr><td colSpan={isOwner ? 6 : 5} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr>
              ) : (
                releases.map((r) => (
                  <tr key={r.version}>
                    <td className="whitespace-nowrap px-5 py-3 font-medium">
                      {r.version}
                      {r.version === liveV ? <Badge className="ml-2 bg-green-100 normal-case text-green-900">Live</Badge> : null}
                    </td>
                    <td className="px-3 py-3 text-gunmetal">{fmtDubai(r.created_at)}</td>
                    <td className="px-3 py-3 text-gunmetal">{r.created_by ? names[r.created_by] ?? 'Staff' : 'System'}</td>
                    <td className="px-3 py-3">{r.note ?? <span className="text-gunmetal">–</span>}</td>
                    <td className="px-3 py-3">
                      <Badge className={cn('normal-case', STATE_STYLE[r.deploy_state])} title={stateHint(r.deploy_state)}>{STATE_LABEL[r.deploy_state]}</Badge>
                      {r.deploy_message && r.deploy_state === 'failed' ? <span className="mt-1 block max-w-xs text-xs text-red-deep">{r.deploy_message}</span> : null}
                      {r.deploy_message && r.deploy_state === 'ready' ? <span className="mt-1 block max-w-xs text-xs text-amber-900">{r.deploy_message}</span> : null}
                    </td>
                    {isOwner ? (
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          {r.deploy_state === 'failed' ? (
                            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act('retry' + r.version, () => supabase.rpc('retry_release_deploy', { p_version: r.version }), 'Build queued again. It starts within about two minutes.')}>
                              Try the build again
                            </Button>
                          ) : null}
                          {r.thinned_at ? (
                            <span className="self-center text-sm text-gunmetal" title="The saved copy of this release was removed to keep the database small.">Old copy removed</span>
                          ) : confirmRestore === r.version ? (
                            <>
                              <Button size="sm" disabled={busy !== null} onClick={() => { setConfirmRestore(null); void act('restore' + r.version, () => supabase.rpc('restore_release', { p_version: r.version }), `Release ${r.version} restored as a new release. The website is being rebuilt.`); }}>
                                Yes, restore release {r.version}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setConfirmRestore(null)}>Cancel</Button>
                            </>
                          ) : (
                            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setConfirmRestore(r.version)}>Restore</Button>
                          )}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function Content() {
  return <Protected>{(me) => <ContentScreen me={me} />}</Protected>;
}
