/**
 * Super Admin → onboard an organization (J.2 SA-4, PHASE3_CONTRACT §2 POST /platform/tenants).
 * Steps: company → subscription & quotas → modules → branding → first Org Admin → review. Each step is validated
 * before moving on (the server validates again). One Idempotency-Key per attempt: retrying the same payload (e.g.
 * after a network error) reuses it, so the organization is never created twice; changing the payload makes a new one.
 * On success the Super Admin lands on the new organization's detail page.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';
import { ArrowLeft, ArrowRight, Building2, Check, Pencil } from 'lucide-react';
import { newIdempotencyKey } from '@/api/http';
import { isAlreadySaved } from '@/api/errors';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { DEFAULT_BRAND } from '@/lib/theme';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, Checkbox, ColorInput, Dialog, Field, Input, KeyValue, NumberInput, PageHeader, Select, Stepper, StepperBar, Switch } from '@/components/ui';
import { BrandPreview } from '@/features/sa/BrandPreview';
import { platformApi } from '@/features/platform/api';
import { codeLabel, featureName, rememberFeatureLabels } from '@/features/platform/errors';
import {
  BILLING_CYCLES,
  TREE_KEYS,
  onboardTenantRequestSchema,
  wizardAdminSchema,
  wizardBrandingSchema,
  wizardCompanySchema,
  wizardSubscriptionSchema,
  zodFieldErrors,
  type BillingCycle,
  type LevelQuotaInput,
  type OnboardTenantRequest,
  type PlanRow,
} from '@/features/platform/schemas';
import { ActionError, ErrorState, LoadingState, TEXT_TONE, initials, money, timeZoneOptions } from '@/features/platform/ui';

const STEPS = ['company', 'subscription', 'modules', 'branding', 'admin', 'review'] as const;
type Step = (typeof STEPS)[number];

interface Form {
  company: { code: string; name: string; legalName: string; industry: string; contactName: string; contactEmail: string; contactPhone: string; address: string; country: string; timezone: string };
  subscription: {
    planKey: string;
    billingCycle: BillingCycle;
    startDate: string;
    trial: boolean;
    trialDays: number | null;
    maxUsers: number | null;
    unlimitedUsers: boolean;
    maxHierarchyLevels: number | null;
    storageGb: number | null;
  };
  levelQuotas: LevelQuotaInput[];
  modules: string[] | null;
  templateKey: string;
  branding: { enabled: boolean; primaryColor: string; secondaryColor: string; logoUrl: string; appName: string };
  admin: { name: string; email: string; mobile: string; employeeCode: string };
}

const initialForm: Form = {
  company: { code: '', name: '', legalName: '', industry: '', contactName: '', contactEmail: '', contactPhone: '', address: '', country: 'IN', timezone: 'Asia/Kolkata' },
  subscription: { planKey: '', billingCycle: 'ANNUAL', startDate: '', trial: true, trialDays: null, maxUsers: null, unlimitedUsers: false, maxHierarchyLevels: 5, storageGb: null },
  levelQuotas: [],
  modules: null,
  templateKey: 'STANDARD',
  branding: { enabled: false, primaryColor: DEFAULT_BRAND, secondaryColor: '', logoUrl: '', appName: '' },
  admin: { name: '', email: '', mobile: '', employeeCode: '' },
};

const opt = (s: string) => (s.trim() ? s.trim() : undefined);

/** True when the wizard holds anything the Super Admin entered (leaving would lose it). */
export function wizardDirty(f: Form): boolean {
  return JSON.stringify(f) !== JSON.stringify(initialForm);
}

