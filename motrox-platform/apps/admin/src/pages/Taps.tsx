import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { EnquiryTabs } from '../components/EnquiryTabs';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge, Select } from '../components/ui/select';
import { PAGE_SIZE, TAP_KIND_LABEL, buildTapSearchOr, fmtDubai, tapSource, timeAgo } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useLiveRefresh } from '../lib/useLiveRefresh';

interface TapRow {
  id: number;
  created_at: string;
  kind: 'phone' | 'whatsapp';
  location: string | null;
  page: string | null;
  device: 'mobile' | 'desktop';
  ip_address: string | null;
  country: string | null;
  utm_source: string | null;
  utm_campaign: string | null;
  gclid: string | null;
  gbraid: string | null;
  wbraid: string | null;
}

interface SummaryRow {
  out_period: 'today' | '7d' | '30d';
  out_kind: 'phone' | 'whatsapp';
  out_total: number;
  out_from_ads: number;
}

const COLUMNS = 'id, created_at, kind, location, page, device, ip_address, country, utm_source, utm_campaign, gclid, gbraid, wbraid';
const PERIODS: { key: SummaryRow['out_period']; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
];

function TapsContent({ owner }: { owner: boolean }) {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'phone' || params.get('kind') === 'whatsapp' ? params.get('kind')! : 'all';
  const from = params.get('from') === 'ads' ? 'ads' : 'all';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  const search = params.get('q') ?? '';

  const [rows, setRows] = useState<TapRow[] | null>(null);
  const [summary, setSummary] = useState<SummaryRow[] | null>(null);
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

  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== (params.get('q') ?? '')) setParam('q', q);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    let query = supabase.from('contact_taps').select(COLUMNS, { count: 'exact' });
    if (kind !== 'all') query = query.eq('kind', kind);
    if (from === 'ads') query = query.or('gclid.not.is.null,gbraid.not.is.null,wbraid.not.is.null');
    const or = buildTapSearchOr(search);
    if (or) query = query.or(or);
    const [list, sum] = await Promise.all([
      query.order('created_at', { ascending: false }).range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
      supabase.rpc('tap_summary'),
    ]);
    if (list.error) {
      setError('Could not load taps. Check your connection and try again.');
      return;
    }
    setError(null);
    const data = (list.data ?? []) as TapRow[];
    if (seen.current.size > 0) {
      const changed = new Set<number>();
      data.forEach((r) => {
        if (!seen.current.has(r.id)) changed.add(r.id);
      });
      setFresh(changed);
    }
    data.forEach((r) => seen.current.add(r.id));
    setRows(data);
    setTotal(list.count ?? 0);
    if (!sum.error) setSummary((sum.data ?? []) as SummaryRow[]);
    setUpdatedAt(Date.now());
  }, [kind, from, search, page]);

  useEffect(() => {
    seen.current = new Set();
    setFresh(new Set());
    setRows(null);
    void load();
  }, [load]);

  const link = useLiveRefresh(['contact_taps'], () => void load(), live);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const cell = (period: SummaryRow['out_period'], k: SummaryRow['out_kind']) => summary?.find((s) => s.out_period === period && s.out_kind === k);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Enquiries</h1>
        <p className="mt-1 text-gunmetal">
          Every tap on a phone number or WhatsApp button on the website, with the visitor&apos;s IP address. This is our own count, so it can be checked against Google Ads. The website does not know if the call connected or the WhatsApp message was sent. Times are Dubai time.
        </p>
      </div>
      <EnquiryTabs owner={owner} />

      <div className="grid gap-4 sm:grid-cols-3">
        {PERIODS.map((p) => {
          const phone = cell(p.key, 'phone');
          const wa = cell(p.key, 'whatsapp');
          return (
            <Card key={p.key}>
              <CardContent className="space-y-2 p-5">
                <div className="text-sm font-semibold text-gunmetal">{p.label}</div>
                <div className="flex items-baseline justify-between">
                  <span>Phone taps</span>
                  <span className="text-2xl font-semibold">{summary ? (phone?.out_total ?? 0) : '…'}</span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span>WhatsApp taps</span>
                  <span className="text-2xl font-semibold">{summary ? (wa?.out_total ?? 0) : '…'}</span>
                </div>
                <div className="border-t border-concrete pt-2 text-sm text-gunmetal">
                  {summary
                    ? `${(phone?.out_from_ads ?? 0) + (wa?.out_from_ads ?? 0)} of these came from a Google ad`
                    : 'Loading…'}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-4">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="t-q">Search</Label>
            <Input id="t-q" placeholder="IP address, page or campaign" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="t-kind">Button</Label>
            <Select id="t-kind" className="h-12 w-full" value={kind} onChange={(e) => setParam('kind', e.target.value === 'all' ? '' : e.target.value)}>
              <option value="all">Phone and WhatsApp</option>
              <option value="phone">Phone calls</option>
              <option value="whatsapp">WhatsApp</option>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="t-from">Visitors</Label>
            <Select id="t-from" className="h-12 w-full" value={from} onChange={(e) => setParam('from', e.target.value === 'all' ? '' : e.target.value)}>
              <option value="all">All</option>
              <option value="ads">Only from a Google ad</option>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm text-gunmetal sm:col-span-4">
            <span className="flex items-center gap-2" role="status">
              <span className={live ? 'h-2.5 w-2.5 animate-pulse rounded-full bg-green-600' : 'h-2.5 w-2.5 rounded-full bg-alloy'} aria-hidden />
              {!live ? 'Paused' : link === 'live' ? 'Live: updates the moment someone taps' : link === 'connecting' ? 'Connecting…' : 'Live connection is down. Press Refresh; it reconnects by itself.'}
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
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-concrete text-xs uppercase tracking-wider text-gunmetal">
              <tr>
                <th className="px-5 py-3 font-semibold">When</th>
                <th className="px-3 py-3 font-semibold">Button</th>
                <th className="px-3 py-3 font-semibold">Page</th>
                <th className="px-3 py-3 font-semibold">Where on the page</th>
                <th className="px-3 py-3 font-semibold">Device</th>
                <th className="px-3 py-3 font-semibold">IP address</th>
                <th className="px-5 py-3 font-semibold">From</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {rows === null && !error ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr>
              ) : rows && rows.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gunmetal">{search || kind !== 'all' || from !== 'all' ? 'No taps match these filters.' : 'No taps yet. They appear here as soon as someone taps a phone number or WhatsApp button on the website.'}</td></tr>
              ) : (
                (rows ?? []).map((r) => {
                  const source = tapSource(r);
                  return (
                    <tr key={r.id} className={fresh.has(r.id) ? 'bg-amber-50' : 'hover:bg-paper'}>
                      <td className="whitespace-nowrap px-5 py-3 text-gunmetal" title={fmtDubai(r.created_at)}>
                        {timeAgo(r.created_at, now)}
                        <div className="text-xs">{fmtDubai(r.created_at)}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-medium">{TAP_KIND_LABEL[r.kind] ?? r.kind}</td>
                      <td className="px-3 py-3">{r.page ?? '–'}</td>
                      <td className="px-3 py-3 text-gunmetal">{r.location ?? '–'}</td>
                      <td className="px-3 py-3 text-gunmetal">{r.device === 'mobile' ? 'Phone' : 'Computer'}</td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs">
                        {r.ip_address ?? '–'}
                        {r.country ? <span className="ml-2 text-gunmetal">{r.country}</span> : null}
                      </td>
                      <td className="px-5 py-3">
                        {source === 'Google ad' ? <Badge className="bg-green-100 text-green-900 normal-case">Google ad</Badge> : <span className="text-gunmetal">{source}</span>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-concrete px-5 py-3 text-sm text-gunmetal">
          <span>{total === 0 ? '0 taps' : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}`}</span>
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

export function Taps() {
  return <Protected>{(me) => <TapsContent owner={me.role === 'owner'} />}</Protected>;
}
