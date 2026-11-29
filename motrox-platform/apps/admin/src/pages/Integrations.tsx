import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { HelpCircle } from 'lucide-react';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge } from '../components/ui/select';
import { fmtDubai, timeAgo } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useLiveRefresh } from '../lib/useLiveRefresh';

interface Endpoint {
  id: number;
  name: string;
  url: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}
interface Delivery {
  id: number;
  state: 'pending' | 'delivered' | 'failed';
  attempts: number;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
  next_attempt_at: string;
  endpoint: { name: string } | null;
  event: { event_type: string; lead_reference: string | null } | null;
}

const EVENTS: { id: string; label: string; help: string }[] = [
  { id: 'lead.created', label: 'New enquiry', help: 'when someone sends the form' },
  { id: 'lead.status_changed', label: 'Status change', help: 'when staff mark an enquiry Contacted or Closed' },
];

const STATE_STYLE: Record<Delivery['state'], string> = {
  delivered: 'bg-green-100 text-green-900',
  pending: 'bg-amber-100 text-amber-900',
  failed: 'bg-red/10 text-red-deep',
};
const STATE_LABEL: Record<Delivery['state'], string> = { delivered: 'Delivered', pending: 'Waiting', failed: 'Failed' };

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// The database words its own refusals in plain English; anything else gets a generic message.
function friendly(e: { message?: string; code?: string } | null): string {
  if (!e) return '';
  if (e.code === '22023' && e.message) return e.message;
  return 'That did not work. Check your connection and try again.';
}

