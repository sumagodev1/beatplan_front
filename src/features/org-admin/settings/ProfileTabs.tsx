import { useState } from 'react';
import { Building2, Globe2, Palette } from 'lucide-react';
import type { CompanyProfile, Localization, Tenant, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { usePlatform } from '@/store/platform';
import { getBlueprint } from '@/data/blueprints';
import { Badge, Card, CardHeader, Field, Input, KeyValue, MultiSelect, Panel, Segmented, Select, StatusBadge, Textarea } from '@/components/ui';
import { LANGUAGES } from '../EmployeeFormDialog';
import { EMAIL_RE } from '../employeeOps';
import { changedKeys, ReadOnlyNote, SaveBar, same } from './common';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const COMPANY_LABEL: Record<keyof CompanyProfile, string> = {
  legalName: 'Legal name',
  displayName: 'Display name',
  gstin: 'GSTIN',
  pan: 'PAN',
  cin: 'CIN',
  address: 'Registered address',
  city: 'City',
  state: 'State',
  country: 'Country',
  phone: 'Phone',
  email: 'Email',
  website: 'Website',
  fiscalYearStart: 'Fiscal year starts',
  employeeIdPrefix: 'Employee code prefix',
};

function validateCompany(c: CompanyProfile): Partial<Record<keyof CompanyProfile, string>> {
  const e: Partial<Record<keyof CompanyProfile, string>> = {};
  if (!c.legalName.trim()) e.legalName = 'Required';
  if (!c.displayName.trim()) e.displayName = 'Required';
  if (c.email && !EMAIL_RE.test(c.email)) e.email = 'Enter a valid email';
  if (c.website && !/^https?:\/\/\S+\.\S+/.test(c.website)) e.website = 'Start with http:// or https://';
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(c.employeeIdPrefix)) e.employeeIdPrefix = '2–6 capital letters or digits, starting with a letter';
  if (c.pan && !/^[A-Z0-9]{10}$/.test(c.pan)) e.pan = 'PAN has 10 characters';
  return e;
}

