import { useMemo, useState, type ReactNode } from 'react';
import { BellRing, Clock4, Database, Globe2, KeyRound, Plug, RotateCcw, Save, Settings2, Users } from 'lucide-react';
import type { PlanTier, SystemSettings } from '@/types';
import { produce } from 'immer';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, Field, Input, NumberInput, PageHeader, Select, Switch, Textarea } from '@/components/ui';
import { ChipListEditor } from '@/features/sa/ListEditors';

const PROVIDER_LABEL: Record<keyof SystemSettings['providers'], string> = {
  maps: 'Maps & geocoding',
  sms: 'SMS / OTP gateway',
  email: 'Email delivery',
  whatsapp: 'WhatsApp Business',
  push: 'Push notifications',
  storage: 'File & photo storage',
  backgroundLocationSdk: 'Background location SDK (mobile)',
};
const TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Dhaka', 'Asia/Kathmandu', 'Asia/Colombo', 'Africa/Nairobi', 'Europe/London', 'UTC'];
const CURRENCIES = ['INR', 'AED', 'SGD', 'BDT', 'NPR', 'LKR', 'KES', 'GBP', 'USD'];
const LOCALES = ['en-IN', 'hi-IN', 'mr-IN', 'en-GB', 'en-US', 'ar-AE'];

const isOpen = (s: string) => /open decision|to be (selected|licensed|finalised)|assumption/i.test(s);

/** Flatten for change detection: { 'security.otpLength': '6', ... } */
function flat(o: unknown, p = '', out: Record<string, string> = {}) {
  if (o && typeof o === 'object' && !Array.isArray(o)) Object.entries(o as Record<string, unknown>).forEach(([k, v]) => flat(v, p ? `${p}.${k}` : k, out));
  else out[p] = Array.isArray(o) ? o.join(', ') : String(o);
  return out;
}

function validate(s: SystemSettings): Record<string, string> {
  const e: Record<string, string> = {};
  const range = (k: string, v: number, min: number, max: number) => {
    if (!Number.isFinite(v) || v < min || v > max) e[k] = `Between ${min} and ${max}`;
  };
  range('security.accessTokenTtlMin', s.security.accessTokenTtlMin, 5, 120);
  range('security.refreshTokenTtlDays', s.security.refreshTokenTtlDays, 1, 180);
  range('security.otpLength', s.security.otpLength, 4, 8);
  range('security.otpExpirySec', s.security.otpExpirySec, 60, 900);
  range('security.maxLoginAttempts', s.security.maxLoginAttempts, 3, 20);
  range('security.passwordMinLength', s.security.passwordMinLength, 8, 64);
  range('retention.rawGpsDays', s.retention.rawGpsDays, 7, 730);
  range('retention.routeSummaryMonths', s.retention.routeSummaryMonths, 1, 120);
  range('retention.auditLogYears', s.retention.auditLogYears, 1, 15);
  range('retention.deletedTenantPurgeDays', s.retention.deletedTenantPurgeDays, 30, 3650);
  range('defaults.trialDays', s.defaults.trialDays, 0, 90);
  range('alerts.usageThresholdPct', s.alerts.usageThresholdPct, 50, 100);
  if (s.alerts.expiryReminderDays.some((d) => !Number.isInteger(d) || d < 1 || d > 120)) e['alerts.expiryReminderDays'] = 'Whole days between 1 and 120';
  (Object.keys(s.providers) as (keyof SystemSettings['providers'])[]).forEach((k) => {
    if (!s.providers[k].trim()) e[`providers.${k}`] = 'Required — describe the provider or the open decision';
  });
  if (!s.billableActiveUser.trim()) e.billableActiveUser = 'Required';
  return e;
}