/** Builds the request body from the form (pure; unit-tested through the schema). */
export function buildOnboardRequest(f: Form, plan: PlanRow | undefined): OnboardTenantRequest {
  const planModules = plan ? plan.entitlements.filter((e) => e.kind === 'MODULE' && e.enabled).map((e) => e.featureKey) : [];
  const modulesChanged = f.modules !== null && (f.modules.length !== planModules.length || f.modules.some((m) => !planModules.includes(m)));
  return {
    company: {
      ...f.company,
      code: f.company.code.trim().toUpperCase(),
      legalName: opt(f.company.legalName),
      industry: opt(f.company.industry),
      contactPhone: opt(f.company.contactPhone),
      address: opt(f.company.address),
    },
    subscription: {
      planKey: f.subscription.planKey,
      billingCycle: f.subscription.billingCycle,
      startDate: opt(f.subscription.startDate),
      trial: f.subscription.trial,
      trialDays: f.subscription.trial && f.subscription.trialDays ? f.subscription.trialDays : undefined,
      quotas: {
        maxUsers: f.subscription.unlimitedUsers ? null : (f.subscription.maxUsers ?? undefined),
        maxHierarchyLevels: f.subscription.maxHierarchyLevels ?? undefined,
        storageGb: f.subscription.storageGb ?? undefined,
      },
      levelQuotas: f.levelQuotas,
    },
    modules: modulesChanged ? f.modules! : undefined,
    templateKey: f.templateKey,
    branding: f.branding.enabled
      ? { primaryColor: f.branding.primaryColor, secondaryColor: opt(f.branding.secondaryColor) ?? null, logoUrl: opt(f.branding.logoUrl) ?? null, appName: opt(f.branding.appName) ?? null }
      : undefined,
    admin: { name: f.admin.name.trim(), email: f.admin.email.trim(), mobile: f.admin.mobile.trim(), employeeCode: opt(f.admin.employeeCode) },
  };
}

function stepErrors(step: Step, f: Form, plan: PlanRow | undefined): Record<string, string> {
  const req = buildOnboardRequest(f, plan);
  const pick = (r: { success: boolean; error?: Parameters<typeof zodFieldErrors>[0] }) => (r.success ? {} : zodFieldErrors(r.error!));
  switch (step) {
    case 'company':
      return pick(wizardCompanySchema.safeParse(req.company));
    case 'subscription': {
      const e = pick(wizardSubscriptionSchema.safeParse(req.subscription));
      const max = f.subscription.maxHierarchyLevels ?? 50;
      f.levelQuotas.forEach((q, i) => {
        if (q.levelOrder > max) e[`levelQuotas.${i}`] = 'v.levelTooDeep';
      });
      return e;
    }
    case 'modules':
      return f.modules !== null && f.modules.length === 0 ? { modules: 'v.modules' } : {};
    case 'branding':
      return req.branding ? pick(wizardBrandingSchema.safeParse(req.branding)) : {};
    case 'admin':
      return pick(wizardAdminSchema.safeParse(req.admin));
    case 'review':
      return pick(onboardTenantRequestSchema.safeParse(req));
  }
}

