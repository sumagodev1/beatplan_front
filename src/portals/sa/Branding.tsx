import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CheckCircle2, Globe, Loader2, Palette, RotateCcw, Save, XCircle } from 'lucide-react';
import type { Branding, Tenant } from '@/types';
import { cn } from '@/lib/utils';
import { DEFAULT_BRAND } from '@/lib/theme';
import { fmtDateTime } from '@/lib/time';
import { MODULE_LABEL } from '@/data/plans';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, ColorInput, EmptyState, Field, Input, PageHeader, Select, SimulatedBadge } from '@/components/ui';
import { BrandPreview, ContrastCheck, brandIssues } from '@/features/sa/BrandPreview';
import { TenantLogo } from '@/features/sa/shared';

const CNAME_TARGET = 'tenants.beatplan.sumago.example';
const PRESETS = [DEFAULT_BRAND, '#1d4ed8', '#0f766e', '#7c3aed', '#be123c', '#b45309', '#334155', '#047857', '#1e40af'];

type DnsState = { status: 'idle' | 'checking' | 'verified' | 'failed'; checkedAt?: string; message?: string };

export default function BrandingPage() {
  const tenants = usePlatform((s) => s.tenants);
  const [sp, setSp] = useSearchParams();
  const selectable = useMemo(() => tenants.filter((t) => t.status !== 'ARCHIVED'), [tenants]);
  const tenantId = sp.get('tenant') && selectable.some((t) => t.id === sp.get('tenant')) ? sp.get('tenant')! : selectable[0]?.id;
  const tenant = selectable.find((t) => t.id === tenantId);

  return (
    <>
      <PageHeader
        title="White-label branding"
        icon={Palette}
        description="Per-tenant app name, colours, sender identities and custom domain for the web portals and the white-label mobile app."
        actions={
          <Select
            className="w-full sm:w-72"
            value={tenantId ?? ''}
            onChange={(v) =>
              setSp(
                (p) => {
                  p.set('tenant', v);
                  return p;
                },
                { replace: true },
              )
            }
            options={selectable.map((t) => ({ value: t.id, label: `${t.name} (${t.code})` }))}
          />
        }
      />
      {!tenant ? (
        <Card>
          <EmptyState title="No tenants" description="Onboard a tenant first." />
        </Card>
      ) : (
        <BrandForm key={`${tenant.id}:${tenant.updatedAt}`} tenant={tenant} />
      )}
    </>
  );
}

