import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Mail, MessageCircle, Phone } from 'lucide-react';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { STATUSES, STATUS_LABEL, fmtDubai, whatsappNumber, type LeadStatus } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useStaffNames } from '../lib/staffNames';

interface Lead {
  id: number;
  client_reference: string;
  name: string;
  phone: string;
  email: string | null;
  vehicle: string | null;
  service_requested: string | null;
  message: string | null;
  contact_pref: 'whatsapp' | 'call' | 'email';
  source_page: string | null;
  form_variant: string | null;
  landing_page: string | null;
  referrer: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  gclid: string | null;
  gbraid: string | null;
  wbraid: string | null;
  fbclid: string | null;
  verification: 'verified' | 'unverified';
  possible_duplicate: boolean;
  status: LeadStatus;
  internal_note: string | null;
  status_changed_at: string | null;
  status_changed_by: string | null;
  created_at: string;
  updated_at: string;
}

const PREF_LABEL = { whatsapp: 'WhatsApp', call: 'Phone call', email: 'Email' } as const;
const MAX_NOTE = 4000;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-[170px_1fr] sm:gap-4">
      <dt className="text-sm text-gunmetal">{label}</dt>
      <dd className="min-w-0 break-words text-sm">{children || <span className="text-alloy">–</span>}</dd>
    </div>
  );
}

