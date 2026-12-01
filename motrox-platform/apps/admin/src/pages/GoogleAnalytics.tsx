import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { FormError } from '../components/AuthShell';
import { Protected } from '../components/Protected';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { analyticsFormProblems, GA_EVENTS, parseAnalyticsCode } from '../lib/analytics';
import { supabase } from '../lib/supabase';

// Google Analytics 4 (owners only): paste the Google tag (or the measurement id), switch it on, publish. No secret is involved.

interface Settings { ga_measurement_id: string | null; ga_enabled: boolean; ga_wait_consent: boolean; updated_at: string }

function GoogleAnalyticsContent() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [code, setCode] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [wait, setWait] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([
      supabase.from('tracking_settings').select('ga_measurement_id, ga_enabled, ga_wait_consent, updated_at').single(),
      supabase.rpc('content_has_changes'),
    ]);
    if (s.error || !s.data) return setError('Could not load the settings. If you have just updated, the database change for this screen may still need to be applied.');
    const row = s.data as Settings;
    setSaved(row);
    setEnabled(row.ga_enabled);
    setWait(row.ga_wait_consent);
    setWaiting(c.data === true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pasted = parseAnalyticsCode(code);
  const id = pasted.id ?? saved?.ga_measurement_id ?? null;
  const problems = [...(pasted.problem ? [pasted.problem] : []), ...analyticsFormProblems({ id, enabled })];
  const dirty = !!saved && (pasted.id !== null || enabled !== saved.ga_enabled || wait !== saved.ga_wait_consent);

  async function save(publish: boolean) {
    setBusy(true); setError(null); setMessage(null);
    const { error: e } = await supabase.rpc('set_google_analytics', { p_measurement_id: id, p_enabled: enabled, p_wait_consent: wait });
    if (e) {
      setBusy(false);
      return setError(/owner_only/.test(e.message) ? 'Only an owner with a two-factor sign-in can change this.' : /bad_measurement_id/.test(e.message) ? 'That measurement id is not valid.' : 'That did not work. Check the details and try again.');
    }
    if (publish) {
      const p = await supabase.rpc('publish_release', { p_note: enabled ? 'Google Analytics on' : 'Google Analytics off' });
      if (p.error) {
        setBusy(false);
        await load();
        return setError(/publish_rate_limited/.test(p.error.message) ? 'Saved, but too many releases were published in the last hour. Press Publish under Content in a little while.' : 'Saved, but publishing did not work. Press Publish under Content.');
      }
      setMessage('Saved and published. The website is rebuilt in about 3 minutes; then Google Analytics is on every page, including the offer page.');
    } else {
      setMessage('Saved. It goes on the website the next time an owner presses Publish under Content.');
    }
    setCode('');
    setBusy(false);
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Google Analytics</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">See how many people visit, which pages and adverts bring them, and how many send an enquiry or tap WhatsApp or the phone. Paste the Google tag, switch it on and publish. When the client moves to another property, paste the new tag here again.</p>
      </div>
      <FormError message={error} />
      {!saved ? (error ? null : <p className="text-gunmetal" role="status">Loading…</p>) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Google tag</CardTitle>
              <CardDescription>
                In Google Analytics: <b>Admin</b>, <b>Data streams</b>, click your website, then <b>View tag instructions</b> or copy the <b>Measurement ID</b> (it starts with <b>G-</b>). Paste the whole tag below, or just the id.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-1">
                <Label htmlFor="ga-code">Google tag or measurement id</Label>
                <Textarea id="ga-code" rows={6} className="font-mono text-xs" placeholder={'G-ABC123XYZ9\n\nor the whole <!-- Google tag (gtag.js) --> code'} value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
              </div>
              {pasted.id ? (
                <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
                  Found measurement id <b className="font-mono">{pasted.id}</b>.
                  {pasted.notes.map((n) => <span key={n} className="mt-1 block text-emerald-800">{n}</span>)}
                </div>
              ) : null}
              <p className="text-sm">
                {saved.ga_measurement_id ? <>Saved measurement id: <b className="font-mono">{saved.ga_measurement_id}</b> ({saved.ga_enabled ? 'switched on' : 'switched off'}).</> : 'No measurement id saved yet.'}
              </p>

              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1 accent-red" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span><b>Google Analytics is {enabled ? 'ON' : 'OFF'}.</b> {enabled ? 'It runs on every page, including the offer page, after you publish.' : 'It is not on the website.'}</span>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1 accent-red" checked={wait} onChange={(e) => setWait(e.target.checked)} />
                <span>
                  <b>Wait for the visitor to press Accept on the cookie banner.</b> {wait ? 'Google Analytics loads only after Accept. Fewer visits are counted, but it is the safest choice.' : 'Not waiting: it counts every visit, except for a visitor who pressed “No thanks” or whose browser sends Global Privacy Control. Advertising features stay off until Accept. The cookie banner says so. Check the privacy policy mentions it.'}
                </span>
              </label>

              {problems.map((p) => <p key={p} className="text-sm text-red-deep" role="alert">{p}</p>)}
              {message ? <p className="text-sm font-medium text-emerald-800" role="status">{message}</p> : null}
              {waiting ? <p className="text-sm text-amber-900">Other changes are waiting to be published in Content. “Save and publish” publishes those too.</p> : null}
              <div className="flex flex-wrap gap-3">
                <Button disabled={busy || !dirty || problems.length > 0} onClick={() => save(true)}>{busy ? 'Working…' : 'Save and publish'}</Button>
                <Button variant="outline" disabled={busy || !dirty || problems.length > 0} onClick={() => save(false)}>Save only</Button>
                {saved.ga_measurement_id ? <Button variant="ghost" disabled={busy} onClick={() => { setCode(''); setEnabled(false); }}>Switch off</Button> : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Before you switch it on: avoid counting every visit twice</CardTitle>
              <CardDescription>Google Tag Manager is also on the website, and its container may already hold a Google Analytics tag.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>In Tag Manager, open the container, then <b>Tags</b>. If there is a <b>Google Analytics: GA4 Configuration</b> tag (or a GA4 Event tag), <b>pause or delete it</b>, so only this screen sends to Google Analytics. Keep the <b>Google Ads</b> tags: Ads conversions stay in Tag Manager.</p>
              <p className="text-gunmetal">Visits to the test address (<span className="font-mono">motrox.vercel.app</span>) are marked as developer traffic, so you can keep them out of your reports.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Check that it works</CardTitle>
              <CardDescription>Do this once after the website has rebuilt.</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                <li>In Google Analytics open <b>Admin</b>, then <b>DebugView</b>.</li>
                <li>Open the test address of the website in a normal browser window (not private). Press nothing on the cookie banner.</li>
                <li>Within a minute <b>page_view</b> appears in DebugView. Send a test enquiry: <b>generate_lead</b> appears too.</li>
                <li>Then open <b>Admin, Events</b> and switch on <b>Mark as key event</b> for <span className="font-mono">generate_lead</span>, <span className="font-mono">whatsapp_click</span>, <span className="font-mono">phone_click</span> and <span className="font-mono">offer_whatsapp_send</span>. These are your conversions (they appear in Events a day after the first one is received).</li>
                <li>Link Google Analytics to Google Ads (<b>Admin, Product links, Google Ads links</b>) so your adverts see these conversions.</li>
              </ol>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>What is sent to Google Analytics</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y divide-concrete text-sm">
                {GA_EVENTS.map((ev) => (
                  <li key={ev.name} className="grid gap-1 py-2.5 sm:grid-cols-[210px_1fr]">
                    <b className="font-mono">{ev.name}{ev.key ? ' (conversion)' : ''}</b>
                    <span>{ev.when}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-gunmetal">Never sent: names, phone numbers, emails, messages or car details.</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export function GoogleAnalytics() {
  return <Protected ownerOnly>{() => <GoogleAnalyticsContent />}</Protected>;
}
