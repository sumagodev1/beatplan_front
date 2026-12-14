import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Mail, MessageSquareText, Sparkles } from 'lucide-react';
import type { BillingCycle, Blueprint, Branding, HierarchyQuota, PlanTier, Tenant, TenantLimits, TreeKey } from '@/types';
import { cn, initials, slugify } from '@/lib/utils';
import { DEFAULT_BRAND, DEFAULT_BRAND_SECONDARY } from '@/lib/theme';
import { addDays, addMonths, nowISO, todayISO } from '@/lib/time';
import { fmtMoney, fmtNumber } from '@/lib/format';
import { DynIcon } from '@/lib/icons';
import { TERM_LABELS, buildTerminology } from '@/lib/terminology';
import { BLANK_BLUEPRINT } from '@/data/blueprints';
import { MODULE_LABEL } from '@/data/plans';
import { defaultQuotas } from '@/data/seed/platform';
import { mutatePlatform, platformActor, usePlatform } from '@/store/platform';
import { ensureWorkspace } from '@/store/workspaces';
import { toast } from '@/store/toast';
import {
  Badge, Button, Callout, Card, CardHeader, Checkbox, ColorInput, Field, Input, KeyValue, MultiSelect, NumberInput, PageHeader, Segmented, Select,
  SimulatedBadge, Stepper, StepperBar, Switch, Tag,
} from '@/components/ui';
import { BrandPreview, ContrastCheck, brandIssues } from '@/features/sa/BrandPreview';
import { QuotaEditor, TREE_TITLE, normalizeQuotas } from '@/features/sa/QuotaEditor';
import { ADD_ONS } from '@/features/sa/shared';

const STEPS = [
  { key: 'company', label: 'Company details', description: 'Name, tenant code, locale' },
  { key: 'blueprint', label: 'Industry blueprint', description: 'Pre-configured bundle or blank' },
  { key: 'plan', label: 'Subscription', description: 'Plan, billing cycle, trial' },
  { key: 'branding', label: 'White-label branding', description: 'App name, colours, domain' },
  { key: 'limits', label: 'Hierarchy & limits', description: 'Levels, per-level quotas' },
  { key: 'admin', label: 'First Org Admin', description: 'Invite the administrator' },
  { key: 'review', label: 'Review & create', description: 'Confirm and provision' },
];

const COUNTRIES: { country: string; timezone: string; currency: string }[] = [
  { country: 'India', timezone: 'Asia/Kolkata', currency: 'INR' },
  { country: 'United Arab Emirates', timezone: 'Asia/Dubai', currency: 'AED' },
  { country: 'Saudi Arabia', timezone: 'Asia/Riyadh', currency: 'SAR' },
  { country: 'Singapore', timezone: 'Asia/Singapore', currency: 'SGD' },
  { country: 'Bangladesh', timezone: 'Asia/Dhaka', currency: 'BDT' },
  { country: 'Sri Lanka', timezone: 'Asia/Colombo', currency: 'LKR' },
  { country: 'Kenya', timezone: 'Africa/Nairobi', currency: 'KES' },
  { country: 'United Kingdom', timezone: 'Europe/London', currency: 'GBP' },
  { country: 'United States', timezone: 'America/New_York', currency: 'USD' },
];
const TIMEZONES = [...new Set(COUNTRIES.map((c) => c.timezone))];
const CURRENCIES = [...new Set(COUNTRIES.map((c) => c.currency))];

function suggestCode(name: string, taken: Set<string>): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  let base = words.length === 1 ? words[0].slice(0, 8) : (words[0].slice(0, 5) + words.slice(1).map((w) => w[0]).join('')).slice(0, 8);
  if (base.length < 4) base = (base + 'ORG').slice(0, 6);
  let code = base;
  let i = 2;
  while (taken.has(code)) code = `${base.slice(0, 8)}${i++}`;
  return code;
}