export function ProfileTab({ ws, tenant, block }: { ws: Workspace; tenant: Tenant; block: string | null }) {
  const blueprints = usePlatform((s) => s.blueprints);
  const [draft, setDraft] = useState<CompanyProfile>(ws.company);
  const dirty = !same(draft, ws.company);
  const errors = validateCompany(draft);
  const set = <K extends keyof CompanyProfile>(k: K, v: CompanyProfile[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const bp = getBlueprint(tenant.blueprintCode, blueprints);

  const save = () => {
    if (Object.keys(errors).length) return toast.error('Fix the highlighted fields', Object.entries(errors).map(([k, v]) => `${COMPANY_LABEL[k as keyof CompanyProfile]}: ${v}`).join(' · '));
    const keys = changedKeys(ws.company, draft) as (keyof CompanyProfile)[];
    const before = Object.fromEntries(keys.map((k) => [k, ws.company[k]]));
    const after = Object.fromEntries(keys.map((k) => [k, draft[k]]));
    const ok = mutateWs(
      (d) => {
        d.company = { ...draft, employeeIdPrefix: draft.employeeIdPrefix.toUpperCase() };
      },
      {
        audit: { module: 'Settings', action: 'org.profile.updated', target: 'Company profile', before, after },
        config: { area: 'ORGANIZATION', summary: `Company profile: ${keys.map((k) => COMPANY_LABEL[k]).join(', ')}` },
      },
    );
    if (ok) toast.success('Company profile saved');
  };

  const f = (k: keyof CompanyProfile, opts: { required?: boolean; hint?: string; className?: string } = {}) => (
    <Field label={COMPANY_LABEL[k]} required={opts.required} error={errors[k]} hint={opts.hint} className={opts.className}>
      <Input value={draft[k]} onChange={(e) => set(k, k === 'employeeIdPrefix' || k === 'pan' || k === 'gstin' ? e.target.value.toUpperCase() : e.target.value)} disabled={!!block} invalid={!!errors[k]} />
    </Field>
  );

  return (
    <>
      <ReadOnlyNote reason={block} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Panel title="Legal identity" description="Shown on exports, claim vouchers and invoices." bodyClassName="p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {f('legalName', { required: true })}
              {f('displayName', { required: true, hint: 'Used in the app header and notifications' })}
              {f('gstin')}
              {f('pan')}
              {f('cin', { className: 'sm:col-span-2' })}
            </div>
          </Panel>
          <Panel title="Contact & address" bodyClassName="p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={COMPANY_LABEL.address} className="sm:col-span-2">
                <Textarea value={draft.address} onChange={(e) => set('address', e.target.value)} rows={2} disabled={!!block} />
              </Field>
              {f('city')}
              {f('state')}
              {f('country', { hint: 'Tenant country is set by Sumago at onboarding' })}
              {f('phone')}
              {f('email')}
              {f('website')}
            </div>
          </Panel>
          <Panel title="Operational defaults" bodyClassName="p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={COMPANY_LABEL.fiscalYearStart} hint="Drives YTD reports and leave-year resets">
                <Select value={draft.fiscalYearStart} onChange={(v) => set('fiscalYearStart', v)} options={MONTHS} disabled={!!block} />
              </Field>
              {f('employeeIdPrefix', { required: true, hint: 'Applies to new employee codes only — existing codes never change' })}
            </div>
          </Panel>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Tenant identity" icon={Building2} />
            <KeyValue
              cols={1}
              items={[
                { label: 'Tenant code', value: <span className="font-mono">{tenant.code}</span> },
                { label: 'Status', value: <StatusBadge status={tenant.status} /> },
                { label: 'Industry blueprint', value: tenant.blueprintCode ? `${bp.name} · v${bp.version}` : 'Blank configuration' },
                { label: 'Industry', value: tenant.industry },
                { label: 'Org Admin of record', value: `${tenant.orgAdmin.name} · ${tenant.orgAdmin.email}` },
              ]}
            />
            <p className="mt-3 text-xs text-ink-3">The tenant code is immutable once live; it is what field users type on the mobile login screen.</p>
          </Card>
          <Card>
            <CardHeader title="White-label branding" icon={Palette} />
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ background: tenant.branding.primary }}>
                {tenant.branding.logoText}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{tenant.branding.appName}</p>
                <p className="truncate text-xs text-ink-3">{tenant.branding.loginTagline ?? '—'}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge>
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: tenant.branding.primary }} /> {tenant.branding.primary}
              </Badge>
              <Badge>
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: tenant.branding.secondary }} /> {tenant.branding.secondary}
              </Badge>
              {tenant.branding.customDomain && <Badge tone="blue">{tenant.branding.customDomain}</Badge>}
            </div>
            <p className="mt-3 text-xs text-ink-3">Branding is managed by Sumago (Super Admin → White-label). Contact your account manager to change it.</p>
          </Card>
        </div>
      </div>
      <SaveBar dirty={dirty} block={block} onReset={() => setDraft(ws.company)} onSave={save} />
    </>
  );
}

const TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Dhaka', 'Asia/Kathmandu', 'Asia/Colombo', 'Africa/Nairobi', 'Europe/London', 'America/New_York'];
const CURRENCIES = ['INR', 'AED', 'SGD', 'BDT', 'NPR', 'LKR', 'KES', 'USD', 'EUR', 'GBP'];
const DATE_FORMATS: Localization['dateFormat'][] = ['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];

export function fmtWithPattern(iso: string, pattern: Localization['dateFormat']): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  const mon = new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleString('en-US', { month: 'short' });
  switch (pattern) {
    case 'DD MMM YYYY':
      return `${d} ${mon} ${y}`;
    case 'DD/MM/YYYY':
      return `${d}/${m}/${y}`;
    case 'MM/DD/YYYY':
      return `${m}/${d}/${y}`;
    default:
      return `${y}-${m}-${d}`;
  }
}

