import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { EnquiryTabs } from '../components/EnquiryTabs';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge, Select } from '../components/ui/select';
import { PAGE_SIZE, STATUSES, STATUS_LABEL, buildSearchOr, buildSourceOr, dubaiRange, fmtDubai, isOfferPage, type LeadStatus } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useLiveRefresh } from '../lib/useLiveRefresh';

export interface LeadRow {
  id: number;
  client_reference: string;
  name: string;
  phone: string;
  vehicle: string | null;
  service_requested: string | null;
  status: LeadStatus;
  verification: 'verified' | 'unverified';
  possible_duplicate: boolean;
  utm_campaign: string | null;
  utm_source: string | null;
  source_page?: string | null;
  created_at: string;
}

const COLUMNS = 'id, client_reference, name, phone, vehicle, service_requested, status, verification, possible_duplicate, utm_campaign, utm_source, source_page, created_at';

function useDebounced(value: string, ms = 350): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function LeadsContent({ owner }: { owner: boolean }) {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const page = Math.max(1, Number(get('page')) || 1);

  const [q, setQ] = useState(get('q'));
  const [service, setService] = useState(get('service'));
  const [source, setSource] = useState(get('source'));
  const dq = useDebounced(q);
  const dservice = useDebounced(service);
  const dsource = useDebounced(source);

  const status = get('status');
  const from = get('from');
  const to = get('to');
  const verification = get('v');
  const dup = get('dup') === '1';

  const [rows, setRows] = useState<LeadRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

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

  // typed filters are written to the address after a short pause
  useEffect(() => { if (dq !== get('q')) setParam('q', dq); }, [dq]);
  useEffect(() => { if (dservice !== get('service')) setParam('service', dservice); }, [dservice]);
  useEffect(() => { if (dsource !== get('source')) setParam('source', dsource); }, [dsource]);

  const qs = params.toString();
  const [reloads, setReloads] = useState(0);
  const shownFor = useRef<string | null>(null);
  // a new enquiry or a status change reloads the list quietly (no "Loading" flash); no timer
  useLiveRefresh(['leads'], () => setReloads((n) => n + 1));
  useEffect(() => {
    let live = true;
    if (shownFor.current !== qs) {
      setRows(null);
      shownFor.current = qs;
    }
    setError(null);
    let query = supabase.from('leads').select(COLUMNS, { count: 'exact' });
    const search = buildSearchOr(get('q'));
    if (search) query = query.or(search);
    const src = buildSourceOr(get('source'));
    if (src) query = query.or(src);
    if (STATUSES.includes(status as LeadStatus)) query = query.eq('status', status);
    if (verification === 'verified' || verification === 'unverified') query = query.eq('verification', verification);
    if (dup) query = query.eq('possible_duplicate', true);
    const svc = get('service').replace(/[,()*%\\"'`;:]/g, ' ').trim().slice(0, 60);
    if (svc) query = query.ilike('service_requested', `%${svc}%`);
    const range = dubaiRange(from, to);
    if (range.gte) query = query.gte('created_at', range.gte);
    if (range.lt) query = query.lt('created_at', range.lt);
    query
      .order('created_at', { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)
      .then(({ data, count, error: loadError }) => {
        if (!live) return;
        if (loadError) return setError('Could not load enquiries. Check your connection and try again.');
        setRows((data ?? []) as LeadRow[]);
        setTotal(count ?? 0);
      });
    return () => {
      live = false;
    };
  }, [qs, reloads]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = Boolean(get('q') || status || from || to || verification || dup || get('service') || get('source'));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Enquiries</h1>
        <p className="mt-1 text-gunmetal">Everything people sent through the website. Times are Dubai time.</p>
      </div>
      <EnquiryTabs owner={owner} exportType="enquiries" from={from || undefined} to={to || undefined} />

      <Card>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="f-q">Search</Label>
            <Input id="f-q" placeholder="Name, phone, email or reference (MX-…)" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-status">Status</Label>
            <Select id="f-status" className="h-12 w-full" value={status} onChange={(e) => setParam('status', e.target.value)}>
              <option value="">All</option>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-v">Verification</Label>
            <Select id="f-v" className="h-12 w-full" value={verification} onChange={(e) => setParam('v', e.target.value)}>
              <option value="">All</option>
              <option value="verified">Verified</option>
              <option value="unverified">Unverified</option>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-from">From</Label>
            <Input id="f-from" type="date" value={from} onChange={(e) => setParam('from', e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-to">To</Label>
            <Input id="f-to" type="date" value={to} onChange={(e) => setParam('to', e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-service">Service</Label>
            <Input id="f-service" placeholder="e.g. brake" value={service} onChange={(e) => setService(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-source">Source or campaign</Label>
            <Input id="f-source" placeholder="e.g. google" value={source} onChange={(e) => setSource(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="h-4 w-4 accent-red" checked={dup} onChange={(e) => setParam('dup', e.target.checked ? '1' : '')} />
            Only possible duplicates (same phone within an hour)
          </label>
          <div className="flex items-end justify-end sm:col-span-2">
            {filtered ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setQ('');
                  setService('');
                  setSource('');
                  setParams({}, { replace: true });
                }}
              >
                Clear filters
              </Button>
            ) : null}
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
                <th className="px-3 py-3 font-semibold">Reference</th>
                <th className="px-3 py-3 font-semibold">Name</th>
                <th className="px-3 py-3 font-semibold">Phone</th>
                <th className="px-3 py-3 font-semibold">Service / vehicle</th>
                <th className="px-3 py-3 font-semibold">Source</th>
                <th className="px-5 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-concrete">
              {rows === null && !error ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gunmetal" role="status">Loading…</td></tr>
              ) : rows && rows.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gunmetal">{filtered ? 'No enquiries match these filters.' : 'No enquiries yet.'}</td></tr>
              ) : (
                (rows ?? []).map((r) => (
                  <tr key={r.id} className="hover:bg-paper">
                    <td className="whitespace-nowrap px-5 py-3 text-gunmetal">{fmtDubai(r.created_at)}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-xs">{r.client_reference}</td>
                    <td className="px-3 py-3">
                      <Link to={`/leads/${r.id}`} className="font-medium text-carbon underline-offset-2 hover:text-red hover:underline">{r.name}</Link>
                      <div className="mt-1 flex gap-1">
                        {isOfferPage(r.source_page) ? <Badge className="bg-carbon text-white normal-case">Offer page</Badge> : null}
                        {r.verification === 'unverified' ? <Badge className="bg-paper text-gunmetal normal-case">Unverified</Badge> : null}
                        {r.possible_duplicate ? <Badge className="bg-amber-100 text-amber-900 normal-case">Possible duplicate</Badge> : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">{r.phone}</td>
                    <td className="px-3 py-3">
                      <div>{r.service_requested ?? '–'}</div>
                      <div className="text-gunmetal">{r.vehicle ?? ''}</div>
                    </td>
                    <td className="px-3 py-3 text-gunmetal">{r.utm_campaign || r.utm_source || 'Direct'}</td>
                    <td className="px-5 py-3"><StatusBadge status={r.status} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-concrete px-5 py-3 text-sm text-gunmetal">
          <span>{total === 0 ? '0 enquiries' : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}`}</span>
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

export function Leads() {
  return <Protected>{(me) => <LeadsContent owner={me.role === 'owner'} />}</Protected>;
}