export default function TenantWizardPage() {
  const { tenants, plans, blueprints, settings } = usePlatform();
  const navigate = useNavigate();
  const takenCodes = useMemo(() => new Set(tenants.map((t) => t.code)), [tenants]);
  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);

  // company
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [country, setCountry] = useState('India');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [currency, setCurrency] = useState('INR');
  // blueprint
  const [bpCode, setBpCode] = useState<string>('');
  // plan
  const [planId, setPlanId] = useState<PlanTier>(settings.defaults.defaultPlan);
  const [cycle, setCycle] = useState<BillingCycle>('MONTHLY');
  const [trial, setTrial] = useState(true);
  const [trialDays, setTrialDays] = useState<number | null>(settings.defaults.trialDays);
  const [licences, setLicences] = useState<number | null>(25);
  const [addOns, setAddOns] = useState<string[]>([]);
  // branding
  const [branding, setBranding] = useState<Branding>({ appName: '', logoText: '', primary: DEFAULT_BRAND, secondary: DEFAULT_BRAND_SECONDARY, customDomain: '', emailFromName: '', smsSenderId: '', loginTagline: 'Plan. Visit. Grow.' });
  const [brandTouched, setBrandTouched] = useState(false);
  // limits
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const blueprint: Blueprint | null = bpCode === 'BLANK' ? BLANK_BLUEPRINT : (blueprints.find((b) => b.code === bpCode) ?? null);
  const bpLevels = blueprint ? Math.max(blueprint.levels.ORG_REPORTING.length, blueprint.levels.TERRITORY.length) : 4;
  const [maxLevels, setMaxLevels] = useState<number>(Math.max(plan.defaults.maxHierarchyLevels, 4));
  const [quotas, setQuotas] = useState<HierarchyQuota[]>(() => defaultQuotas(Math.max(plan.defaults.maxHierarchyLevels, 4), planId === 'STARTER' || planId === 'GROWTH'));
  const [limits, setLimits] = useState<TenantLimits>(() => {
    const { maxHierarchyLevels: _m, ...l } = plan.defaults;
    void _m;
    return l;
  });
  // admin
  const [admin, setAdmin] = useState({ name: '', email: '', mobile: '' });
  const [inviteEmail, setInviteEmail] = useState(true);
  const [inviteSms, setInviteSms] = useState(true);

  const pickPlan = (id: PlanTier) => {
    setPlanId(id);
    const p = plans.find((x) => x.id === id)!;
    const { maxHierarchyLevels, ...l } = p.defaults;
    setLimits(l);
    const lv = Math.max(maxHierarchyLevels, bpLevels);
    setMaxLevels(lv);
    setQuotas(defaultQuotas(lv, id === 'STARTER' || id === 'GROWTH'));
    if (!p.modules.includes('CUSTOM_DOMAIN')) setBranding((b) => ({ ...b, customDomain: '' }));
  };

  const onName = (v: string) => {
    setName(v);
    if (!legalName || legalName === name) setLegalName(v);
    if (!codeTouched) setCode(suggestCode(v, takenCodes));
    if (!brandTouched) {
      const first = v.trim().split(/\s+/)[0] ?? '';
      const letters = v.toUpperCase().replace(/[^A-Z]/g, '');
      setBranding((b) => ({ ...b, appName: first ? `${first} Field` : '', logoText: initials(v || '?').slice(0, 2), emailFromName: v, smsSenderId: (letters + 'XXXXXX').slice(0, 6) }));
    }
  };
  const setBrand = (patch: Partial<Branding>) => {
    setBrandTouched(true);
    setBranding((b) => ({ ...b, ...patch }));
  };

  const errors = useMemo(() => {
    const e: Record<number, string[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
    if (name.trim().length < 3) e[0].push('Organization name must have at least 3 characters.');
    if (!legalName.trim()) e[0].push('Legal name is required.');
    if (!/^[A-Z][A-Z0-9]{3,9}$/.test(code)) e[0].push('Tenant code: 4–10 characters, uppercase letters and digits, starting with a letter.');
    else if (takenCodes.has(code)) e[0].push(`Tenant code ${code} is already used (codes are globally unique, including archived tenants).`);
    if (!blueprint) e[1].push('Choose an industry blueprint or start with a blank configuration.');
    if (!plan) e[2].push('Choose a plan.');
    if (trial && (!trialDays || trialDays < 1 || trialDays > 60)) e[2].push('Trial length must be 1–60 days.');
    if (!licences || licences < 1) e[2].push('Enter the committed number of licences.');
    e[3].push(...brandIssues({ ...branding, customDomain: branding.customDomain || undefined, smsSenderId: branding.smsSenderId || undefined }));
    if (maxLevels < bpLevels) e[4].push(`The ${blueprint?.name ?? 'selected'} blueprint creates ${bpLevels} levels per tree — the maximum must be at least ${bpLevels}.`);
    if (maxLevels > 15) e[4].push('Maximum hierarchy levels is 15.');
    if (limits.maxUsers !== null && licences && limits.maxUsers < licences) e[4].push('Max users cannot be lower than the committed licences.');
    if (admin.name.trim().length < 3) e[5].push('Org Admin name is required.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(admin.email)) e[5].push('Enter a valid email address.');
    if (!/^[6-9]\d{9}$/.test(admin.mobile)) e[5].push('Enter a valid 10-digit mobile number.');
    return e;
  }, [name, legalName, code, takenCodes, blueprint, plan, trial, trialDays, licences, branding, maxLevels, bpLevels, limits, admin]);

  const next = () => {
    if (errors[step].length) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    if (step === 1 && blueprint && maxLevels < bpLevels) {
      setMaxLevels(bpLevels);
      setQuotas((q) => normalizeQuotas(q, bpLevels));
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const create = () => {
    const allErrors = Object.values(errors).flat();
    if (allErrors.length) {
      setShowErrors(true);
      toast.error('Some steps need attention', allErrors[0]);
      return;
    }
    const today = todayISO();
    const actor = platformActor();
    let id = `ten_${slugify(code)}`;
    if (tenants.some((t) => t.id === id)) id = `${id}_${Date.now().toString(36)}`;
    const status = trial ? 'TRIAL' : 'ACTIVE';
    const trialEnd = trial ? addDays(today, trialDays ?? 14) : undefined;
    const amount = (cycle === 'ANNUAL' ? plan.priceAnnual : plan.priceMonthly) * (licences ?? 1);
    const tenant: Tenant = {
      id,
      code,
      name: name.trim(),
      legalName: legalName.trim(),
      blueprintCode: bpCode === 'BLANK' ? null : bpCode,
      industry: blueprint?.industry ?? 'Custom',
      country,
      timezone,
      currency,
      status,
      planId,
      billingCycle: cycle,
      trialEndsAt: trialEnd,
      subscriptionStart: today,
      subscriptionEnd: trialEnd ?? addMonths(today, cycle === 'ANNUAL' ? 12 : 1),
      addOns,
      enabledModules: [...plan.modules],
      maxHierarchyLevels: maxLevels,
      quotas: normalizeQuotas(quotas, maxLevels),
      limits,
      usage: { activeUsers: 1, storageGb: 0, apiCalls: 0, webhookCalls: 0 },
      configVersion: 1,
      branding: { ...branding, customDomain: branding.customDomain || undefined, smsSenderId: branding.smsSenderId || undefined },
      orgAdmin: { name: admin.name.trim(), email: admin.email.trim(), mobile: admin.mobile, invitedAt: nowISO(), accepted: false },
      createdAt: nowISO(),
      updatedAt: nowISO(),
      statusHistory: [{ status, at: nowISO(), by: actor.name, reason: trial ? `Onboarded with a ${trialDays}-day trial` : 'Onboarded as paid subscription' }],
      payments: trial ? [] : [{ id: `pay_${id}_1`, invoiceNo: `INV-${today.slice(0, 4)}-${String(Math.floor(Math.random() * 9000) + 1000)}`, period: today.slice(0, 7), amount, currency: 'INR', dueOn: addDays(today, 15), status: 'DUE' }],
      workspaceProfile: 'EMPTY',
    };
    const ok = mutatePlatform(
      (d) => {
        if (d.tenants.some((t) => t.code === code)) throw new Error(`Tenant code ${code} already exists.`);
        d.tenants.unshift(tenant);
      },
      { module: 'Tenant onboarding', action: 'tenant.created', target: tenant.name, tenantId: id, after: { code, blueprint: tenant.blueprintCode ?? 'BLANK', plan: planId, cycle, status, maxHierarchyLevels: maxLevels, orgAdmin: admin.email } },
    );
    if (!ok) return;
    ensureWorkspace(id);
    toast.success(`${tenant.name} provisioned`, `Blueprint ${blueprint?.name} v${blueprint?.version} applied. Invitation sent to ${admin.email}${inviteSms ? ' and by SMS' : ''} (simulated).`);
    navigate(`/sa/tenants/${id}`);
  };

  const stepErrors = showErrors ? errors[step] : [];

  return (
    <>
      <PageHeader
        title="Onboard a new tenant"
        description="Provision an isolated organization workspace from an industry blueprint, within the limits you set here."
        breadcrumbs={[{ label: 'Organizations', to: '/sa/tenants' }, { label: 'Onboard tenant' }]}
      />
      <div className="mb-4 lg:hidden">
        <StepperBar steps={STEPS.map((s) => s.label)} current={step} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[250px_1fr]">
        <Card className="hidden self-start lg:block" padded={false}>
          <div className="p-2">
            <Stepper steps={STEPS} current={step} onStepClick={(i) => setStep(i)} />
          </div>
        </Card>
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader title={STEPS[step].label} description={STEPS[step].description} actions={<span className="text-xs text-ink-3">Step {step + 1} of {STEPS.length}</span>} />

            {step === 0 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Organization name" required>
                  <Input value={name} onChange={(e) => onName(e.target.value)} placeholder="e.g. Sahyadri Beverages" autoFocus />
                </Field>
                <Field label="Legal name" required>
                  <Input value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Registered company name" />
                </Field>
                <Field label="Tenant code" required hint="Users type this code to sign in. Globally unique and immutable once the tenant is live.">
                  <Input
                    value={code}
                    onChange={(e) => {
                      setCodeTouched(true);
                      setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10));
                    }}
                    className="font-mono uppercase"
                    invalid={Boolean(code) && (takenCodes.has(code) || !/^[A-Z][A-Z0-9]{3,9}$/.test(code))}
                    placeholder="SAHYADRI"
                  />
                  {code && /^[A-Z][A-Z0-9]{3,9}$/.test(code) && (
                    <p className={cn('mt-1 text-xs', takenCodes.has(code) ? 'text-red-600' : 'text-emerald-700')}>{takenCodes.has(code) ? 'Already taken' : 'Available'}</p>
                  )}
                </Field>
                <Field label="Country" required>
                  <Select
                    value={country}
                    onChange={(v) => {
                      setCountry(v);
                      const c = COUNTRIES.find((x) => x.country === v);
                      if (c) {
                        setTimezone(c.timezone);
                        setCurrency(c.currency);
                      }
                    }}
                    options={COUNTRIES.map((c) => c.country)}
                  />
                </Field>
                <Field label="Timezone" required hint="Used for attendance cut-offs, beat-plan lock time and reports.">
                  <Select value={timezone} onChange={setTimezone} options={TIMEZONES} />
                </Field>
                <Field label="Currency" required>
                  <Select value={currency} onChange={setCurrency} options={CURRENCIES} />
                </Field>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {[...blueprints.filter((b) => b.status === 'PUBLISHED'), BLANK_BLUEPRINT].map((b) => {
                    const sel = (bpCode || '') === b.code;
                    return (
                      <button
                        key={b.code}
                        type="button"
                        onClick={() => setBpCode(b.code)}
                        className={cn('flex flex-col rounded-xl border p-3 text-left transition-colors', sel ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-line hover:border-brand-300')}
                      >
                        <div className="flex items-center gap-2.5">
                          <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg', sel ? 'bg-brand-600 text-white' : 'bg-slate-100 text-ink-2')}>
                            <DynIcon name={b.icon} size={16} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-semibold">{b.name}</div>
                            <div className="text-[11px] text-ink-3">{b.code === 'BLANK' ? 'Core modules only' : `v${b.version} · ${b.fit}`}</div>
                          </div>
                          {sel && <CheckCircle2 size={17} className="text-brand-700" />}
                        </div>
                        <p className="mt-2 line-clamp-2 text-xs text-ink-3">{b.description}</p>
                        <div className="mt-2 text-[11px] text-ink-3">
                          {b.entities.length} entities · {b.forms.length} forms · {b.workflows.length} workflows · {b.roleTemplates.length} roles
                        </div>
                      </button>
                    );
                  })}
                </div>
                {blueprint && <BlueprintPreview bp={blueprint} />}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {plans
                    .filter((p) => p.isActive)
                    .map((p) => {
                      const sel = p.id === planId;
                      return (
                        <button key={p.id} type="button" onClick={() => pickPlan(p.id)} className={cn('rounded-xl border p-3 text-left transition-colors', sel ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-line hover:border-brand-300')}>
                          <div className="flex items-center justify-between">
                            <span className="text-[13px] font-semibold">{p.name}</span>
                            {sel && <Check size={15} className="text-brand-700" />}
                          </div>
                          <div className="text-[11px] text-ink-3">{p.segment}</div>
                          <div className="mt-2 text-lg font-semibold tabular">
                            {fmtMoney(cycle === 'ANNUAL' ? Math.round(p.priceAnnual / 12) : p.priceMonthly)}
                            <span className="text-xs font-normal text-ink-3"> /user/mo</span>
                          </div>
                          <div className="mt-1 text-[11px] text-ink-3">{p.modules.length} modules · up to {p.defaults.maxUsers ?? '∞'} users</div>
                        </button>
                      );
                    })}
                </div>
                <p className="text-xs text-ink-3">Prices are illustrative placeholders, billed per active user.</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Billing cycle">
                    <Segmented
                      value={cycle}
                      onChange={setCycle}
                      options={[
                        { key: 'MONTHLY', label: 'Monthly' },
                        { key: 'ANNUAL', label: 'Annual (≈2 months free)' },
                      ]}
                    />
                  </Field>
                  <Field label="Committed licences" hint="Used for the first invoice estimate.">
                    <NumberInput value={licences} onChange={setLicences} min={1} unit="users" />
                  </Field>
                  <div className="space-y-2">
                    <Switch checked={trial} onChange={setTrial} label="Start as a free trial" description="Tenant status TRIAL; converts to Active on first payment." />
                    {trial && <NumberInput value={trialDays} onChange={setTrialDays} min={1} max={60} unit="days" className="max-w-[180px]" />}
                  </div>
                  <Field label="Add-ons">
                    <MultiSelect value={addOns} onChange={setAddOns} options={ADD_ONS.map((a) => ({ value: a, label: a }))} placeholder="None" />
                  </Field>
                </div>
                <div>
                  <div className="mb-1.5 text-[13px] font-medium text-ink-2">Modules enabled by {plan.name}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {plan.modules.map((m) => (
                      <Tag key={m}>{MODULE_LABEL[m]}</Tag>
                    ))}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-ink-2">
                  {trial ? 'No invoice during the trial. After conversion: ' : 'First invoice: '}
                  <span className="font-semibold text-ink tabular">{fmtMoney((cycle === 'ANNUAL' ? plan.priceAnnual : plan.priceMonthly) * (licences ?? 0))}</span> per {cycle === 'ANNUAL' ? 'year' : 'month'} for {fmtNumber(licences ?? 0)} licences.
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="App name" required>
                    <Input value={branding.appName} onChange={(e) => setBrand({ appName: e.target.value })} />
                  </Field>
                  <Field label="Logo text" required hint="1–3 characters (logo upload is simulated by initials).">
                    <Input value={branding.logoText} maxLength={3} onChange={(e) => setBrand({ logoText: e.target.value.toUpperCase() })} />
                  </Field>
                  <Field label="Primary colour" required>
                    <ColorInput value={branding.primary} onChange={(v) => setBrand({ primary: v })} />
                  </Field>
                  <Field label="Secondary colour" required>
                    <ColorInput value={branding.secondary} onChange={(v) => setBrand({ secondary: v })} />
                  </Field>
                  <Field label="Login tagline" className="sm:col-span-2">
                    <Input value={branding.loginTagline ?? ''} onChange={(e) => setBrand({ loginTagline: e.target.value })} />
                  </Field>
                  <Field label="Email from-name">
                    <Input value={branding.emailFromName ?? ''} onChange={(e) => setBrand({ emailFromName: e.target.value })} />
                  </Field>
                  <Field label="SMS sender ID" hint="6-letter DLT header">
                    <Input value={branding.smsSenderId ?? ''} maxLength={6} onChange={(e) => setBrand({ smsSenderId: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} className="font-mono" />
                  </Field>
                  <Field label="Custom domain" className="sm:col-span-2" hint={plan.modules.includes('CUSTOM_DOMAIN') ? 'DNS verification happens after creation (Branding page).' : `Requires a plan with “${MODULE_LABEL.CUSTOM_DOMAIN}” (Enterprise).`}>
                    <Input value={branding.customDomain ?? ''} disabled={!plan.modules.includes('CUSTOM_DOMAIN')} onChange={(e) => setBrand({ customDomain: e.target.value.toLowerCase() })} placeholder="field.company.com" />
                  </Field>
                  <div className="sm:col-span-2">
                    <div className="mb-1.5 text-[13px] font-medium text-ink-2">Accessibility check</div>
                    <ContrastCheck primary={branding.primary} secondary={branding.secondary} />
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="mb-1.5 text-[13px] font-medium text-ink-2">Live preview</div>
                  <BrandPreview branding={branding} tenantName={name} orgCode={code} />
                  <p className="mt-2 text-xs text-ink-3">One white-label mobile build serves every tenant; branding is applied at runtime after the user enters the organization code.</p>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Field label="Max hierarchy levels" hint={`Blueprint uses ${bpLevels} levels; tenant admins can add levels up to this limit.`}>
                    <NumberInput
                      value={maxLevels}
                      min={bpLevels}
                      max={15}
                      onChange={(v) => {
                        const n = Math.max(1, Math.min(15, v ?? bpLevels));
                        setMaxLevels(n);
                        setQuotas((q) => normalizeQuotas(q, n));
                      }}
                    />
                  </Field>
                  <Field label="Max users (licences)" hint="Empty = unlimited">
                    <NumberInput value={limits.maxUsers} onChange={(v) => setLimits((l) => ({ ...l, maxUsers: v }))} min={1} />
                  </Field>
                  <Field label="Storage">
                    <NumberInput value={limits.storageGb} onChange={(v) => setLimits((l) => ({ ...l, storageGb: v ?? 0 }))} min={1} unit="GB" />
                  </Field>
                  <Field label="API calls / month">
                    <NumberInput value={limits.apiCallsPerMonth} onChange={(v) => setLimits((l) => ({ ...l, apiCallsPerMonth: v ?? 0 }))} min={0} />
                  </Field>
                  <Field label="Max dynamic entities" hint="Empty = unlimited">
                    <NumberInput value={limits.maxEntities} onChange={(v) => setLimits((l) => ({ ...l, maxEntities: v }))} min={0} />
                  </Field>
                  <Field label="Max dynamic workflows" hint="Empty = unlimited">
                    <NumberInput value={limits.maxWorkflows} onChange={(v) => setLimits((l) => ({ ...l, maxWorkflows: v }))} min={0} />
                  </Field>
                </div>
                {(['ORG_REPORTING', 'TERRITORY'] as TreeKey[]).map((tree) => (
                  <div key={tree} className="rounded-lg border border-line">
                    <div className="border-b border-line px-3 py-2 text-[13px] font-semibold">{TREE_TITLE[tree]}</div>
                    <QuotaEditor tree={tree} quotas={quotas} maxLevels={maxLevels} onChange={setQuotas} levelNames={blueprint?.levels[tree]} />
                  </div>
                ))}
              </div>
            )}

            {step === 5 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Full name" required>
                  <Input value={admin.name} onChange={(e) => setAdmin((a) => ({ ...a, name: e.target.value }))} />
                </Field>
                <Field label="Work email" required>
                  <Input type="email" value={admin.email} onChange={(e) => setAdmin((a) => ({ ...a, email: e.target.value.trim() }))} />
                </Field>
                <Field label="Mobile number" required hint="Used for OTP sign-in.">
                  <Input inputMode="numeric" value={admin.mobile} onChange={(e) => setAdmin((a) => ({ ...a, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) }))} />
                </Field>
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
                    Invitation <SimulatedBadge />
                  </div>
                  <Checkbox checked={inviteEmail} onChange={setInviteEmail} label={<span className="inline-flex items-center gap-1.5"><Mail size={13} /> Email activation link</span>} />
                  <Checkbox checked={inviteSms} onChange={setInviteSms} label={<span className="inline-flex items-center gap-1.5"><MessageSquareText size={13} /> SMS with organization code</span>} />
                </div>
                <Callout tone="info" className="sm:col-span-2">
                  The first Org Admin receives the system “Org Admin” role (cannot be deleted) and configures hierarchy, roles, forms and workflows within the limits set in this wizard.
                </Callout>
              </div>
            )}

            {step === 6 && (
              <div className="space-y-4">
                {Object.entries(errors).some(([, v]) => v.length) && (
                  <Callout tone="warning" title="Some steps need attention">
                    {Object.entries(errors)
                      .filter(([, v]) => v.length)
                      .map(([k, v]) => `${STEPS[Number(k)].label}: ${v[0]}`)
                      .join(' · ')}
                  </Callout>
                )}
                <div className="flex items-center gap-3 rounded-lg border border-line p-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ background: branding.primary }}>
                    {branding.logoText}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{name || '—'}</div>
                    <div className="text-xs text-ink-3">
                      <span className="font-mono">{code}</span> · {blueprint?.name ?? '—'} · {plan.name} ({cycle.toLowerCase()}){trial ? ` · ${trialDays}-day trial` : ''}
                    </div>
                  </div>
                  <Badge tone={trial ? 'sky' : 'green'} className="ml-auto">
                    {trial ? 'Trial' : 'Active'}
                  </Badge>
                </div>
                <KeyValue
                  cols={3}
                  items={[
                    { label: 'Legal name', value: legalName },
                    { label: 'Country · timezone', value: `${country} · ${timezone}` },
                    { label: 'Currency', value: currency },
                    { label: 'Blueprint', value: blueprint ? `${blueprint.name} v${blueprint.version}` : '—' },
                    { label: 'Terminology', value: blueprint ? `${buildTerminology(blueprint.terminology).customer} / ${buildTerminology(blueprint.terminology).beatPlan}` : '—' },
                    { label: 'Modules', value: `${plan.modules.length} (${plan.name})` },
                    { label: 'Max hierarchy levels', value: maxLevels },
                    { label: 'Licences', value: `${licences} committed · max ${limits.maxUsers ?? 'unlimited'}` },
                    { label: 'Storage · API', value: `${limits.storageGb} GB · ${fmtNumber(limits.apiCallsPerMonth)} calls/mo` },
                    { label: 'App name', value: branding.appName },
                    { label: 'Custom domain', value: branding.customDomain || '—' },
                    { label: 'Add-ons', value: addOns.length ? addOns.join(', ') : 'None' },
                    { label: 'First Org Admin', value: `${admin.name} · ${admin.email} · ${admin.mobile}`, full: true },
                  ]}
                />
                <Callout tone="neutral">
                  Creating the tenant provisions an isolated workspace with the blueprint's entities, forms, workflows, role templates, KPIs and hierarchy levels, and records the action in the platform audit log. Provisioning and invitations are simulated in this demo.
                </Callout>
              </div>
            )}

            {stepErrors.length > 0 && (
              <Callout tone="danger" className="mt-4" title="Please fix the following">
                <ul className="list-disc pl-4">
                  {stepErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </Callout>
            )}
          </Card>

          <div className="flex items-center justify-between gap-2">
            <Button icon={ArrowLeft} disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
              Back
            </Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" iconRight={ArrowRight} onClick={next}>
                Continue
              </Button>
            ) : (
              <Button variant="primary" icon={Sparkles} onClick={create}>
                Create tenant
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function BlueprintPreview({ bp }: { bp: Blueprint }) {
  const term = buildTerminology(bp.terminology);
  const changedTerms = (Object.keys(TERM_LABELS) as (keyof typeof TERM_LABELS)[]).filter((k) => bp.terminology[k]);
  return (
    <div className="rounded-xl border border-line bg-slate-50/60 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold">What {bp.name} brings</span>
        {bp.code !== 'BLANK' && <Badge tone="blue">v{bp.version}</Badge>}
      </div>
      <div className="grid grid-cols-1 gap-4 text-[13px] md:grid-cols-2 xl:grid-cols-3">
        <PreviewList title="Terminology" items={changedTerms.length ? changedTerms.map((k) => `${TERM_LABELS[k].split(' (')[0]} → ${term[k]}`) : ['Default terminology']} />
        <PreviewList title="Hierarchy levels" items={[`Reporting: ${bp.levels.ORG_REPORTING.join(' › ')}`, `Territory: ${bp.levels.TERRITORY.join(' › ')}`]} />
        <PreviewList title={`Entities (${bp.entities.length})`} items={bp.entities.map((e) => `${e.displayName} · ${e.fields.length} fields${e.isSystem ? ' (core)' : ''}`)} />
        <PreviewList title={`Forms (${bp.forms.length})`} items={bp.forms.map((f) => `${f.name} · ${f.fields.length} fields`)} />
        <PreviewList title={`Workflows (${bp.workflows.length})`} items={bp.workflows.length ? bp.workflows.map((w) => `${w.name} · ${w.states.length} states`) : ['Core workflows only']} />
        <PreviewList title={`Role templates (${bp.roleTemplates.length})`} items={bp.roleTemplates.map((r) => `${r.name} · ${r.dataScope.replace(/_/g, ' ').toLowerCase()}`)} />
        <PreviewList title={`KPIs (${bp.kpis.length})`} items={bp.kpis.length ? bp.kpis.map((k) => k.name) : ['Core KPIs only']} />
        <PreviewList title="Customer types" items={bp.customerTypes} />
        <PreviewList title="Features" items={bp.features} />
      </div>
    </div>
  );
}

function PreviewList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-medium text-ink-3">{title}</div>
      <ul className="space-y-0.5">
        {items.slice(0, 6).map((i) => (
          <li key={i} className="truncate text-ink-2" title={i}>
            {i}
          </li>
        ))}
        {items.length > 6 && <li className="text-xs text-ink-3">+{items.length - 6} more</li>}
      </ul>
    </div>
  );
}