export function LocalizationTab({ ws, block }: { ws: Workspace; block: string | null }) {
  const [draft, setDraft] = useState<Localization>(ws.localization);
  const dirty = !same(draft, ws.localization);
  const set = <K extends keyof Localization>(k: K, v: Localization[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const langOptions = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }));
  const err = draft.languagesEnabled.includes(draft.language) ? null : 'The default language must be one of the enabled languages';
  let money = '';
  try {
    money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: draft.currency }).format(12450.5);
  } catch {
    money = `${draft.currency} 12,450.50`;
  }
  const now = new Date();
  let clock = '';
  try {
    clock = now.toLocaleTimeString('en-GB', { timeZone: draft.timezone, hour: '2-digit', minute: '2-digit' });
  } catch {
    clock = '—';
  }

  const save = () => {
    if (err) return toast.error('Check languages', err);
    const keys = changedKeys(ws.localization, draft) as (keyof Localization)[];
    const ok = mutateWs(
      (d) => {
        d.localization = draft;
      },
      {
        audit: { module: 'Settings', action: 'org.localization.updated', target: 'Localization', before: Object.fromEntries(keys.map((k) => [k, ws.localization[k]])), after: Object.fromEntries(keys.map((k) => [k, draft[k]])) },
        config: { area: 'ORGANIZATION', summary: `Localization: ${keys.join(', ')}` },
      },
    );
    if (ok) toast.success('Localization saved', 'New defaults apply to reports, exports and the mobile app on next sync.');
  };

  return (
    <>
      <ReadOnlyNote reason={block} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel title="Regional defaults" description="Organization-wide defaults. Users can pick their own app language among the enabled ones." className="xl:col-span-2" bodyClassName="p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Time zone" hint="Used for attendance day boundaries and scheduled reports">
              <Select value={draft.timezone} onChange={(v) => set('timezone', v)} options={TIMEZONES.includes(draft.timezone) ? TIMEZONES : [draft.timezone, ...TIMEZONES]} disabled={!!block} />
            </Field>
            <Field label="Currency" hint="Expense claims and targets">
              <Select value={draft.currency} onChange={(v) => set('currency', v)} options={CURRENCIES.includes(draft.currency) ? CURRENCIES : [draft.currency, ...CURRENCIES]} disabled={!!block} />
            </Field>
            <Field label="Default language" error={err}>
              <Select value={draft.language} onChange={(v) => set('language', v)} options={langOptions} disabled={!!block} />
            </Field>
            <Field label="Enabled languages" hint="Notification templates are maintained in each enabled language">
              {block ? (
                <div className="flex flex-wrap gap-1">
                  {draft.languagesEnabled.map((l) => (
                    <Badge key={l}>{LANGUAGES[l] ?? l}</Badge>
                  ))}
                </div>
              ) : (
                <MultiSelect options={langOptions} value={draft.languagesEnabled} onChange={(v) => set('languagesEnabled', v)} />
              )}
            </Field>
            <Field label="Distance unit">
              <div>
                <Segmented ariaLabel="Distance unit"
                  options={[
                    { key: 'KM', label: 'Kilometres' },
                    { key: 'MI', label: 'Miles' },
                  ]}
                  value={draft.distanceUnit}
                  onChange={(v) => !block && set('distanceUnit', v)}
                />
              </div>
            </Field>
            <Field label="Date format">
              <Select value={draft.dateFormat} onChange={(v) => set('dateFormat', v as Localization['dateFormat'])} options={DATE_FORMATS.map((p) => ({ value: p, label: `${p} — ${fmtWithPattern(ws.demoDate, p)}` }))} disabled={!!block} />
            </Field>
          </div>
        </Panel>
        <Card>
          <CardHeader title="Preview" icon={Globe2} />
          <KeyValue
            cols={1}
            items={[
              { label: 'Today', value: fmtWithPattern(ws.demoDate, draft.dateFormat) },
              { label: `Local time (${draft.timezone})`, value: clock },
              { label: 'Amount', value: money },
              { label: 'Travel distance', value: draft.distanceUnit === 'KM' ? '42.6 km' : '26.5 mi' },
              { label: 'App languages', value: draft.languagesEnabled.map((l) => LANGUAGES[l] ?? l).join(', ') || '—' },
            ]}
          />
        </Card>
      </div>
      <SaveBar dirty={dirty} block={block} onReset={() => setDraft(ws.localization)} onSave={save} />
    </>
  );
}