function IntegrationsContent() {
  const [endpoints, setEndpoints] = useState<Endpoint[] | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['lead.created']);

  const load = useCallback(async () => {
    const [ep, dl] = await Promise.all([
      supabase.from('webhook_endpoints').select('id, name, url, events, is_active, created_at').order('id'),
      supabase
        .from('webhook_deliveries')
        .select('id, state, attempts, last_status, last_error, created_at, delivered_at, next_attempt_at, endpoint:webhook_endpoints(name), event:outbox_events(event_type, lead_reference)')
        .order('created_at', { ascending: false })
        .limit(50),
    ]);
    if (ep.error || dl.error) {
      setError('Could not load integrations. Check your connection and try again.');
      return;
    }
    setError(null);
    setEndpoints((ep.data ?? []) as Endpoint[]);
    setDeliveries((dl.data ?? []) as unknown as Delivery[]);
  }, []);

  // the delivery history reloads when a delivery changes; no timer asks every few seconds.
  // (Endpoints are not streamed because their row holds the signing secret; this screen reloads them after its own actions.)
  useLiveRefresh(['webhook_deliveries'], () => void load());
  useEffect(() => {
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(c);
  }, []);

  async function run(key: string, action: () => PromiseLike<{ error: { message?: string; code?: string } | null }>, done: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    const { error: e } = await action();
    setBusy(null);
    if (e) return setError(friendly(e));
    setNotice(done);
    await load();
  }

  async function add(ev: FormEvent) {
    ev.preventDefault();
    setBusy('add');
    setError(null);
    setNotice(null);
    setSecret(null);
    const { data, error: e } = await supabase.rpc('create_webhook_endpoint', { p_name: name.trim(), p_url: url.trim(), p_events: events });
    setBusy(null);
    if (e || !data) return setError(friendly(e));
    const row = (Array.isArray(data) ? data[0] : data) as { out_secret: string };
    setSecret({ name: name.trim(), value: row.out_secret });
    setName('');
    setUrl('');
    setEvents(['lead.created']);
    await load();
  }

  async function rotate(ep: Endpoint) {
    if (!window.confirm(`Make a new signing secret for "${ep.name}"? The old one stops working straight away, so update the receiving tool too.`)) return;
    setBusy('rotate' + ep.id);
    setError(null);
    setNotice(null);
    const { data, error: e } = await supabase.rpc('rotate_webhook_secret', { p_id: ep.id });
    setBusy(null);
    if (e || typeof data !== 'string') return setError(friendly(e));
    setSecret({ name: ep.name, value: data });
  }

  async function copy() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the secret is shown on screen to copy by hand */
    }
  }

  const toggleEvent = (id: string) => setEvents((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-3">
          <h1 className="text-3xl">Integrations</h1>
          <Link
            to="/integrations/guide"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-gunmetal transition-colors hover:bg-concrete hover:text-red focus-visible:outline-red"
            title="How to connect a CRM: read the guide"
            aria-label="How to connect a CRM: read the guide"
          >
            <HelpCircle className="h-6 w-6" aria-hidden />
          </Link>
        </div>
        <p className="mt-1 max-w-3xl text-gunmetal">
          Send every new enquiry to a CRM or any tool that accepts webhooks (Zapier, Make, n8n, Zoho, HubSpot, Odoo, your own system). Saving an enquiry never waits for these: if a tool is down, its deliveries are retried and the enquiry is safe.{' '}
          <Link to="/integrations/guide" className="font-medium text-red hover:underline">Not sure how? Read the step-by-step guide, or get an AI prompt</Link>.
        </p>
      </div>

      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}

      {secret ? (
        <Card className="border-red">
          <CardHeader>
            <CardTitle>Signing secret for “{secret.name}”</CardTitle>
            <CardDescription>Shown once. Copy it into the receiving tool now: it is how that tool checks a message really came from Motrox. It cannot be read again; make a new one if it is lost.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <code className="block break-all rounded-xl bg-carbon p-4 font-mono text-sm text-white">{secret.value}</code>
            <div className="flex gap-2">
              <Button size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
              <Button size="sm" variant="outline" onClick={() => setSecret(null)}>I have saved it</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Endpoints</CardTitle>
          <CardDescription>Where enquiries are sent.</CardDescription>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-y border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr>
                <th className="px-5 py-3 font-semibold">Name</th>
                <th className="px-3 py-3 font-semibold">Address</th>
                <th className="px-3 py-3 font-semibold">Sends</th>
                <th className="px-3 py-3 font-semibold">State</th>
                <th className="px-5 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {endpoints === null ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr>
              ) : endpoints.length === 0 ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-gunmetal">No integrations yet. Add one below.</td></tr>
              ) : (
                endpoints.map((ep) => (
                  <tr key={ep.id}>
                    <td className="px-5 py-3 font-medium">{ep.name}</td>
                    <td className="px-3 py-3 font-mono text-xs" title={ep.url}>{host(ep.url)}</td>
                    <td className="px-3 py-3 text-gunmetal">{ep.events.map((e) => EVENTS.find((x) => x.id === e)?.label ?? e).join(', ')}</td>
                    <td className="px-3 py-3">
                      {ep.is_active ? <Badge className="bg-green-100 text-green-900 normal-case">Active</Badge> : <Badge className="bg-concrete text-gunmetal normal-case">Paused</Badge>}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" disabled={!!busy || !ep.is_active} onClick={() => run('test' + ep.id, () => supabase.rpc('send_test_webhook', { p_id: ep.id }), 'Test event queued. It is sent within about two minutes; watch the history below.')}>
                          Send test
                        </Button>
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('active' + ep.id, () => supabase.rpc('set_webhook_active', { p_id: ep.id, p_active: !ep.is_active }), ep.is_active ? 'Paused. Events are kept and sent when you resume.' : 'Resumed.')}>
                          {ep.is_active ? 'Pause' : 'Resume'}
                        </Button>
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => rotate(ep)}>New secret</Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-deep"
                          disabled={!!busy}
                          onClick={() => {
                            if (window.confirm(`Delete "${ep.name}"? Its delivery history is deleted too. This cannot be undone.`)) void run('del' + ep.id, () => supabase.rpc('delete_webhook_endpoint', { p_id: ep.id }), 'Deleted.');
                          }}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Add an integration</CardTitle>
          <CardDescription>You need the web address (webhook URL) from the receiving tool. It must start with https://.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={add} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="i-name">Name</Label>
              <Input id="i-name" placeholder="e.g. Zoho CRM" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="i-url">Webhook address</Label>
              <Input id="i-url" type="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} required maxLength={500} />
            </div>
            <fieldset className="space-y-2 sm:col-span-2">
              <legend className="text-sm font-semibold">Send me</legend>
              {EVENTS.map((ev) => (
                <label key={ev.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-red" checked={events.includes(ev.id)} onChange={() => toggleEvent(ev.id)} />
                  <span><strong>{ev.label}</strong> <span className="text-gunmetal">{ev.help}</span></span>
                </label>
              ))}
            </fieldset>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={busy === 'add' || events.length === 0 || !name.trim() || !url.trim()}>
                {busy === 'add' ? 'Adding…' : 'Add integration'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Delivery history</CardTitle>
          <CardDescription>The latest 50. Failed deliveries were tried 10 times over about 3 days; press Retry once the receiving tool is fixed.</CardDescription>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-y border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr>
                <th className="px-5 py-3 font-semibold">When</th>
                <th className="px-3 py-3 font-semibold">Endpoint</th>
                <th className="px-3 py-3 font-semibold">Event</th>
                <th className="px-3 py-3 font-semibold">Enquiry</th>
                <th className="px-3 py-3 font-semibold">State</th>
                <th className="px-3 py-3 font-semibold">Tries</th>
                <th className="px-5 py-3 font-semibold">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {deliveries === null ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr>
              ) : deliveries.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gunmetal">Nothing sent yet.</td></tr>
              ) : (
                deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-gunmetal" title={fmtDubai(d.created_at)}>{timeAgo(d.created_at, now)}</td>
                    <td className="px-3 py-3">{d.endpoint?.name ?? '–'}</td>
                    <td className="px-3 py-3 font-mono text-xs">{d.event?.event_type ?? '–'}</td>
                    <td className="px-3 py-3 font-mono text-xs">{d.event?.lead_reference ?? '–'}</td>
                    <td className="px-3 py-3"><Badge className={`${STATE_STYLE[d.state]} normal-case`}>{STATE_LABEL[d.state]}</Badge></td>
                    <td className="px-3 py-3">{d.attempts}</td>
                    <td className="px-5 py-3 text-gunmetal">
                      {d.state === 'delivered' ? `Answered ${d.last_status ?? 200}` : d.last_error ?? (d.state === 'pending' ? `Next try ${timeAgo(d.next_attempt_at, now).replace(' ago', '')}` : '')}
                      {d.state !== 'delivered' ? (
                        <Button size="sm" variant="ghost" className="ml-2" disabled={!!busy} onClick={() => run('retry' + d.id, () => supabase.rpc('retry_webhook_delivery', { p_id: d.id }), 'Queued to retry.')}>
                          Retry
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>For the person setting up the receiver</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-gunmetal">
          <p>Messages follow the open <strong>Standard Webhooks</strong> specification: a POST with a JSON body <code>{'{ type, timestamp, data }'}</code> and the headers <code>webhook-id</code> (the same on every retry, so a receiver that stores it never records an enquiry twice), <code>webhook-timestamp</code> and <code>webhook-signature</code>. Answer with any 2xx within 15 seconds.</p>
          <p>Tools like Zapier and Make do not need the signature check. A custom receiver should verify it with any Standard Webhooks library. <Link to="/integrations/guide#verify" className="font-medium text-red hover:underline">Code examples and the full guide</Link>.</p>
        </CardContent>
      </Card>
    </div>
  );
}

export function Integrations() {
  return <Protected ownerOnly>{() => <IntegrationsContent />}</Protected>;
}
