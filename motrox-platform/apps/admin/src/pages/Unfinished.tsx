import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { EnquiryTabs } from '../components/EnquiryTabs';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge, Select } from '../components/ui/select';
import { PAGE_SIZE, buildCaptureSearchOr, fmtDubai, isOfferPage, timeAgo } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useLiveRefresh } from '../lib/useLiveRefresh';

interface CaptureRow {
  id: number;
  client_reference: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  vehicle: string | null;
  service_requested: string | null;
  ip_address: string | null;
  country: string | null;
  utm_source: string | null;
  utm_campaign: string | null;
  source_page: string | null;
  status: 'unfinished' | 'submitted';
  lead_id: number | null;
  update_count: number;
  first_seen_at: string;
  last_seen_at: string;
}

const COLUMNS =
  'id, client_reference, name, phone, email, vehicle, service_requested, ip_address, country, utm_source, utm_campaign, source_page, status, lead_id, update_count, first_seen_at, last_seen_at';

function UnfinishedContent({ owner }: { owner: boolean }) {
  const [params, setParams] = useSearchParams();
  const show = params.get('show') === 'submitted' || params.get('show') === 'all' ? params.get('show')! : 'unfinished';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  const search = params.get('q') ?? '';

  const [rows, setRows] = useState<CaptureRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [live, setLive] = useState(true);
  const [now, setNow] = useState(Date.now());
  const seen = useRef<Set<number>>(new Set());
  const [fresh, setFresh] = useState<Set<number>>(new Set());

  function setParam(key: string, value: string) {
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
        return next;
      },
      { replace: true },
    );
  }

  // the search box writes to the address after a short pause
  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== (params.get('q') ?? '')) setParam('q', q);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    let query = supabase.from('lead_captures').select(COLUMNS, { count: 'exact' });
    if (show !== 'all') query = query.eq('status', show);
    const or = buildCaptureSearchOr(search);
    if (or) query = query.or(or);
    const { data, count, error: loadError } = await query
      .order('last_seen_at', { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (loadError) {
      setError('Could not load entries. Check your connection and try again.');
      return;
    }
    setError(null);
    const list = (data ?? []) as CaptureRow[];
    // highlight entries that are new or were just updated since the last refresh
    if (seen.current.size > 0) {
      const changed = new Set<number>();
      list.forEach((r) => {
        if (!seen.current.has(r.id)) changed.add(r.id);
      });
      setFresh(changed);
    }
    list.forEach((r) => seen.current.add(r.id));
    setRows(list);
    setTotal(count ?? 0);
    setUpdatedAt(Date.now());
  }, [show, search, page]);

  useEffect(() => {
    seen.current = new Set();
    setFresh(new Set());
    setRows(null);
    void load();
  }, [load]);

  // live: no timer. The database tells us when an entry is added or changed, and only then do we reload.
  const link = useLiveRefresh(['lead_captures'], () => void load(), live);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Enquiries</h1>
        <p className="mt-1 text-gunmetal">
          What people typed into the website form, saved as they type, even if they never pressed send. Times are Dubai time.
        </p>
      </div>
      <EnquiryTabs owner={owner} exportType="unfinished" />

      <Card>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-3">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="u-q">Search</Label>
            <Input id="u-q" placeholder="Phone, email, name, IP address or reference (MX-…)" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="u-show">Show</Label>
            <Select id="u-show" className="h-12 w-full" value={show} onChange={(e) => setParam('show', e.target.value === 'unfinished' ? '' : e.target.value)}>
              <option value="unfinished">Not sent yet</option>
              <option value="submitted">Sent (became an enquiry)</option>
              <option value="all">All</option>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm text-gunmetal sm:col-span-3">
            <span className="flex items-center gap-2" role="status">
              <span className={live ? 'h-2.5 w-2.5 animate-pulse rounded-full bg-green-600' : 'h-2.5 w-2.5 rounded-full bg-alloy'} aria-hidden />
              {!live ? 'Paused' : link === 'live' ? 'Live: updates the moment someone types or sends' : link === 'connecting' ? 'Connecting…' : 'Live connection is down. Press Refresh; it reconnects by itself.'}
              {updatedAt ? ` · list refreshed ${timeAgo(new Date(updatedAt).toISOString(), now)}` : ''}
            </span>
            <span className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Refresh
              </Button>
              <Button variant="outline" size="sm" onClick={() => setLive((v) => !v)}>
                {live ? 'Pause' : 'Resume'}
              </Button>
            </span>
          </div>
        </CardContent>
      </Card>

      <FormError message={error} />

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr>
                <th className="px-5 py-3 font-semibold">Last activity</th>
                <th className="px-3 py-3 font-semibold">Phone</th>
                <th className="px-3 py-3 font-semibold">Email</th>
                <th className="px-3 py-3 font-semibold">Name</th>
                <th className="px-3 py-3 font-semibold">Car / service</th>
                <th className="px-3 py-3 font-semibold">IP address</th>
                <th className="px-3 py-3 font-semibold">Source</th>
                <th className="px-5 py-3 font-semibold">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {rows === null && !error ? (
                <tr><td colSpan={8} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr>
              ) : rows && rows.length === 0 ? (
                <tr><td colSpan={8} className="px-5 py-8 text-center text-gunmetal">{search ? 'No entries match this search.' : 'Nothing here yet. Entries appear as soon as someone types a phone number or email into the form.'}</td></tr>
              ) : (
                (rows ?? []).map((r) => {
                  const active = now - new Date(r.last_seen_at).getTime() < 60_000 && r.status === 'unfinished';
                  return (
                    <tr key={r.id} className={fresh.has(r.id) ? 'bg-amber-50' : 'hover:bg-paper'}>
                      <td className="whitespace-nowrap px-5 py-3 text-gunmetal" title={fmtDubai(r.last_seen_at)}>
                        {active ? <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-green-600" aria-label="typing now" /> : null}
                        {timeAgo(r.last_seen_at, now)}
                        <div className="text-xs">started {fmtDubai(r.first_seen_at)}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-medium">{r.phone ?? '–'}</td>
                      <td className="px-3 py-3">{r.email ?? '–'}</td>
                      <td className="px-3 py-3">{r.name ?? '–'}{isOfferPage(r.source_page) ? <Badge className="ml-2 bg-carbon text-white normal-case">Offer page</Badge> : null}</td>
                      <td className="px-3 py-3">
                        <div>{r.service_requested ?? '–'}</div>
                        <div className="text-gunmetal">{r.vehicle ?? ''}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs">
                        {r.ip_address ?? '–'}
                        {r.country ? <span className="ml-2 text-gunmetal">{r.country}</span> : null}
                      </td>
                      <td className="px-3 py-3 text-gunmetal">{r.utm_campaign || r.utm_source || 'Direct'}</td>
                      <td className="px-5 py-3">
                        {r.status === 'submitted' ? (
                          r.lead_id ? (
                            <Link to={`/leads/${r.lead_id}`} className="font-medium text-red hover:underline">Sent: view enquiry</Link>
                          ) : (
                            <Badge className="bg-concrete text-gunmetal normal-case">Sent</Badge>
                          )
                        ) : (
                          <Badge className="bg-amber-100 text-amber-900 normal-case">Not sent</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-concrete px-5 py-3 text-sm text-gunmetal">
          <span>{total === 0 ? '0 entries' : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}`}</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>Previous</Button>
            <span>Page {page} of {pages}</span>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setParam('page', String(page + 1))}>Next</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

export function Unfinished() {
  return <Protected>{(me) => <UnfinishedContent owner={me.role === 'owner'} />}</Protected>;
}
