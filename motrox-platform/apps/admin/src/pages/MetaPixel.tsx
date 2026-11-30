import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { FormError } from '../components/AuthShell';
import { Protected } from '../components/Protected';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { capiStatus, META_EVENTS, metaFormProblems, parsePixelCode, type CapiBeat } from '../lib/meta';
import { supabase } from '../lib/supabase';
import { cn } from '../lib/utils';

// Meta Pixel (owners only): paste the base code from Meta, switch it on, publish. The server-side Conversions API needs an access
// token, which is set on the server and never here.

interface Settings { meta_pixel_id: string | null; meta_enabled: boolean; meta_wait_consent: boolean; meta_test_event_code: string | null; updated_at: string }

const tone = { none: 'bg-paper text-gunmetal', ok: 'bg-emerald-50 text-emerald-900', test: 'bg-amber-50 text-amber-900', bad: 'bg-red-50 text-red-deep' } as const;

function MetaPixelContent() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [beat, setBeat] = useState<CapiBeat | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [code, setCode] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [wait, setWait] = useState(false);
  const [testCode, setTestCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, h, c] = await Promise.all([
      supabase.from('tracking_settings').select('meta_pixel_id, meta_enabled, meta_wait_consent, meta_test_event_code, updated_at').single(),
      supabase.from('system_heartbeats').select('last_at, detail').eq('name', 'meta_capi').maybeSingle(),
      supabase.rpc('content_has_changes'),
    ]);
    if (s.error || !s.data) return setError('Could not load the settings. If you have just updated, the database change for this screen may still need to be applied.');
    const row = s.data as Settings;
    setSaved(row);
    setEnabled(row.meta_enabled);
    setWait(row.meta_wait_consent);
    setTestCode(row.meta_test_event_code ?? '');
    setBeat((h.data as CapiBeat | null) ?? null);
    setWaiting(c.data === true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pasted = parsePixelCode(code);
  const id = pasted.id ?? saved?.meta_pixel_id ?? null;
  const problems = [...(pasted.problem ? [pasted.problem] : []), ...metaFormProblems({ id, enabled, testCode })];
  const dirty = !!saved && (pasted.id !== null || enabled !== saved.meta_enabled || wait !== saved.meta_wait_consent || (testCode.trim() || null) !== saved.meta_test_event_code);

  async function save(publish: boolean) {
    setBusy(true); setError(null); setMessage(null);
    const { error: e } = await supabase.rpc('set_meta_pixel', { p_pixel_id: id, p_enabled: enabled, p_wait_consent: wait, p_test_code: testCode.trim() || null });
    if (e) {
      setBusy(false);
      return setError(/owner_only/.test(e.message) ? 'Only an owner with a two-factor sign-in can change this.' : /bad_pixel_id/.test(e.message) ? 'That Pixel ID is not valid.' : 'That did not work. Check the details and try again.');
    }
    if (publish) {
      const p = await supabase.rpc('publish_release', { p_note: enabled ? 'Meta Pixel on' : 'Meta Pixel off' });
      if (p.error) {
        setBusy(false);
        await load();
        return setError(/publish_rate_limited/.test(p.error.message) ? 'Saved, but too many releases were published in the last hour. Press Publish under Content in a little while.' : 'Saved, but publishing did not work. Press Publish under Content.');
      }
      setMessage('Saved and published. The website is rebuilt in about 3 minutes; then the pixel is on every page, including the offer page.');
    } else {
      setMessage('Saved. It goes on the website the next time an owner presses Publish under Content.');
    }
    setCode('');
    setBusy(false);
    await load();
  }

  const status = capiStatus(beat);

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Meta Pixel</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">Track visits and enquiries for your Facebook and Instagram adverts. Paste the code Meta gives you, switch it on and publish. When the client moves to another pixel, paste the new code here again.</p>
      </div>
      <FormError message={error} />
      {!saved ? (error ? null : <p className="text-gunmetal" role="status">Loading…</p>) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Pixel</CardTitle>
              <CardDescription>
                In Meta: Events Manager, your pixel, Set up, <b>Install code manually</b>, copy the code. Paste all of it below (or just the Pixel ID, a 15 or 16 digit number).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-1">
                <Label htmlFor="meta-code">Meta Pixel code</Label>
                <Textarea id="meta-code" rows={7} className="font-mono text-xs" placeholder={'<!-- Meta Pixel Code -->\n<script> … fbq(\'init\', \'1234567890123456\'); … </script>'} value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
              </div>
              {pasted.id ? (
                <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
                  Found Pixel ID <b className="font-mono">{pasted.id}</b>.
                  {pasted.notes.map((n) => <span key={n} className="mt-1 block text-emerald-800">{n}</span>)}
                </div>
              ) : null}
              <p className="text-sm">
                {saved.meta_pixel_id ? <>Saved Pixel ID: <b className="font-mono">{saved.meta_pixel_id}</b> ({saved.meta_enabled ? 'switched on' : 'switched off'}).</> : 'No pixel saved yet.'}
              </p>

              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1 accent-red" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span><b>The pixel is {enabled ? 'ON' : 'OFF'}.</b> {enabled ? 'It runs on every page, including the offer page, after you publish.' : 'It is not on the website.'}</span>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1 accent-red" checked={wait} onChange={(e) => setWait(e.target.checked)} />
                <span>
                  <b>Wait for the visitor to press Accept on the cookie banner.</b> {wait ? 'The pixel loads only after Accept, like the other measurement tools.' : 'Not waiting: the pixel loads on every visit, except for a visitor who pressed “No thanks” or whose browser sends Global Privacy Control. The cookie banner says so. Check the privacy policy mentions it.'}
                </span>
              </label>
              <div className="max-w-sm space-y-1">
                <Label htmlFor="meta-test">Test event code (optional)</Label>
                <Input id="meta-test" placeholder="TEST12345" value={testCode} onChange={(e) => setTestCode(e.target.value.toUpperCase())} />
                <p className="text-sm text-gunmetal">From Meta’s <b>Test events</b> screen. While it is set, server-side events appear there and are not counted in reports. Clear it when testing is done.</p>
              </div>

              {problems.map((p) => <p key={p} className="text-sm text-red-deep" role="alert">{p}</p>)}
              {message ? <p className="text-sm font-medium text-emerald-800" role="status">{message}</p> : null}
              {waiting ? <p className="text-sm text-amber-900">Other changes are waiting to be published in Content. “Save and publish” publishes those too.</p> : null}
              <div className="flex flex-wrap gap-3">
                <Button disabled={busy || !dirty || problems.length > 0} onClick={() => save(true)}>{busy ? 'Working…' : 'Save and publish'}</Button>
                <Button variant="outline" disabled={busy || !dirty || problems.length > 0} onClick={() => save(false)}>Save only</Button>
                {saved.meta_pixel_id ? <Button variant="ghost" disabled={busy} onClick={() => { setCode(''); setEnabled(false); }}>Switch off</Button> : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Server-side events (Conversions API)</CardTitle>
              <CardDescription>For each enquiry the server also tells Meta, so your results stay accurate when a browser blocks the pixel. It uses the same event id as the pixel, so Meta counts each enquiry once.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className={cn('rounded-xl px-4 py-3 text-sm', tone[status.level])} role="status">{status.text}</p>
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                <li>In Meta Events Manager open your pixel, Settings, <b>Conversions API</b>, and press <b>Generate access token</b>. Copy it.</li>
                <li>On the computer where the project is, open a terminal in <code>motrox-platform/apps/api</code> and run <code>npx wrangler secret put META_CAPI_TOKEN</code>. Paste the token when it asks. <b>Never paste it here or send it in a chat</b>: it is a password.</li>
                <li>To check it works: set a Test event code above, save, send a test enquiry from the website, and look on Meta’s Test events screen. You should see the Lead once from the Browser and once from the Server, marked as deduplicated. Then clear the test code.</li>
              </ol>
              <p className="text-sm text-gunmetal">An enquiry from a visitor who pressed “No thanks” is never sent. Names, phone numbers and emails are scrambled (SHA-256) before they leave.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>What is sent to Meta</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y divide-concrete text-sm">
                {META_EVENTS.map((ev) => (
                  <li key={ev.name} className="grid gap-1 py-2.5 sm:grid-cols-[190px_1fr]">
                    <b className="font-mono">{ev.name}{ev.server ? ' (+ server)' : ''}</b>
                    <span>{ev.when}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-gunmetal">Never sent: names, phone numbers, emails, messages or car details. Automatic button and form tracking by Meta is switched off.</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export function MetaPixel() {
  return <Protected ownerOnly>{() => <MetaPixelContent />}</Protected>;
}