export default function SettingsPage() {
  const settings = usePlatform((s) => s.settings);
  const plans = usePlatform((s) => s.plans);
  const [d, setD] = useState<SystemSettings>(() => structuredClone(settings));
  const [base, setBase] = useState(settings);
  if (base !== settings) {
    // another tab/session saved — re-sync the draft
    setBase(settings);
    setD(structuredClone(settings));
  }
  const patch = (fn: (x: SystemSettings) => void) => setD((p) => produce(p, fn));
  const errors = validate(d);
  const changes = useMemo(() => {
    const a = flat(settings);
    const b = flat(d);
    return Object.keys(b).filter((k) => a[k] !== b[k]);
  }, [settings, d]);
  const dirty = changes.length > 0;
  const nErr = Object.keys(errors).length;

  const save = () => {
    const a = flat(settings);
    const b = flat(d);
    const before = Object.fromEntries(changes.map((k) => [k, a[k]]));
    const after = Object.fromEntries(changes.map((k) => [k, b[k]]));
    mutatePlatform((x) => void (x.settings = structuredClone(d)), { module: 'System settings', action: 'settings.updated', target: [...new Set(changes.map((k) => k.split('.')[0]))].join(', '), before, after }) &&
      toast.success(`${changes.length} setting${changes.length === 1 ? '' : 's'} saved`);
  };

  const num = (section: 'security' | 'retention' | 'defaults' | 'alerts', key: string, label: string, unit?: string, hint?: ReactNode) => {
    const path = `${section}.${key}`;
    const value = (d[section] as unknown as Record<string, number>)[key];
    return (
      <Field label={label} hint={hint} error={errors[path]}>
        <NumberInput value={value} unit={unit} onChange={(v) => patch((x) => void ((x[section] as unknown as Record<string, number>)[key] = v ?? 0))} />
      </Field>
    );
  };

  return (
    <>
      <PageHeader
        title="System settings"
        icon={Settings2}
        description="Platform-wide security, retention, onboarding defaults, provider choices and alert thresholds."
        badge={dirty ? <Badge tone="violet">{changes.length} unsaved</Badge> : undefined}
        actions={
          <>
            <Button variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={() => setD(structuredClone(settings))}>
              Discard
            </Button>
            <Button variant="primary" icon={Save} disabled={!dirty || nErr > 0} onClick={save}>
              Save changes
            </Button>
          </>
        }
      />
      {nErr > 0 && (
        <Callout tone="warning" className="mb-4">
          {nErr} value{nErr === 1 ? '' : 's'} out of range — fix the highlighted fields to save.
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader icon={KeyRound} title="Security & authentication" description="Applies to web portals and the mobile app (JWT access + rotating refresh tokens)." />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {num('security', 'accessTokenTtlMin', 'Access token lifetime', 'min')}
            {num('security', 'refreshTokenTtlDays', 'Refresh token lifetime', 'days')}
            {num('security', 'otpLength', 'OTP length', 'digits')}
            {num('security', 'otpExpirySec', 'OTP expiry', 'sec')}
            {num('security', 'maxLoginAttempts', 'Lock after failed attempts', 'tries')}
            {num('security', 'passwordMinLength', 'Minimum password length', 'chars')}
          </div>
          <div className="mt-4 space-y-3 border-t border-line pt-3">
            <Switch checked={d.security.refreshRotation} onChange={(v) => patch((x) => void (x.security.refreshRotation = v))} label="Rotate refresh tokens on every use" description="Re-use of an old refresh token revokes the whole session family." />
            <Switch checked={d.security.platformMfaRequired} onChange={(v) => patch((x) => void (x.security.platformMfaRequired = v))} label="Require MFA for platform team" description="Enforced for every Super Admin portal user." />
          </div>
        </Card>
        <Card>
          <CardHeader icon={Database} title="Data retention" description="Automated purge windows; tenants may request shorter periods." />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {num('retention', 'rawGpsDays', 'Raw GPS points', 'days', 'Summaries kept separately')}
            {num('retention', 'routeSummaryMonths', 'Route summaries', 'months')}
            {num('retention', 'auditLogYears', 'Audit logs', 'years', 'Immutable trail')}
            {num('retention', 'deletedTenantPurgeDays', 'Archived tenant purge', 'days', 'After archival')}
          </div>
        </Card>
        <Card>
          <CardHeader icon={Globe2} title="Onboarding defaults" description="Pre-filled in the tenant onboarding wizard." />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Timezone">
              <Select value={d.defaults.timezone} onChange={(v) => patch((x) => void (x.defaults.timezone = v))} options={TIMEZONES} />
            </Field>
            <Field label="Currency">
              <Select value={d.defaults.currency} onChange={(v) => patch((x) => void (x.defaults.currency = v))} options={CURRENCIES} />
            </Field>
            <Field label="Locale">
              <Select value={d.defaults.locale} onChange={(v) => patch((x) => void (x.defaults.locale = v))} options={LOCALES} />
            </Field>
            {num('defaults', 'trialDays', 'Trial length', 'days')}
            <Field label="Default plan" className="sm:col-span-2">
              <Select value={d.defaults.defaultPlan} onChange={(v) => patch((x) => void (x.defaults.defaultPlan = v as PlanTier))} options={plans.filter((p) => p.isActive || p.id === d.defaults.defaultPlan).map((p) => ({ value: p.id, label: `${p.name}${p.isActive ? '' : ' (inactive)'}` }))} />
            </Field>
          </div>
        </Card>
        <Card>
          <CardHeader icon={BellRing} title="Platform alerts" description="Drives the dashboard “Needs attention” list and renewal reminders." />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {num('alerts', 'usageThresholdPct', 'Usage alert threshold', '%', 'Of licences / storage / API calls')}
          </div>
          <Field label="Renewal & trial reminders (days before expiry)" className="mt-3" error={errors['alerts.expiryReminderDays']}>
            <ChipListEditor
              items={d.alerts.expiryReminderDays.map(String)}
              placeholder="e.g. 3"
              min={1}
              onChange={(v) =>
                patch((x) => {
                  const nums = v.map((s) => Number(s)).filter((n) => Number.isFinite(n));
                  x.alerts.expiryReminderDays = [...new Set(nums)].sort((a, b) => b - a);
                })
              }
            />
          </Field>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader icon={Plug} title="Providers & adapters" description="Pluggable integrations. Items marked “Open decision” are unresolved in the PRD and are shown as such — nothing is connected in this demo." />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(Object.keys(PROVIDER_LABEL) as (keyof SystemSettings['providers'])[]).map((k) => (
              <Field key={k} label={<span className="inline-flex items-center gap-2">{PROVIDER_LABEL[k]} {isOpen(d.providers[k]) && <Badge tone="amber">Open decision</Badge>}</span>} error={errors[`providers.${k}`]}>
                <Input value={d.providers[k]} onChange={(e) => patch((x) => void (x.providers[k] = e.target.value))} />
              </Field>
            ))}
          </div>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader
            icon={Users}
            title="Billable active user definition"
            description="Used for licence counting and invoices."
            actions={isOpen(d.billableActiveUser) ? <Badge tone="amber">Assumption — to be finalised</Badge> : <Badge tone="green">Final</Badge>}
          />
          <Field error={errors.billableActiveUser}>
            <Textarea value={d.billableActiveUser} rows={2} onChange={(e) => patch((x) => void (x.billableActiveUser = e.target.value))} />
          </Field>
        </Card>
      </div>
      <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-3">
        <Clock4 size={12} /> Every save is recorded in the global audit log with before/after values.
      </p>
    </>
  );
}
