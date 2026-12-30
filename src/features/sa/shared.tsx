/**
 * Shared Super Admin helpers: tenant lifecycle transitions, support sessions, plan changes,
 * MRR estimates and small presentational pieces reused across the platform console.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Ban, CirclePlay, LifeBuoy, RefreshCw, Archive, CalendarPlus } from 'lucide-react';
import type { BillingCycle, ModuleKey, Plan, PlanTier, Tenant, TenantStatus, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { addDays, addMinutes, addMonths, nowISO, todayISO } from '@/lib/time';
import { fmtMoney } from '@/lib/format';
import { uid } from '@/lib/utils';
import { notify } from '@/lib/notify';
import { orgAdmins } from '@/lib/rbac';
import { MODULE_LABEL } from '@/data/plans';
import { mutatePlatform, platformActor, tenantById, usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs, mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { switchTenant } from '@/hooks';
import { Button, Callout, Checkbox, Dialog, Field, Input, Segmented, Select, SimulatedBadge, StatusBadge, Textarea } from '@/components/ui';

/* ------------------------------------------------------------------ status lifecycle */

export const STATUS_ORDER: TenantStatus[] = ['TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'ARCHIVED'];

export const STATUS_HELP: Record<TenantStatus, string> = {
  TRIAL: 'Time-boxed evaluation on the selected plan. Converts to Active on first payment.',
  ACTIVE: 'Paid subscription. Users can sign in on web and mobile.',
  SUSPENDED: 'All sessions revoked and sign-in blocked. Data is retained; the workspace is read-only.',
  EXPIRED: 'Subscription ended without renewal. Read-only until renewed.',
  ARCHIVED: 'Contract ended. Users cannot sign in; data retained read-only until the purge window ends.',
};

export interface Transition {
  to: TenantStatus;
  label: string;
  description: string;
  danger?: boolean;
  icon: typeof Ban;
}

export const TRANSITIONS: Record<TenantStatus, Transition[]> = {
  TRIAL: [
    { to: 'ACTIVE', label: 'Convert to paid', description: 'Starts the paid subscription period from today.', icon: CirclePlay },
    { to: 'EXPIRED', label: 'End trial (expire)', description: 'Trial ends without conversion; the workspace becomes read-only.', icon: CalendarPlus, danger: true },
    { to: 'ARCHIVED', label: 'Archive', description: 'Close the tenant. Data is retained read-only.', icon: Archive, danger: true },
  ],
  ACTIVE: [
    { to: 'SUSPENDED', label: 'Suspend', description: 'Revokes every session and blocks sign-in (e.g. payment overdue, policy breach).', icon: Ban, danger: true },
    { to: 'EXPIRED', label: 'Mark expired', description: 'Subscription not renewed; the workspace becomes read-only.', icon: CalendarPlus, danger: true },
    { to: 'ARCHIVED', label: 'Archive', description: 'Close the tenant. Data is retained read-only.', icon: Archive, danger: true },
  ],
  SUSPENDED: [
    { to: 'ACTIVE', label: 'Reactivate', description: 'Restores sign-in. Users must sign in again.', icon: RefreshCw },
    { to: 'ARCHIVED', label: 'Archive', description: 'Close the tenant. Data is retained read-only.', icon: Archive, danger: true },
  ],
  EXPIRED: [
    { to: 'ACTIVE', label: 'Renew & activate', description: 'Starts a new subscription period from today.', icon: RefreshCw },
    { to: 'ARCHIVED', label: 'Archive', description: 'Close the tenant. Data is retained read-only.', icon: Archive, danger: true },
  ],
  ARCHIVED: [],
};

/** Apply a lifecycle transition with history + immutable platform audit. */
export function changeTenantStatus(tenantId: string, to: TenantStatus, reason: string): boolean {
  const t = tenantById(tenantId);
  if (!t) return false;
  const from = t.status;
  const actor = platformActor();
  const ok = mutatePlatform(
    (d) => {
      const x = d.tenants.find((y) => y.id === tenantId);
      if (!x) throw new Error('Tenant not found');
      if (!TRANSITIONS[x.status].some((tr) => tr.to === to)) throw new Error(`A ${x.status.toLowerCase()} tenant cannot move to ${to.toLowerCase()}.`);
      const today = todayISO();
      x.status = to;
      x.updatedAt = nowISO();
      x.statusHistory.push({ status: to, at: nowISO(), by: actor.name, reason });
      if (to === 'ACTIVE' && (from === 'TRIAL' || from === 'EXPIRED')) {
        x.trialEndsAt = undefined;
        x.subscriptionStart = today;
        x.subscriptionEnd = addMonths(today, x.billingCycle === 'ANNUAL' ? 12 : 1);
      }
    },
    {
      module: 'Tenant lifecycle',
      action: `tenant.${to.toLowerCase()}`,
      target: t.name,
      tenantId,
      before: { status: from },
      after: { status: to, ...(to === 'SUSPENDED' ? { sessionsRevoked: true } : {}) },
      reason,
    },
  );
  if (ok) {
    toast.success(`${t.name} is now ${to.toLowerCase()}`, to === 'SUSPENDED' ? 'All sessions revoked (simulated). Users cannot sign in.' : undefined);
    if (to === 'SUSPENDED' || to === 'ARCHIVED') {
      const s = useSession.getState();
      if (s.support?.tenantId === tenantId && to === 'SUSPENDED') {
        /* support sessions stay valid (read-only) */
      }
    }
  }
  return ok;
}

export function StatusChangeDialog({ tenant, to, onClose }: { tenant: Tenant | null; to: TenantStatus | null; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const tr = tenant && to ? TRANSITIONS[tenant.status].find((x) => x.to === to) : undefined;
  const open = Boolean(tenant && to && tr);
  const close = () => {
    setReason('');
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={tr ? `${tr.label}: ${tenant!.name}` : ''}
      description={tr?.description}
      icon={tr?.icon}
      tone={tr?.danger ? 'danger' : 'default'}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant={tr?.danger ? 'danger' : 'primary'}
            disabled={reason.trim().length < 4}
            onClick={() => {
              if (tenant && to && changeTenantStatus(tenant.id, to, reason.trim())) close();
            }}
          >
            {tr?.label}
          </Button>
        </>
      }
    >
      {tenant && to && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[13px]">
            <StatusBadge status={tenant.status} /> <span className="text-ink-3">→</span> <StatusBadge status={to} />
          </div>
          <p className="text-[13px] text-ink-2">{STATUS_HELP[to]}</p>
          <Field label="Reason (recorded in the immutable audit log)" required>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. Payment overdue > 30 days (INV-2026-0918)" />
          </Field>
          {to === 'SUSPENDED' && <Callout tone="warning">Suspension revokes all refresh tokens and blocks mobile and web sign-in for every user of this tenant.</Callout>}
        </div>
      )}
    </Dialog>
  );
}