function LeadContent({ id }: { id: string }) {
  const names = useStaffNames();
  const [lead, setLead] = useState<Lead | null | undefined>(undefined);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [visitor, setVisitor] = useState<{ ip_address: string | null; country: string | null; first_seen_at: string; update_count: number } | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.from('leads').select('id, client_reference, name, phone, email, vehicle, service_requested, message, contact_pref, source_page, form_variant, landing_page, referrer, utm_source, utm_medium, utm_campaign, utm_term, utm_content, gclid, gbraid, wbraid, fbclid, verification, possible_duplicate, status, internal_note, status_changed_at, status_changed_by, created_at, updated_at').eq('id', id).maybeSingle();
    if (loadError) {
      setError('Could not load this enquiry. Check your connection and try again.');
      return;
    }
    setLead((data as Lead | null) ?? null);
    const cap = await supabase.from('lead_captures').select('ip_address, country, first_seen_at, update_count').eq('lead_id', id).maybeSingle();
    setVisitor(cap.data ?? null);
    setNote((data as Lead | null)?.internal_note ?? '');
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStatus(status: LeadStatus) {
    if (!lead || status === lead.status) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error: updateError } = await supabase.from('leads').update({ status }).eq('id', lead.id).select('id');
    if (updateError || !data || data.length === 0) setError('Could not change the status. Reload the page and try again.');
    else setNotice(`Marked as ${STATUS_LABEL[status].toLowerCase()}.`);
    await load();
    setBusy(false);
  }

  async function saveNote() {
    if (!lead) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error: updateError } = await supabase
      .from('leads')
      .update({ internal_note: note.trim() === '' ? null : note })
      .eq('id', lead.id)
      .select('id');
    if (updateError || !data || data.length === 0) setError('Could not save the note. Reload the page and try again.');
    else setNotice('Note saved.');
    await load();
    setBusy(false);
  }

  if (lead === undefined && !error) return <p className="text-gunmetal" role="status">Loading…</p>;
  if (lead === null) {
    return (
      <div className="space-y-4">
        <Link to="/leads" className="inline-flex items-center gap-2 text-sm text-gunmetal hover:text-carbon"><ArrowLeft className="h-4 w-4" aria-hidden /> All enquiries</Link>
        <p>This enquiry could not be found.</p>
      </div>
    );
  }
  if (!lead) return <FormError message={error} />;

  const wa = whatsappNumber(lead.phone);
  const changedBy = lead.status_changed_by ? names[lead.status_changed_by] ?? 'Someone who no longer has access' : null;
  const noteDirty = note !== (lead.internal_note ?? '');

  return (
    <div className="space-y-6">
      <Link to="/leads" className="inline-flex items-center gap-2 text-sm text-gunmetal hover:text-carbon">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All enquiries
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl">{lead.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gunmetal">
            <span className="font-mono">{lead.client_reference}</span> · received {fmtDubai(lead.created_at)}
            {lead.verification === 'unverified' ? <Badge className="bg-paper normal-case">Unverified</Badge> : <Badge className="bg-green-100 text-green-900 normal-case">Verified</Badge>}
            {lead.possible_duplicate ? <Badge className="bg-amber-100 text-amber-900 normal-case">Possible duplicate</Badge> : null}
          </p>
        </div>
        <StatusBadge status={lead.status} />
      </div>

      <FormError message={error} />
      {notice ? <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-sm font-medium text-green-900">{notice}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Contact</CardTitle></CardHeader>
            <CardContent>
              <div className="mb-3 flex flex-wrap gap-2">
                <Button asChild size="sm"><a href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`}><Phone className="h-4 w-4" aria-hidden /> Call</a></Button>
                {wa ? <Button asChild size="sm" variant="outline"><a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp</a></Button> : null}
                {lead.email ? <Button asChild size="sm" variant="outline"><a href={`mailto:${encodeURIComponent(lead.email)}`}><Mail className="h-4 w-4" aria-hidden /> Email</a></Button> : null}
              </div>
              <dl className="divide-y divide-concrete">
                <Row label="Phone">{lead.phone}</Row>
                <Row label="Email">{lead.email}</Row>
                <Row label="Prefers">{PREF_LABEL[lead.contact_pref]}</Row>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Enquiry</CardTitle></CardHeader>
            <CardContent>
              <dl className="divide-y divide-concrete">
                <Row label="Service">{lead.service_requested}</Row>
                <Row label="Vehicle">{lead.vehicle}</Row>
                <Row label="Message"><span className="whitespace-pre-wrap">{lead.message}</span></Row>
                <Row label="Sent from page">{lead.source_page}</Row>
                <Row label="Form">{lead.form_variant}</Row>
              </dl>
            </CardContent>
          </Card>

          {visitor ? (
            <Card>
              <CardHeader>
                <CardTitle>Visitor</CardTitle>
                <CardDescription>Recorded while the form was being filled in.</CardDescription>
              </CardHeader>
              <CardContent>
                <dl className="divide-y divide-concrete">
                  <Row label="IP address">{visitor.ip_address}</Row>
                  <Row label="Country">{visitor.country}</Row>
                  <Row label="Started typing">{fmtDubai(visitor.first_seen_at)}</Row>
                  <Row label="Saves while typing">{String(visitor.update_count)}</Row>
                </dl>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Where they came from</CardTitle>
              <CardDescription>First visit before the enquiry. Shown as text only.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="divide-y divide-concrete">
                <Row label="Landing page">{lead.landing_page}</Row>
                <Row label="Referrer">{lead.referrer}</Row>
                <Row label="Source / medium">{[lead.utm_source, lead.utm_medium].filter(Boolean).join(' / ')}</Row>
                <Row label="Campaign">{lead.utm_campaign}</Row>
                <Row label="Term">{lead.utm_term}</Row>
                <Row label="Content">{lead.utm_content}</Row>
                <Row label="Google click ID">{lead.gclid || lead.gbraid || lead.wbraid}</Row>
                <Row label="Facebook click ID">{lead.fbclid}</Row>
              </dl>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Handling</CardTitle>
              <CardDescription>
                {lead.status_changed_at && changedBy
                  ? `Status last changed by ${changedBy} on ${fmtDubai(lead.status_changed_at)}.`
                  : 'Nobody has changed the status yet.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
                {STATUSES.map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={lead.status === s ? 'default' : 'outline'}
                    aria-pressed={lead.status === s}
                    disabled={busy}
                    onClick={() => changeStatus(s)}
                  >
                    {STATUS_LABEL[s]}
                  </Button>
                ))}
              </div>
              <div className="space-y-2">
                <label htmlFor="note" className="text-sm font-medium">Private note</label>
                <Textarea id="note" value={note} maxLength={MAX_NOTE} onChange={(e) => setNote(e.target.value)} placeholder="Only staff can see this." />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-gunmetal">{note.length}/{MAX_NOTE}</span>
                  <Button size="sm" onClick={saveNote} disabled={busy || !noteDirty}>Save note</Button>
                </div>
              </div>
              <p className="text-xs text-gunmetal">Last updated {fmtDubai(lead.updated_at)}. Name, phone and message cannot be edited; they are what the customer sent.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function LeadDetail() {
  const { id = '' } = useParams();
  const valid = /^\d{1,12}$/.test(id);
  return <Protected>{() => (valid ? <LeadContent id={id} /> : <p>This enquiry could not be found.</p>)}</Protected>;
}