export default function TenantWizardPage() {
  const navigate = useNavigate();
  const plans = useAsync(() => platformApi.plans(), []);
  const features = useAsync(() => platformApi.features(), []);
  const templates = useAsync(() => platformApi.templates(), []);
  const [form, setForm] = useState<Form>(initialForm);
  const [step, setStep] = useState(0);
  // Highest step reached: the stepper opens any visited step (going forward again re-validates on "Next").
  const [reached, setReached] = useState(0);
  const [touched, setTouched] = useState<Record<number, boolean>>({});
  const [created, setCreated] = useState(false);
  // Set before leaving after a success: the guard reads it at once (a state update may not be rendered yet).
  const leaving = useRef(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const dirty = wizardDirty(form) && !created;
  // Unsaved-changes guard: in-app navigation asks first; closing / reloading the tab uses the browser prompt.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !leaving.current && dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (features.data) rememberFeatureLabels(features.data);
  }, [features.data]);
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const activePlans = (plans.data ?? []).filter((p) => p.isActive).sort((a, b) => a.tierOrder - b.tierOrder);
  const plan = activePlans.find((p) => p.key === form.subscription.planKey);
  const moduleCatalogue = (features.data ?? []).filter((f) => f.kind === 'MODULE' && f.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const planModules = useMemo(() => (plan ? plan.entitlements.filter((e) => e.kind === 'MODULE' && e.enabled).map((e) => e.featureKey) : []), [plan]);
  const modules = form.modules ?? planModules;
  const current = STEPS[step];
  const errs = stepErrors(current, form, plan);
  const showErr = (k: string) => (touched[step] && errs[k] ? t(errs[k] as Parameters<typeof t>[0]) : null);

  const patch = <K extends keyof Form>(k: K, v: Partial<Form[K]>) => setForm((f) => ({ ...f, [k]: Array.isArray(f[k]) ? v : { ...(f[k] as object), ...v } }));
  const focusFirstInvalid = () => requestAnimationFrame(() => cardRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  const next = () => {
    setTouched((x) => ({ ...x, [step]: true }));
    if (Object.keys(errs).length === 0) {
      const n = Math.min(step + 1, STEPS.length - 1);
      setStep(n);
      setReached((r) => Math.max(r, n));
    } else focusFirstInvalid();
  };
  const back = () => setStep((s) => Math.max(0, s - 1));
  const goTo = (i: number) => {
    if (i <= reached) setStep(i);
  };
  const stepIndex = (k: Step) => STEPS.indexOf(k);
  const templateName = templates.data?.find((x) => x.key === form.templateKey)?.name ?? form.templateKey;

  const submit = async () => {
    const req = buildOnboardRequest(form, plan);
    const payload = JSON.stringify(req);
    if (!attempt.current || attempt.current.payload !== payload) attempt.current = { payload, key: newIdempotencyKey() };
    setBusy(true);
    setError(null);
    try {
      const r = await platformApi.onboard(req, attempt.current.key);
      leaving.current = true;
      setCreated(true);
      if (r.invitation.status === 'SENT') toast.success(t('sa.wiz.created', { name: r.tenant.name }), t('sa.wiz.inviteSent', { email: r.admin.email }));
      else toast.error(t('sa.wiz.createdInviteFailed', { name: r.tenant.name }), t('sa.wiz.inviteFailedBody'));
      navigate(`/sa/tenants/${r.tenant.id}`);
    } catch (e) {
      if (isAlreadySaved(e)) {
        // The first attempt created the organization: do what a success does, to the list — its id did not come back
        // (review of 9e7203e).
        leaving.current = true;
        setCreated(true);
        navigate('/sa/tenants');
        return;
      }
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const loadError = plans.error ?? features.error ?? templates.error;
  const stepItems = STEPS.map((s) => ({ key: s, label: t(`sa.wiz.step.${s}`), description: t(`sa.wiz.step.${s}.hint`) }));

  return (
    <>
      <PageHeader title={t('sa.wiz.title')} icon={Building2} description={t('sa.wiz.description')} breadcrumbs={[{ label: t('sa.tenants.title'), to: '/sa/tenants' }, { label: t('sa.wiz.title') }]} />
      <Dialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title={t('p.unsaved.title')}
        description={t('p.unsaved.body')}
        size="sm"
        tone="danger"
        footer={
          <>
            <Button variant="ghost" onClick={() => blocker.reset?.()}>
              {t('p.unsaved.stay')}
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()} data-testid="leave-wizard">
              {t('p.unsaved.leave')}
            </Button>
          </>
        }
      />
      {loadError ? (
        <ErrorState
          error={loadError}
          onRetry={() => {
            plans.reload();
            features.reload();
            templates.reload();
          }}
        />
      ) : !plans.data || !features.data ? (
        <LoadingState />
      ) : (
        <>
          <div className="mb-4 lg:hidden">
            <StepperBar steps={stepItems.map((s) => s.label)} current={step} reachable={reached} onStepClick={goTo} label={t('sa.wiz.steps')} />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr]">
            <Card className="hidden self-start lg:block">
              <Stepper steps={stepItems} current={step} reachable={reached} onStepClick={goTo} />
            </Card>
            <Card>
              <div ref={cardRef} data-testid="wizard-card" data-step={current}>
                <h2 ref={headingRef} tabIndex={-1} className="mb-1 text-base font-semibold outline-none" data-testid="wizard-step">
                  {stepItems[step].label}
                </h2>
                <p className="mb-4 text-[13px] text-ink-3">{stepItems[step].description}</p>

                {current === 'company' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label={t('sa.f.code')} required hint={t('sa.f.codeHint')} error={showErr('code')}>
                      <Input value={form.company.code} onChange={(e) => patch('company', { code: e.target.value.toUpperCase() })} className="font-mono" maxLength={20} />
                    </Field>
                    <Field label={t('sa.f.name')} required error={showErr('name')}>
                      <Input value={form.company.name} onChange={(e) => patch('company', { name: e.target.value })} />
                    </Field>
                    <Field label={t('sa.f.legalName')}>
                      <Input value={form.company.legalName} onChange={(e) => patch('company', { legalName: e.target.value })} />
                    </Field>
                    <Field label={t('sa.f.industry')}>
                      <Input value={form.company.industry} onChange={(e) => patch('company', { industry: e.target.value })} />
                    </Field>
                    <Field label={t('sa.f.contactName')} required error={showErr('contactName')}>
                      <Input value={form.company.contactName} onChange={(e) => patch('company', { contactName: e.target.value })} />
                    </Field>
                    <Field label={t('sa.f.contactEmail')} required error={showErr('contactEmail')}>
                      <Input type="email" value={form.company.contactEmail} onChange={(e) => patch('company', { contactEmail: e.target.value })} />
                    </Field>
                    <Field label={t('sa.f.contactPhone')}>
                      <Input value={form.company.contactPhone} onChange={(e) => patch('company', { contactPhone: e.target.value })} />
                    </Field>
                    <Field label={t('sa.f.country')} required hint={t('sa.f.countryHint')} error={showErr('country')}>
                      <Input value={form.company.country} maxLength={2} onChange={(e) => patch('company', { country: e.target.value.toUpperCase() })} />
                    </Field>
                    <Field label={t('sa.f.timezone')} required error={showErr('timezone')}>
                      <Select value={form.company.timezone} onChange={(v) => patch('company', { timezone: v })} options={timeZoneOptions(form.company.timezone)} />
                    </Field>
                    <Field label={t('sa.f.template')} hint={t('sa.f.templateHint')}>
                      <Select
                        value={form.templateKey}
                        onChange={(v) => setForm((f) => ({ ...f, templateKey: v }))}
                        options={templates.data ? templates.data.filter((x) => x.isActive).map((x) => ({ value: x.key, label: x.name })) : [{ value: form.templateKey, label: form.templateKey }]}
                      />
                    </Field>
                    <Field label={t('sa.f.address')} className="sm:col-span-2">
                      <Input value={form.company.address} onChange={(e) => patch('company', { address: e.target.value })} />
                    </Field>
                  </div>
                )}

                {current === 'subscription' && (
                  <div className="space-y-4">
                    <fieldset>
                      <legend className="mb-2 text-[13px] font-medium text-ink-2">
                        {t('p.col.plan')} <span className={TEXT_TONE.danger} aria-hidden>*</span>
                      </legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                        {activePlans.map((p) => {
                          const price = p.prices.find(
                            (x) =>
                              x.isActive &&
                              x.billingCycle === form.subscription.billingCycle &&
                              x.minLevels <= (form.subscription.maxHierarchyLevels ?? 1) &&
                              (x.maxLevels === null || x.maxLevels >= (form.subscription.maxHierarchyLevels ?? 1)),
                          );
                          const selected = p.key === form.subscription.planKey;
                          return (
                            <label
                              key={p.key}
                              className={`cursor-pointer rounded-xl border p-3 text-[13px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600 ${selected ? 'border-brand-500 ring-2 ring-brand-100' : 'border-line hover:border-brand-300'}`}
                            >
                              <input
                                type="radio"
                                name="plan"
                                className="sr-only"
                                aria-invalid={showErr('planKey') ? true : undefined}
                                checked={selected}
                                onChange={() => {
                                  patch('subscription', { planKey: p.key });
                                  setForm((f) => ({ ...f, modules: null }));
                                }}
                              />
                              <span className="flex items-center justify-between font-semibold">
                                {p.name} {selected && <Check size={14} className="text-brand-600" aria-hidden />}
                              </span>
                              <span className="block text-xs text-ink-3">{p.description ?? p.key}</span>
                              <span className="mt-1 block text-xs">{price ? money(price.amount, price.currency) : t('sa.wiz.noPrice')}</span>
                            </label>
                          );
                        })}
                      </div>
                      {showErr('planKey') && <p className={`mt-1 text-xs ${TEXT_TONE.danger}`} role="alert">{showErr('planKey')}</p>}
                    </fieldset>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field label={t('sa.sub.cycle')}>
                        <Select
                          value={form.subscription.billingCycle}
                          onChange={(v) => patch('subscription', { billingCycle: v as BillingCycle })}
                          options={BILLING_CYCLES.map((c) => ({ value: c, label: codeLabel('p.cycle', c) }))}
                        />
                      </Field>
                      <Field label={t('sa.wiz.startDate')} hint={t('sa.wiz.startDateHint')}>
                        <Input type="date" value={form.subscription.startDate} onChange={(e) => patch('subscription', { startDate: e.target.value })} />
                      </Field>
                      <Field label={t('sa.wiz.trialDays')} hint={plan ? t('sa.wiz.trialDefault', { n: plan.trialDays }) : undefined}>
                        <NumberInput value={form.subscription.trialDays} min={1} max={90} disabled={!form.subscription.trial} onChange={(v) => patch('subscription', { trialDays: v })} />
                      </Field>
                    </div>
                    <Switch checked={form.subscription.trial} onChange={(v) => patch('subscription', { trial: v })} label={t('sa.sub.trial')} description={t('sa.wiz.trialHint')} />
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field label={t('sa.wiz.maxUsers')} hint={t('sa.wiz.planDefault')} error={showErr('quotas.maxUsers')}>
                        <NumberInput value={form.subscription.maxUsers} min={1} disabled={form.subscription.unlimitedUsers} onChange={(v) => patch('subscription', { maxUsers: v })} />
                      </Field>
                      <Field label={t('sa.f.levels')} required error={showErr('quotas.maxHierarchyLevels')}>
                        <NumberInput value={form.subscription.maxHierarchyLevels} min={1} max={50} onChange={(v) => patch('subscription', { maxHierarchyLevels: v })} />
                      </Field>
                      <Field label={t('sa.wiz.storage')} hint={t('sa.wiz.planDefault')}>
                        <NumberInput value={form.subscription.storageGb} min={1} unit="GB" onChange={(v) => patch('subscription', { storageGb: v })} />
                      </Field>
                    </div>
                    <Checkbox checked={form.subscription.unlimitedUsers} onChange={(v) => patch('subscription', { unlimitedUsers: v })} label={t('sa.wiz.unlimitedUsers')} />
                    <LevelQuotaList
                      rows={form.levelQuotas}
                      maxLevels={form.subscription.maxHierarchyLevels ?? 1}
                      errors={touched[step] ? errs : {}}
                      onChange={(levelQuotas) => setForm((f) => ({ ...f, levelQuotas }))}
                    />
                  </div>
                )}

                {current === 'modules' && (
                  <div className="space-y-3">
                    <Callout tone="info">{t('sa.wiz.modulesHint', { plan: plan?.name ?? '—' })}</Callout>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {moduleCatalogue.map((m) => (
                        <Checkbox
                          key={m.key}
                          checked={modules.includes(m.key)}
                          onChange={(v) => setForm((f) => ({ ...f, modules: v ? [...modules, m.key] : modules.filter((x) => x !== m.key) }))}
                          label={featureName(m.key)}
                          description={planModules.includes(m.key) ? t('sa.wiz.inPlan') : t('sa.wiz.override')}
                        />
                      ))}
                    </div>
                    {showErr('modules') && <p className={`text-xs ${TEXT_TONE.danger}`} role="alert">{showErr('modules')}</p>}
                    {form.modules !== null && (
                      <Button size="sm" variant="link" onClick={() => setForm((f) => ({ ...f, modules: null }))}>
                        {t('sa.wiz.resetModules')}
                      </Button>
                    )}
                  </div>
                )}

                {current === 'branding' && (
                  <div className="space-y-3">
                    <Switch checked={form.branding.enabled} onChange={(v) => patch('branding', { enabled: v })} label={t('sa.wiz.customBranding')} description={t('sa.wiz.customBrandingHint')} />
                    {form.branding.enabled && (
                      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                        <div className="space-y-3">
                          <Field label={t('sa.brand.primary')} error={showErr('primaryColor')}>
                            <ColorInput value={form.branding.primaryColor} onChange={(v) => patch('branding', { primaryColor: v })} />
                          </Field>
                          <Field label={t('sa.brand.secondary')} hint={t('p.optional')} error={showErr('secondaryColor')}>
                            <ColorInput value={form.branding.secondaryColor || '#ffffff'} onChange={(v) => patch('branding', { secondaryColor: v })} />
                          </Field>
                          <Field label={t('sa.brand.logoUrl')} hint={t('sa.brand.logoHint')} error={showErr('logoUrl')}>
                            <Input value={form.branding.logoUrl} placeholder="https://" onChange={(e) => patch('branding', { logoUrl: e.target.value.trim() })} />
                          </Field>
                          <Field label={t('sa.brand.appName')} error={showErr('appName')}>
                            <Input value={form.branding.appName} maxLength={40} onChange={(e) => patch('branding', { appName: e.target.value })} />
                          </Field>
                        </div>
                        <div data-a11y-preview>
                          <BrandPreview
                            branding={{
                              appName: form.branding.appName || form.company.name,
                              logoText: initials(form.branding.appName || form.company.name),
                              primary: form.branding.primaryColor,
                              secondary: form.branding.secondaryColor || form.branding.primaryColor,
                            }}
                            tenantName={form.company.name}
                            orgCode={form.company.code}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {current === 'admin' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Callout tone="info" className="sm:col-span-2">
                      {t('sa.wiz.adminHint')}
                    </Callout>
                    <Field label={t('sa.wiz.adminName')} required error={showErr('name')}>
                      <Input value={form.admin.name} onChange={(e) => patch('admin', { name: e.target.value })} />
                    </Field>
                    <Field label={t('sa.wiz.adminEmail')} required error={showErr('email')}>
                      <Input type="email" value={form.admin.email} onChange={(e) => patch('admin', { email: e.target.value })} />
                    </Field>
                    <Field label={t('sa.wiz.adminMobile')} required hint={t('sa.wiz.mobileHint')} error={showErr('mobile')}>
                      <Input value={form.admin.mobile} inputMode="tel" onChange={(e) => patch('admin', { mobile: e.target.value })} />
                    </Field>
                    <Field label={t('sa.wiz.employeeCode')} hint={t('p.optional')}>
                      <Input value={form.admin.employeeCode} onChange={(e) => patch('admin', { employeeCode: e.target.value })} />
                    </Field>
                  </div>
                )}

                {current === 'review' && (
                  <div className="space-y-4" data-testid="wizard-review">
                    <ReviewSection title={t('sa.wiz.step.company')} onEdit={() => goTo(stepIndex('company'))} />
                    <KeyValue
                      items={[
                        { label: t('sa.f.code'), value: <span className="font-mono">{form.company.code}</span> },
                        { label: t('sa.f.name'), value: form.company.name },
                        { label: t('sa.f.legalName'), value: opt(form.company.legalName) ?? '—' },
                        { label: t('sa.f.industry'), value: opt(form.company.industry) ?? '—' },
                        { label: t('sa.f.contactName'), value: form.company.contactName },
                        { label: t('sa.f.contactEmail'), value: form.company.contactEmail },
                        { label: t('sa.f.contactPhone'), value: opt(form.company.contactPhone) ?? '—' },
                        { label: t('sa.f.country'), value: form.company.country },
                        { label: t('sa.f.timezone'), value: form.company.timezone },
                        { label: t('sa.f.template'), value: templateName },
                        { label: t('sa.f.address'), value: opt(form.company.address) ?? '—', full: true },
                      ]}
                    />
                    <ReviewSection title={t('sa.wiz.step.subscription')} onEdit={() => goTo(stepIndex('subscription'))} />
                    <KeyValue
                      items={[
                        { label: t('p.col.plan'), value: plan?.name ?? '—' },
                        { label: t('sa.sub.cycle'), value: codeLabel('p.cycle', form.subscription.billingCycle) },
                        { label: t('sa.wiz.startDate'), value: form.subscription.startDate || t('sa.wiz.today') },
                        { label: t('sa.sub.trial'), value: form.subscription.trial ? t('sa.wiz.trialDaysN', { n: form.subscription.trialDays ?? plan?.trialDays ?? 0 }) : t('p.no') },
                        { label: t('sa.wiz.maxUsers'), value: form.subscription.unlimitedUsers ? t('p.unlimited') : (form.subscription.maxUsers ?? t('sa.wiz.planDefaultValue')) },
                        { label: t('sa.f.levels'), value: form.subscription.maxHierarchyLevels ?? '—' },
                        { label: t('sa.wiz.storage'), value: form.subscription.storageGb !== null ? `${form.subscription.storageGb} GB` : t('sa.wiz.planDefaultValue') },
                        { label: t('sa.wiz.levelQuotas'), value: form.levelQuotas.length },
                      ]}
                    />
                    <ReviewSection title={t('sa.wiz.step.modules')} onEdit={() => goTo(stepIndex('modules'))} />
                    <KeyValue items={[{ label: t('sa.wiz.step.modules'), value: modules.map(featureName).join(', ') || '—', full: true }]} />
                    <ReviewSection title={t('sa.wiz.step.branding')} onEdit={() => goTo(stepIndex('branding'))} />
                    <KeyValue
                      items={
                        form.branding.enabled
                          ? [
                              { label: t('sa.brand.primary'), value: <Swatch hex={form.branding.primaryColor} /> },
                              { label: t('sa.brand.secondary'), value: form.branding.secondaryColor ? <Swatch hex={form.branding.secondaryColor} /> : '—' },
                              { label: t('sa.brand.appName'), value: opt(form.branding.appName) ?? form.company.name },
                              { label: t('sa.brand.logoUrl'), value: opt(form.branding.logoUrl) ?? '—' },
                            ]
                          : [{ label: t('sa.wiz.step.branding'), value: t('sa.wiz.defaultBranding') }]
                      }
                    />
                    <ReviewSection title={t('sa.wiz.step.admin')} onEdit={() => goTo(stepIndex('admin'))} />
                    <KeyValue
                      items={[
                        { label: t('sa.wiz.adminName'), value: form.admin.name },
                        { label: t('sa.wiz.adminEmail'), value: form.admin.email },
                        { label: t('sa.wiz.adminMobile'), value: form.admin.mobile },
                        { label: t('sa.wiz.employeeCode'), value: opt(form.admin.employeeCode) ?? '—' },
                      ]}
                    />
                    {Object.keys(errs).length > 0 && <Callout tone="danger">{t('sa.wiz.fixErrors')}</Callout>}
                    <ActionError error={error} />
                  </div>
                )}

                <div className="mt-6 flex items-center justify-between gap-2 border-t border-line pt-4">
                  <Button icon={ArrowLeft} onClick={back} disabled={step === 0 || busy}>
                    {t('p.back')}
                  </Button>
                  {current === 'review' ? (
                    <Button variant="primary" icon={Check} loading={busy} disabled={Object.keys(errs).length > 0} onClick={() => void submit()}>
                      {t('sa.wiz.create')}
                    </Button>
                  ) : (
                    <Button variant="primary" icon={ArrowRight} onClick={next}>
                      {t('p.next')}
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}

function ReviewSection({ title, onEdit }: { title: string; onEdit: () => void }) {
  return (
    <CardHeader
      title={title}
      actions={
        <Button size="xs" variant="ghost" icon={Pencil} onClick={onEdit} aria-label={t('p.editStep', { step: title })}>
          {t('p.edit')}
        </Button>
      }
    />
  );
}

function Swatch({ hex }: { hex: string }) {
  return (
    <Badge tone="neutral">
      <span className="mr-1 inline-block h-3 w-3 rounded-sm border border-line align-[-2px]" style={{ background: hex }} aria-hidden />
      <span className="font-mono">{hex}</span>
    </Badge>
  );
}

function LevelQuotaList({ rows, maxLevels, errors, onChange }: { rows: LevelQuotaInput[]; maxLevels: number; errors: Record<string, string>; onChange: (r: LevelQuotaInput[]) => void }) {
  const set = (i: number, p: Partial<LevelQuotaInput>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">{t('sa.wiz.levelQuotas')}</h3>
        <Button
          size="xs"
          onClick={() =>
            onChange([...rows, { treeKey: 'ORG_REPORTING', levelOrder: Math.min(rows.length + 1, maxLevels), levelName: null, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: null }])
          }
        >
          {t('sa.quota.addLevel')}
        </Button>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-ink-3">{t('sa.wiz.levelQuotasHint')}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r, i) => (
            <li key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_90px_1fr_1fr_auto]">
              <Field label={t('sa.quota.tree')}>
                <Select
                  value={r.treeKey}
                  onChange={(v) => set(i, { treeKey: v as LevelQuotaInput['treeKey'] })}
                  options={TREE_KEYS.map((k) => ({ value: k, label: codeLabel('p.tree', k) }))}
                  selectSize="sm"
                />
              </Field>
              <Field label={t('sa.quota.level')} error={errors[`levelQuotas.${i}`] ? t('sa.quota.tooDeep', { max: maxLevels }) : null}>
                <NumberInput value={r.levelOrder} min={1} max={50} onChange={(v) => set(i, { levelOrder: v ?? 1 })} />
              </Field>
              <Field label={t('sa.quota.maxUsersInLevel')}>
                <NumberInput value={r.maxUsersInLevel ?? null} min={0} onChange={(v) => set(i, { maxUsersInLevel: v })} />
              </Field>
              <Field label={t('sa.quota.maxUsersPerNode')}>
                <NumberInput value={r.maxUsersPerNode ?? null} min={0} onChange={(v) => set(i, { maxUsersPerNode: v })} />
              </Field>
              <Button size="sm" variant="ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                {t('p.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