/* ------------------------------------------------------------------ revenue */

/** Estimated monthly recurring revenue: billable active users × plan price (annual billed /12). Only ACTIVE tenants bill. */
export function estimateMrr(t: Tenant, plans: Plan[]): number {
  if (t.status !== 'ACTIVE') return 0;
  const p = plans.find((x) => x.id === t.planId);
  if (!p) return 0;
  const users = Math.max(t.usage.activeUsers, 0);
  return t.billingCycle === 'ANNUAL' ? (p.priceAnnual * users) / 12 : p.priceMonthly * users;
}

export const ADD_ONS = ['Extra storage 500 GB', 'Priority support', 'WhatsApp notifications', 'Additional API calls (1M)', 'Dedicated onboarding manager'];

export function planOf(plans: Plan[], id: PlanTier): Plan | undefined {
  return plans.find((p) => p.id === id);
}

/* ------------------------------------------------------------------ support sessions */

export function startSupportSession(input: { tenantId: string; ticketRef: string; reason: string; durationMinutes: number }): string | null {
  const t = tenantById(input.tenantId);
  if (!t) return null;
  const s = useSession.getState();
  const pu = usePlatform.getState().platformUsers.find((u) => u.id === s.platformUserId);
  const engineerName = pu?.name ?? 'Sumago support';
  const id = uid('sup');
  const startedAt = nowISO();
  const expiresAt = addMinutes(startedAt, input.durationMinutes);
  const ok = mutatePlatform(
    (d) => {
      d.supportSessions.unshift({
        id,
        tenantId: t.id,
        engineerId: pu?.id ?? 'pu_1',
        engineerName,
        reason: input.reason,
        ticketRef: input.ticketRef,
        accessLevel: 'READ_ONLY',
        durationMinutes: input.durationMinutes,
        startedAt,
        expiresAt,
        status: 'ACTIVE',
        orgAdminNotified: true,
        actionsLogged: 1,
      });
    },
    { module: 'Support access', action: 'support.session_started', target: t.name, tenantId: t.id, after: { ticketRef: input.ticketRef, durationMinutes: input.durationMinutes, accessLevel: 'READ_ONLY' }, reason: input.reason },
  );
  if (!ok) return null;
  // Tenant-side trail: audit entry + notification to every Org Admin (written even if the tenant itself is read-only).
  getWs(t.id);
  mutateWs(
    (d) => {
      notify(d as Workspace, orgAdmins(d as Workspace).map((e) => e.id), {
        title: 'Sumago support session started',
        body: `${engineerName} opened a read-only support session (${input.ticketRef}) for ${input.durationMinutes} min: ${input.reason}`,
        eventKey: 'support.session_started',
        module: 'Security',
        link: 'settings',
        priority: 'HIGH',
        mandatory: true,
      });
    },
    {
      tenantId: t.id,
      force: true,
      quiet: true,
      actor: { id: pu?.id ?? 'platform', name: `${engineerName} (Sumago support, read-only)`, type: 'PLATFORM', deviceId: 'PLATFORM-CONSOLE' },
      audit: { module: 'Support access', action: 'support.session_started', target: `Ticket ${input.ticketRef}`, after: { durationMinutes: input.durationMinutes, accessLevel: 'READ_ONLY' }, reason: input.reason },
    },
  );
  useSession.setState({ support: { sessionId: id, tenantId: t.id, engineerName, expiresAt } });
  switchTenant(t.id);
  return id;
}