function BrandForm({ tenant }: { tenant: Tenant }) {
  const plans = usePlatform((s) => s.plans);
  const plan = plans.find((p) => p.id === tenant.planId);
  const domainAllowed = Boolean(plan?.modules.includes('CUSTOM_DOMAIN'));
  const [b, setB] = useState<Branding>(() => ({ emailFromName: '', smsSenderId: '', loginTagline: '', customDomain: '', ...tenant.branding }));
  const [dns, setDns] = useState<DnsState>({ status: 'idle' });
  const set = (p: Partial<Branding>) => setB((x) => ({ ...x, ...p }));
  const clean: Branding = { ...b, customDomain: b.customDomain?.trim() || undefined, smsSenderId: b.smsSenderId?.trim() || undefined, emailFromName: b.emailFromName?.trim() || undefined, loginTagline: b.loginTagline?.trim() || undefined };
  const issues = brandIssues(clean);
  const original: Branding = { ...tenant.branding };
  const changedKeys = (Object.keys({ ...clean, ...original }) as (keyof Branding)[]).filter((k) => (clean[k] ?? '') !== (original[k] ?? ''));
  const dirty = changedKeys.length > 0;
  const readOnly = tenant.status === 'ARCHIVED';

  useEffect(() => {
    if (dns.status !== 'checking') return;
    const t = setTimeout(() => {
      const ok = /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(b.customDomain ?? '') && (b.customDomain ?? '').split('.').length >= 3;
      setDns({ status: ok ? 'verified' : 'failed', checkedAt: new Date().toISOString(), message: ok ? `CNAME ${b.customDomain} → ${CNAME_TARGET} found (simulated).` : 'Use a sub-domain such as field.company.com — apex domains cannot carry a CNAME (simulated check).' });
    }, 1100);
    return () => clearTimeout(t);
  }, [dns.status, b.customDomain]);

  const save = () => {
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    changedKeys.forEach((k) => {
      before[k] = original[k] ?? null;
      after[k] = clean[k] ?? null;
    });
    mutatePlatform(
      (d) => {
        const t = d.tenants.find((x) => x.id === tenant.id)!;
        t.branding = clean;
        t.updatedAt = new Date().toISOString();
      },
      { module: 'Branding', action: 'tenant.branding.updated', target: tenant.name, tenantId: tenant.id, before, after },
    ) && toast.success(`Branding saved for ${tenant.name}`);
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <TenantLogo tenant={{ branding: clean }} />
        <div className="min-w-0">
          <Link to={`/sa/tenants/${tenant.id}?tab=branding`} className="font-semibold hover:text-brand-600">
            {tenant.name}
          </Link>
          <div className="text-xs text-ink-3">
            {plan?.name ?? tenant.planId} plan · org code <span className="font-mono">{tenant.code}</span> · updated {fmtDateTime(tenant.updatedAt)}
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={() => setB({ emailFromName: '', smsSenderId: '', loginTagline: '', customDomain: '', ...tenant.branding })}>
            Reset
          </Button>
          <Button variant="primary" icon={Save} disabled={!dirty || issues.length > 0 || readOnly} onClick={save}>
            Save branding
          </Button>
        </div>
      </div>
      {issues.length > 0 && (
        <Callout tone="warning" className="mb-4" title="Fix before saving">
          <ul className="list-disc pl-4">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader title="Identity" description="Shown on the login screen, sidebar, app icon label and notifications." />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="App name" required>
                <Input value={b.appName} maxLength={30} onChange={(e) => set({ appName: e.target.value })} />
              </Field>
              <Field label="Logo monogram" hint="1–3 characters">
                <Input value={b.logoText} maxLength={3} onChange={(e) => set({ logoText: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Login tagline" className="sm:col-span-2">
                <Input value={b.loginTagline ?? ''} maxLength={60} onChange={(e) => set({ loginTagline: e.target.value })} placeholder="Plan. Visit. Grow." />
              </Field>
            </div>
          </Card>
          <Card>
            <CardHeader title="Colours" description="Primary drives buttons, active navigation and the mobile header." />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Primary">
                <ColorInput value={b.primary} onChange={(v) => set({ primary: v })} />
              </Field>
              <Field label="Secondary">
                <ColorInput value={b.secondary} onChange={(v) => set({ secondary: v })} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-ink-3">Accessible presets:</span>
              {PRESETS.map((c) => (
                <button key={c} type="button" onClick={() => set({ primary: c })} className={cn('h-6 w-6 rounded-md ring-1 ring-black/10', b.primary.toLowerCase() === c && 'ring-2 ring-offset-1 ring-ink')} style={{ backgroundColor: c }} aria-label={`Use ${c}`} />
              ))}
            </div>
            <div className="mt-4 border-t border-line pt-3">
              <div className="mb-2 text-[13px] font-medium">WCAG contrast</div>
              <ContrastCheck primary={b.primary} secondary={b.secondary} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Sender identities" description="Used by the notification service for this tenant." />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Email from-name" hint="e.g. “Acme Field Team”">
                <Input value={b.emailFromName ?? ''} maxLength={40} onChange={(e) => set({ emailFromName: e.target.value })} />
              </Field>
              <Field label="SMS sender ID" hint="6 letters, DLT-registered header">
                <Input value={b.smsSenderId ?? ''} maxLength={6} className="font-mono uppercase" onChange={(e) => set({ smsSenderId: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} />
              </Field>
            </div>
          </Card>
          <Card>
            <CardHeader
              title="Custom domain"
              description={domainAllowed ? 'Serve the web portals on the tenant’s own sub-domain.' : `Requires a plan with “${MODULE_LABEL.CUSTOM_DOMAIN}”. Current plan: ${plan?.name ?? tenant.planId}.`}
              actions={<SimulatedBadge />}
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={b.customDomain ?? ''}
                disabled={!domainAllowed}
                placeholder="field.company.com"
                onChange={(e) => {
                  set({ customDomain: e.target.value.toLowerCase().trim() });
                  setDns({ status: 'idle' });
                }}
              />
              <Button icon={Globe} disabled={!domainAllowed || !b.customDomain || dns.status === 'checking'} onClick={() => setDns({ status: 'checking' })}>
                Verify DNS
              </Button>
            </div>
            {domainAllowed && b.customDomain && (
              <div className="mt-3 space-y-2">
                <div className="overflow-x-auto rounded-lg border border-line bg-slate-50 p-3 font-mono text-xs">
                  <div className="text-ink-3">Add this DNS record at the tenant’s registrar:</div>
                  <div className="mt-1 whitespace-nowrap">
                    {b.customDomain}&nbsp;&nbsp;CNAME&nbsp;&nbsp;{CNAME_TARGET}
                  </div>
                </div>
                {dns.status === 'checking' && (
                  <p className="flex items-center gap-1.5 text-[13px] text-ink-3">
                    <Loader2 size={14} className="animate-spin" /> Looking up DNS (simulated)…
                  </p>
                )}
                {dns.status === 'verified' && (
                  <p className="flex items-center gap-1.5 text-[13px] text-emerald-700">
                    <CheckCircle2 size={14} /> {dns.message} TLS certificate would be issued automatically.
                  </p>
                )}
                {dns.status === 'failed' && (
                  <p className="flex items-center gap-1.5 text-[13px] text-red-700">
                    <XCircle size={14} /> {dns.message}
                  </p>
                )}
              </div>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card className="xl:sticky xl:top-4">
            <CardHeader title="Live preview" description="Web portal and white-label mobile login." actions={dirty ? <Badge tone="violet">Unsaved</Badge> : <Badge tone="green">Saved</Badge>} />
            <BrandPreview branding={clean} tenantName={tenant.name} orgCode={tenant.code} />
          </Card>
        </div>
      </div>
    </>
  );
}
