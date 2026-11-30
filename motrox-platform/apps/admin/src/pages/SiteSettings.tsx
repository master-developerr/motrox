import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Protected } from '../components/Protected';
import { FormError } from '../components/AuthShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  checkSiteSettings, DAY_NAME, DAYS, defaultHours, formatHours, normaliseSettings,
  type Day, type DayHours, type FieldErrors, type Hours, type SiteSettings,
} from '../lib/content';
import { fmtDubai } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useStaffNames } from '../lib/staffNames';

const COLUMNS = 'phone_display, whatsapp_display, email, address_line, hours, company_legal_name, trade_licence, updated_at, updated_by';

interface Row extends SiteSettings {
  updated_at: string;
  updated_by: string | null;
}

const toSettings = (r: Row): SiteSettings => ({
  phone_display: r.phone_display,
  whatsapp_display: r.whatsapp_display,
  email: r.email,
  address_line: r.address_line,
  hours: r.hours,
  company_legal_name: r.company_legal_name,
  trade_licence: r.trade_licence,
});

function Field({ id, label, help, error, children }: { id: string; label: string; help?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p className="text-sm font-medium text-red-deep" role="alert">{error}</p> : help ? <p className="text-sm text-gunmetal">{help}</p> : null}
    </div>
  );
}

function SiteSettingsContent() {
  const names = useStaffNames();
  const [saved, setSaved] = useState<Row | null>(null);
  const [form, setForm] = useState<SiteSettings | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.from('site_settings').select(COLUMNS).eq('id', 1).single();
    if (loadError || !data) return setError('Could not load the site details. Reload the page.');
    const row = data as Row;
    setSaved(row);
    setForm(toSettings(row));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!form || !saved) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl">Site details</h1>
        {error ? <FormError message={error} /> : <p className="text-gunmetal" role="status">Loading…</p>}
      </div>
    );
  }

  const set = <K extends keyof SiteSettings>(key: K, value: SiteSettings[K]) => {
    setForm({ ...form, [key]: value });
    setNotice(null);
  };
  const dirty = JSON.stringify(normaliseSettings(form)) !== JSON.stringify(normaliseSettings(toSettings(saved)));
  const hours = form.hours;
  const setDay = (day: Day, value: DayHours) => hours && set('hours', { ...hours, [day]: value } as Hours);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const value = normaliseSettings(form);
    const found = checkSiteSettings(value);
    setErrors(found);
    setNotice(null);
    if (Object.keys(found).length > 0) return setError('Some details need fixing. They are marked below.');
    setError(null);
    setBusy(true);
    const { error: saveError } = await supabase.from('site_settings').update(value).eq('id', 1);
    if (saveError) setError('Could not save. Check the details and try again.');
    else setNotice('Saved as a draft. Visitors see these changes only after an owner publishes them on the Content screen.');
    await load();
    setBusy(false);
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/content" className="text-sm font-medium text-red hover:underline">← Content</Link>
        <h1 className="mt-1 text-3xl">Site details</h1>
        <p className="mt-1 max-w-3xl text-gunmetal">
          Your phone number, WhatsApp number, email, address and opening hours appear on every page of the website. Change them here once. Changes are saved as a draft and reach the website only when an owner presses Publish.
        </p>
        <p className="mt-1 text-sm text-gunmetal">
          Last changed {fmtDubai(saved.updated_at)}{saved.updated_by && names[saved.updated_by] ? ` by ${names[saved.updated_by]}` : ''}.
        </p>
      </div>

      <FormError message={error} />
      {notice ? <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-900" role="status">{notice}</p> : null}

      <form onSubmit={save} className="space-y-6" noValidate>
        <Card>
          <CardHeader>
            <CardTitle>How customers reach you</CardTitle>
            <CardDescription>Used in call and WhatsApp buttons, contact details, search results and the enquiry form.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field id="phone" label="Phone number" help="Include the country code, with spaces: +971 4 491 8009" error={errors.phone_display}>
              <Input id="phone" inputMode="tel" autoComplete="off" value={form.phone_display} onChange={(e) => set('phone_display', e.target.value)} />
            </Field>
            <Field id="wa" label="WhatsApp number" help="The number the “Chat on WhatsApp” buttons and the enquiry form open." error={errors.whatsapp_display}>
              <Input id="wa" inputMode="tel" autoComplete="off" value={form.whatsapp_display} onChange={(e) => set('whatsapp_display', e.target.value)} />
            </Field>
            <Field id="email" label="Email address" error={errors.email}>
              <Input id="email" type="email" autoComplete="off" value={form.email} onChange={(e) => set('email', e.target.value)} />
            </Field>
            <Field id="address" label="Workshop address" help="One line, without the city. The map link is unchanged." error={errors.address_line}>
              <Input id="address" autoComplete="off" value={form.address_line} onChange={(e) => set('address_line', e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Opening hours</CardTitle>
            <CardDescription>
              Shown on the Contact page and the offer page, and sent to Google. Until you switch this on, those pages show a placeholder.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                className="h-5 w-5 accent-red"
                checked={hours !== null}
                onChange={(e) => set('hours', e.target.checked ? defaultHours() : null)}
              />
              Show opening hours on the website
            </label>
            {hours ? (
              <>
                <div className="divide-y divide-concrete rounded-xl border border-concrete">
                  {DAYS.map((day) => {
                    const v = hours[day];
                    const closed = 'closed' in v;
                    return (
                      <div key={day} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <span className="w-28 text-sm font-medium">{DAY_NAME[day]}</span>
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-red"
                            checked={closed}
                            onChange={(e) => setDay(day, e.target.checked ? { closed: true } : { open: '09:00', close: '19:00' })}
                          />
                          Closed
                        </label>
                        {!closed ? (
                          <div className="flex items-center gap-2">
                            <Input type="time" aria-label={`${DAY_NAME[day]} opens`} className="h-10 w-32" value={v.open} onChange={(e) => setDay(day, { open: e.target.value, close: v.close })} />
                            <span className="text-sm text-gunmetal">to</span>
                            <Input type="time" aria-label={`${DAY_NAME[day]} closes`} className="h-10 w-32" value={v.close} onChange={(e) => setDay(day, { open: v.open, close: e.target.value })} />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                {errors.hours ? <p className="text-sm font-medium text-red-deep" role="alert">{errors.hours}</p> : null}
                <p className="text-sm text-gunmetal">
                  The website will show: <strong className="text-carbon">{formatHours(hours)}</strong>
                </p>
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Company details</CardTitle>
            <CardDescription>Shown in the privacy policy and the website terms, where a placeholder is waiting for them. Leave empty until you have them.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field id="company" label="Registered company name" error={errors.company_legal_name}>
              <Input id="company" autoComplete="off" value={form.company_legal_name ?? ''} onChange={(e) => set('company_legal_name', e.target.value)} />
            </Field>
            <Field id="licence" label="Trade licence number" error={errors.trade_licence}>
              <Input id="licence" autoComplete="off" value={form.trade_licence ?? ''} onChange={(e) => set('trade_licence', e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save draft'}</Button>
          {dirty ? (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setForm(toSettings(saved)); setErrors({}); setError(null); }}>
              Discard changes
            </Button>
          ) : (
            <span className="text-sm text-gunmetal">Nothing to save.</span>
          )}
        </div>
      </form>
    </div>
  );
}

export function SiteSettings() {
  return <Protected>{() => <SiteSettingsContent />}</Protected>;
}