export function endSupportSession(sessionId: string, revoke: boolean) {
  const sess = usePlatform.getState().supportSessions.find((x) => x.id === sessionId);
  const t = tenantById(sess?.tenantId);
  mutatePlatform(
    (d) => {
      const x = d.supportSessions.find((y) => y.id === sessionId);
      if (x && x.status === 'ACTIVE') {
        x.status = revoke ? 'REVOKED' : 'EXPIRED';
        x.expiresAt = nowISO();
      }
    },
    { module: 'Support access', action: revoke ? 'support.session_revoked' : 'support.session_ended', target: t?.name ?? sessionId, tenantId: t?.id },
  );
  if (useSession.getState().support?.sessionId === sessionId) useSession.setState({ support: null });
}

/** Effective status: ACTIVE sessions past their expiry read as EXPIRED. */
export function supportStatus(s: { status: 'ACTIVE' | 'EXPIRED' | 'REVOKED'; expiresAt: string }): 'ACTIVE' | 'EXPIRED' | 'REVOKED' {
  return s.status === 'ACTIVE' && s.expiresAt < nowISO() ? 'EXPIRED' : s.status;
}

export function StartSupportDialog({ open, onClose, tenantId }: { open: boolean; onClose: () => void; tenantId?: string }) {
  const tenants = usePlatform((s) => s.tenants);
  const navigate = useNavigate();
  const [tid, setTid] = useState(tenantId ?? '');
  const [ticket, setTicket] = useState('');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState<'15' | '30' | '60'>('30');
  const [ack, setAck] = useState(false);
  const effectiveTid = tenantId ?? tid;
  const valid = effectiveTid && /^[A-Z]+-\d{3,}$/i.test(ticket.trim()) && reason.trim().length >= 6 && ack;
  const close = () => {
    setTicket('');
    setReason('');
    setAck(false);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Start read-only support session"
      description="Time-boxed, read-only access to a tenant workspace. The Org Admin is notified and every page view is audit-logged."
      icon={LifeBuoy}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => {
              const id = startSupportSession({ tenantId: effectiveTid, ticketRef: ticket.trim().toUpperCase(), reason: reason.trim(), durationMinutes: Number(minutes) });
              if (id) {
                close();
                toast.info('Support session started', 'Org Admin notified (in-app). You are viewing the tenant read-only.');
                navigate('/org');
              }
            }}
          >
            Start session
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!tenantId && (
          <Field label="Tenant" required>
            <Select value={tid} onChange={setTid} placeholder="Select tenant…" options={tenants.map((t) => ({ value: t.id, label: `${t.name} (${t.code}) · ${t.status.toLowerCase()}` }))} />
          </Field>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Ticket reference" required hint="Format: SUP-1234">
            <Input value={ticket} onChange={(e) => setTicket(e.target.value.toUpperCase())} placeholder="SUP-4521" className="font-mono" />
          </Field>
          <Field label="Duration">
            <Segmented ariaLabel="Duration"
              value={minutes}
              onChange={setMinutes}
              options={[
                { key: '15', label: '15 min' },
                { key: '30', label: '30 min' },
                { key: '60', label: '60 min' },
              ]}
            />
          </Field>
        </div>
        <Field label="Reason" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="What are you investigating?" />
        </Field>
        <Checkbox checked={ack} onChange={setAck} label="I will only view data needed for this ticket." description="Support sessions cannot change data or impersonate users. Access level: READ_ONLY." />
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ subscription actions */

export function changePlan(tenantId: string, planId: PlanTier, cycle: BillingCycle, applyDefaults: boolean) {
  const t = tenantById(tenantId);
  const plan = usePlatform.getState().plans.find((p) => p.id === planId);
  if (!t || !plan) return false;
  return mutatePlatform(
    (d) => {
      const x = d.tenants.find((y) => y.id === tenantId)!;
      x.planId = planId;
      x.billingCycle = cycle;
      x.enabledModules = plan.modules.filter((m) => x.enabledModules.includes(m) || !planOf(usePlatform.getState().plans, t.planId)?.modules.includes(m));
      if (applyDefaults) {
        const { maxHierarchyLevels, ...limits } = plan.defaults;
        x.limits = { ...limits };
        x.maxHierarchyLevels = Math.max(x.maxHierarchyLevels, maxHierarchyLevels);
      }
      x.updatedAt = nowISO();
    },
    { module: 'Subscriptions', action: 'plan.changed', target: t.name, tenantId, before: { plan: t.planId, cycle: t.billingCycle }, after: { plan: planId, cycle, defaultLimitsApplied: applyDefaults } },
  );
}

export function renewSubscription(tenantId: string) {
  const t = tenantById(tenantId);
  if (!t) return false;
  const base = t.subscriptionEnd > todayISO() ? t.subscriptionEnd : todayISO();
  const next = addMonths(base, t.billingCycle === 'ANNUAL' ? 12 : 1);
  return mutatePlatform(
    (d) => {
      const x = d.tenants.find((y) => y.id === tenantId)!;
      x.subscriptionEnd = next;
      x.updatedAt = nowISO();
    },
    { module: 'Subscriptions', action: 'subscription.renewed', target: t.name, tenantId, before: { subscriptionEnd: t.subscriptionEnd }, after: { subscriptionEnd: next } },
  );
}

export function extendTrial(tenantId: string, days: number) {
  const t = tenantById(tenantId);
  if (!t || t.status !== 'TRIAL') return false;
  const base = t.trialEndsAt && t.trialEndsAt > todayISO() ? t.trialEndsAt : todayISO();
  const next = addDays(base, days);
  return mutatePlatform(
    (d) => {
      const x = d.tenants.find((y) => y.id === tenantId)!;
      x.trialEndsAt = next;
      x.subscriptionEnd = next;
      x.updatedAt = nowISO();
    },
    { module: 'Subscriptions', action: 'trial.extended', target: t.name, tenantId, before: { trialEndsAt: t.trialEndsAt }, after: { trialEndsAt: next } },
  );
}

export function recordPayment(tenantId: string, paymentId: string, method: 'BANK_TRANSFER' | 'UPI' | 'CHEQUE') {
  const t = tenantById(tenantId);
  const p = t?.payments.find((x) => x.id === paymentId);
  if (!t || !p) return false;
  return mutatePlatform(
    (d) => {
      const x = d.tenants.find((y) => y.id === tenantId)!.payments.find((y) => y.id === paymentId)!;
      x.status = 'PAID';
      x.paidOn = todayISO();
      x.method = method;
      x.reference = `SIM-${Math.floor(100000 + Math.random() * 899999)}`;
    },
    { module: 'Subscriptions', action: 'payment.recorded', target: `${p.invoiceNo} · ${t.name}`, tenantId, before: { status: p.status }, after: { status: 'PAID', method, amount: p.amount } },
  );
}

export function ChangePlanDialog({ tenant, onClose }: { tenant: Tenant | null; onClose: () => void }) {
  const plans = usePlatform((s) => s.plans);
  const [planId, setPlanId] = useState<PlanTier | ''>('');
  const [cycle, setCycle] = useState<BillingCycle | ''>('');
  const [apply, setApply] = useState(true);
  const pid = (planId || tenant?.planId) as PlanTier | undefined;
  const cyc = (cycle || tenant?.billingCycle) as BillingCycle | undefined;
  const plan = plans.find((p) => p.id === pid);
  const removed = useMemo(() => (tenant && plan ? tenant.enabledModules.filter((m) => !plan.modules.includes(m)) : []), [tenant, plan]);
  const close = () => {
    setPlanId('');
    setCycle('');
    onClose();
  };
  const preview = tenant && plan ? (cyc === 'ANNUAL' ? (plan.priceAnnual * Math.max(1, tenant.usage.activeUsers)) / 12 : plan.priceMonthly * Math.max(1, tenant.usage.activeUsers)) : 0;
  return (
    <Dialog
      open={Boolean(tenant)}
      onClose={close}
      title={`Change plan · ${tenant?.name ?? ''}`}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!tenant || !pid || !cyc || (pid === tenant.planId && cyc === tenant.billingCycle)}
            onClick={() => {
              if (tenant && pid && cyc && changePlan(tenant.id, pid, cyc, apply)) {
                toast.success('Plan updated', `${tenant.name} is now on ${plan?.name} (${cyc.toLowerCase()}).`);
                close();
              }
            }}
          >
            Apply change
          </Button>
        </>
      }
    >
      {tenant && (
        <div className="space-y-3">
          <Field label="Plan">
            <Select value={pid ?? ''} onChange={(v) => setPlanId(v as PlanTier)} options={plans.filter((p) => p.isActive || p.id === tenant.planId).map((p) => ({ value: p.id, label: `${p.name} — ${fmtMoney(p.priceMonthly)}/user/month` }))} />
          </Field>
          <Field label="Billing cycle">
            <Segmented ariaLabel="Billing cycle"
              value={cyc ?? 'MONTHLY'}
              onChange={(v) => setCycle(v)}
              options={[
                { key: 'MONTHLY', label: 'Monthly' },
                { key: 'ANNUAL', label: 'Annual' },
              ]}
            />
          </Field>
          <Checkbox checked={apply} onChange={setApply} label="Apply the plan's default limits" description="Users, storage, API calls, entity/workflow caps. Hierarchy depth is never reduced automatically." />
          {removed.length > 0 && (
            <Callout tone="warning" title="Modules not included in the new plan will be switched off">
              {removed.map((m) => MODULE_LABEL[m as ModuleKey]).join(', ')}. Disabling a module hides it; data is retained.
            </Callout>
          )}
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-ink-2">
            Estimated recurring charge: <span className="font-semibold text-ink tabular">{fmtMoney(preview)}</span> / month for {tenant.usage.activeUsers} active users <span className="text-ink-3">(illustrative prices)</span>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/* ------------------------------------------------------------------ presentational */

export function TenantLogo({ tenant, size = 'md' }: { tenant: Pick<Tenant, 'branding'>; size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'sm' ? 'h-7 w-7 text-[11px]' : size === 'lg' ? 'h-11 w-11 text-base' : 'h-8 w-8 text-xs';
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-lg font-bold text-white', dims)} style={{ background: tenant.branding.primary }}>
      {tenant.branding.logoText}
    </span>
  );
}

export function TenantCell({ tenant, sub }: { tenant: Tenant; sub?: React.ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <TenantLogo tenant={tenant} size="sm" />
      <span className="min-w-0">
        <span className="block truncate text-[13px] leading-5 font-medium text-ink">{tenant.name}</span>
        <span className="block truncate font-mono text-[11px] leading-4 text-ink-3">{sub ?? tenant.code}</span>
      </span>
    </span>
  );
}

export function SimNote({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-3">
      <SimulatedBadge />
      {children}
    </span>
  );
}

/** Tenants whose workspace can be opened (archived tenants need a support session). */
export function openOrgPortal(tenantId: string, navigate: (to: string) => void) {
  switchTenant(tenantId);
  navigate('/org');
}
