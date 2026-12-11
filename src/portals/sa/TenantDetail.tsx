import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  CalendarPlus, ChevronDown, CircleCheck, CreditCard, ExternalLink, FileText, LifeBuoy, MailCheck, Network, Palette, RefreshCw, Send,
} from 'lucide-react';
import type { AuditEntry, ModuleKey, PaymentRecord, TreeKey } from '@/types';
import { cn } from '@/lib/utils';
import { addDays, daysBetween, fmtDate, fmtDateTime, nowISO, relativeTime, todayISO } from '@/lib/time';
import { fmtMoney, fmtNumber, humanize } from '@/lib/format';
import { activeLevels, levelUsage } from '@/lib/hierarchy';
import { orgAdmins } from '@/lib/rbac';
import { MODULE_LABEL } from '@/data/plans';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { useWorkspace } from '@/store/workspaces';
import { toast } from '@/store/toast';
import {
  Badge, Button, Callout, Card, CardHeader, DataTable, EmptyState, KeyValue, Menu, MultiSelect, PageHeader, Panel, QuotaMeter, SimulatedBadge, StatCard,
  StatusBadge, Switch, Tabs, Timeline, type Column,
} from '@/components/ui';
import { PersonCell } from '@/components/domain/Common';
import { BrandPreview } from '@/features/sa/BrandPreview';
import { TREE_TITLE } from '@/features/sa/QuotaEditor';
import {
  ADD_ONS, ChangePlanDialog, STATUS_HELP, STATUS_ORDER, StartSupportDialog, StatusChangeDialog, TenantLogo, TRANSITIONS, estimateMrr, extendTrial, openOrgPortal,
  recordPayment, renewSubscription,
} from '@/features/sa/shared';
import type { TenantStatus } from '@/types';

type TabKey = 'overview' | 'lifecycle' | 'quotas' | 'subscription' | 'modules' | 'branding' | 'admins' | 'audit';

export default function TenantDetailPage() {
  const { tenantId = '' } = useParams();
  const tenant = usePlatform((s) => s.tenants.find((t) => t.id === tenantId));
  if (!tenant) {
    return <EmptyState title="Tenant not found" description="It may have been removed from this browser's demo data." action={<Link to="/sa/tenants" className="text-sm font-medium text-brand-700 hover:underline">Back to organizations</Link>} />;
  }
  return <TenantDetail tenantId={tenantId} />;
}

function TenantDetail({ tenantId }: { tenantId: string }) {
  const tenant = usePlatform((s) => s.tenants.find((t) => t.id === tenantId))!;
  const plans = usePlatform((s) => s.plans);
  const blueprints = usePlatform((s) => s.blueprints);
  const audit = usePlatform((s) => s.audit);
  const ws = useWorkspace(tenantId);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') ?? 'overview') as TabKey;
  const [statusTo, setStatusTo] = useState<TenantStatus | null>(null);
  const [support, setSupport] = useState(false);
  const [planDlg, setPlanDlg] = useState(false);
  const plan = plans.find((p) => p.id === tenant.planId);
  const blueprint = blueprints.find((b) => b.code === tenant.blueprintCode);
  const archived = tenant.status === 'ARCHIVED';

  const wsStats = useMemo(() => {
    const custom = ws.entities.filter((e) => !e.isSystem);
    return {
      employees: ws.employees.filter((e) => e.status === 'ACTIVE').length,
      invited: ws.employees.filter((e) => e.status === 'INVITED').length,
      roles: ws.roles.filter((r) => r.isActive).length,
      orgLevels: activeLevels(ws, 'ORG_REPORTING').length,
      terrLevels: activeLevels(ws, 'TERRITORY').length,
      nodes: ws.nodes.filter((n) => n.isActive).length,
      customers: ws.customers.length,
      entities: custom.length,
      forms: ws.forms.length,
      workflows: ws.workflows.filter((w) => !w.isCore).length,
      rules: ws.approvalRules.length,
      devices: ws.devices.filter((d) => d.status === 'ACTIVE').length,
    };
  }, [ws]);

  const tenantAudit = useMemo(() => audit.filter((a) => a.tenantId === tenantId), [audit, tenantId]);

  const tabs = [
    { key: 'overview' as const, label: 'Overview' },
    { key: 'lifecycle' as const, label: 'Lifecycle' },
    { key: 'quotas' as const, label: 'Hierarchy & quotas' },
    { key: 'subscription' as const, label: 'Subscription & billing' },
    { key: 'modules' as const, label: 'Modules', count: tenant.enabledModules.length },
    { key: 'branding' as const, label: 'Branding' },
    { key: 'admins' as const, label: 'Org admins' },
    { key: 'audit' as const, label: 'Audit', count: tenantAudit.length },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Organizations', to: '/sa/tenants' }, { label: tenant.name }]}
        title={
          <span className="flex items-center gap-2.5">
            <TenantLogo tenant={tenant} />
            {tenant.name}
          </span>
        }
        badge={<StatusBadge status={tenant.status} />}
        description={
          <>
            <span className="font-mono">{tenant.code}</span> · {tenant.industry} · {plan?.name ?? tenant.planId} ({tenant.billingCycle.toLowerCase()}) · onboarded {fmtDate(tenant.createdAt)}
          </>
        }
        actions={
          <>
            <Button icon={LifeBuoy} onClick={() => setSupport(true)}>
              Support session
            </Button>
            <Button icon={ExternalLink} disabled={archived} title={archived ? 'Archived tenants can only be viewed through a support session' : undefined} onClick={() => openOrgPortal(tenant.id, navigate)}>
              Open org portal
            </Button>
            {TRANSITIONS[tenant.status].length > 0 && (
              <Menu
                items={TRANSITIONS[tenant.status].map((tr) => ({ label: tr.label, icon: tr.icon, danger: tr.danger, onClick: () => setStatusTo(tr.to) }))}
                trigger={(p) => (
                  <Button variant="primary" iconRight={ChevronDown} {...p}>
                    Change status
                  </Button>
                )}
              />
            )}
          </>
        }
      />
      {archived && (
        <Callout tone="neutral" className="mb-4" title="Archived tenant">
          Users cannot sign in and configuration is frozen. Data is retained read-only and can be inspected through a time-boxed support session.
        </Callout>
      )}
      <Tabs items={tabs} value={tab} onChange={(k) => setParams(k === 'overview' ? {} : { tab: k })} className="mb-4" />

      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Licences in use" value={`${tenant.usage.activeUsers} / ${tenant.limits.maxUsers ?? '∞'}`} footer={tenant.limits.maxUsers ? <QuotaMeter used={tenant.usage.activeUsers} limit={tenant.limits.maxUsers} /> : undefined} />
            <StatCard label="Storage" value={`${tenant.usage.storageGb} GB`} hint={`of ${tenant.limits.storageGb} GB`} footer={<QuotaMeter used={Math.round(tenant.usage.storageGb)} limit={tenant.limits.storageGb} />} />
            <StatCard label="API calls this month" value={fmtNumber(tenant.usage.apiCalls)} hint={tenant.limits.apiCallsPerMonth ? `of ${fmtNumber(tenant.limits.apiCallsPerMonth)}` : 'API not in plan'} footer={tenant.limits.apiCallsPerMonth ? <QuotaMeter used={tenant.usage.apiCalls} limit={tenant.limits.apiCallsPerMonth} /> : undefined} />
            <StatCard label="Config version" value={`v${tenant.configVersion}`} hint={`Updated ${relativeTime(tenant.updatedAt)}`} />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Workspace snapshot" description="Live configuration of the tenant's isolated workspace" />
              <KeyValue
                cols={4}
                items={[
                  { label: 'Active employees', value: `${wsStats.employees}${wsStats.invited ? ` (+${wsStats.invited} invited)` : ''}` },
                  { label: 'Roles', value: wsStats.roles },
                  { label: 'Hierarchy levels', value: `${wsStats.orgLevels} reporting · ${wsStats.terrLevels} territory` },
                  { label: 'Hierarchy nodes', value: wsStats.nodes },
                  { label: 'Customers', value: fmtNumber(wsStats.customers) },
                  { label: 'Custom entities', value: `${wsStats.entities} / ${tenant.limits.maxEntities ?? '∞'}` },
                  { label: 'Forms', value: wsStats.forms },
                  { label: 'Custom workflows', value: `${wsStats.workflows} / ${tenant.limits.maxWorkflows ?? '∞'}` },
                  { label: 'Approval rules', value: wsStats.rules },
                  { label: 'Active devices', value: wsStats.devices },
                  { label: 'Webhook calls', value: fmtNumber(tenant.usage.webhookCalls) },
                  { label: 'Est. MRR', value: fmtMoney(estimateMrr(tenant, plans)) },
                ]}
              />
            </Card>
            <Card>
              <CardHeader title="Profile" />
              <KeyValue
                cols={1}
                items={[
                  { label: 'Legal name', value: tenant.legalName },
                  { label: 'Blueprint', value: blueprint ? `${blueprint.name} (current v${blueprint.version})` : 'Blank configuration' },
                  { label: 'Country · timezone · currency', value: `${tenant.country} · ${tenant.timezone} · ${tenant.currency}` },
                  { label: 'Org Admin', value: <PersonCell name={tenant.orgAdmin.name} sub={tenant.orgAdmin.email} /> },
                  { label: 'Web address', value: <span className="font-mono text-xs">{tenant.branding.customDomain ?? `${tenant.code.toLowerCase()}.beatplan.sumago.example`}</span> },
                ]}
              />
            </Card>
          </div>
        </div>
      )}

      {tab === 'lifecycle' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader title="Lifecycle" description="Allowed transitions depend on the current status; each one needs a reason and is audit-logged." />
            <div className="mb-4 flex flex-wrap items-center gap-1.5">
              {STATUS_ORDER.map((s, i) => (
                <span key={s} className="flex items-center gap-1.5">
                  <span className={cn('rounded-md px-2 py-1 text-xs font-medium', s === tenant.status ? 'bg-brand-600 text-white' : 'bg-slate-100 text-ink-3')}>{humanize(s)}</span>
                  {i < STATUS_ORDER.length - 1 && <span className="text-ink-4">›</span>}
                </span>
              ))}
            </div>
            <p className="mb-4 text-[13px] text-ink-2">{STATUS_HELP[tenant.status]}</p>
            {TRANSITIONS[tenant.status].length === 0 ? (
              <p className="text-[13px] text-ink-3">Archived is a terminal state. No further transitions are available.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TRANSITIONS[tenant.status].map((tr) => (
                  <button key={tr.to} type="button" onClick={() => setStatusTo(tr.to)} className={cn('flex items-start gap-3 rounded-lg border p-3 text-left hover:bg-slate-50', tr.danger ? 'border-red-200' : 'border-line')}>
                    <tr.icon size={16} className={cn('mt-0.5 shrink-0', tr.danger ? 'text-red-600' : 'text-brand-700')} />
                    <span>
                      <span className="block text-[13px] font-medium">{tr.label}</span>
                      <span className="block text-xs text-ink-3">{tr.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Status history" />
            <Timeline
              items={[...tenant.statusHistory].reverse().map((h, i) => ({
                id: String(i),
                title: (
                  <span className="flex items-center gap-2">
                    <StatusBadge status={h.status} />
                    <span className="text-xs text-ink-3">{fmtDateTime(h.at)}</span>
                  </span>
                ),
                meta: h.by,
                body: h.reason,
              }))}
            />
          </Card>
        </div>
      )}

      {tab === 'quotas' && (
        <Panel
          title="Hierarchy & user quotas"
          description={`Max ${tenant.maxHierarchyLevels} levels per tree. The tenant's hierarchy engine enforces these limits on every add, move and assignment.`}
          actions={
            <Button size="sm" variant="primary" icon={Network} disabled={archived} onClick={() => navigate(`/sa/quotas?tenant=${tenant.id}`)}>
              Edit quotas
            </Button>
          }
        >
          {(['ORG_REPORTING', 'TERRITORY'] as TreeKey[]).map((tree) => {
            const usage = levelUsage(ws, tenant, tree);
            return (
              <div key={tree} className="border-b border-line last:border-0">
                <div className="px-4 pt-3 text-[13px] font-semibold">{TREE_TITLE[tree]}</div>
                <div className="overflow-x-auto px-1 pb-2">
                  <table className="w-full min-w-[620px] text-left text-[13px]">
                    <thead>
                      <tr className="text-xs text-ink-3">
                        <th className="px-3 py-2 font-medium">Level</th>
                        <th className="px-3 py-2 font-medium">Users in level</th>
                        <th className="px-3 py-2 font-medium">Users per node</th>
                        <th className="px-3 py-2 font-medium">Child nodes per parent</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: Math.max(tenant.maxHierarchyLevels, usage.length) }, (_, i) => {
                        const lu = usage[i];
                        const q = tenant.quotas.find((x) => x.treeKey === tree && x.levelNo === i + 1);
                        return (
                          <tr key={i} className="border-t border-line">
                            <td className="px-3 py-2">
                              L{i + 1} <span className="text-ink-3">{lu?.level.levelName ?? '— available'}</span>
                            </td>
                            <td className="px-3 py-2">{lu ? <QuotaMeter used={lu.userCount} limit={q?.maxUsersInLevel ?? null} className="max-w-[170px]" /> : <span className="text-xs text-ink-3">{q?.maxUsersInLevel ?? '∞'}</span>}</td>
                            <td className="px-3 py-2">{lu ? <QuotaMeter used={lu.maxUsersOnNode} limit={q?.maxUsersPerNode ?? null} className="max-w-[170px]" /> : <span className="text-xs text-ink-3">{q?.maxUsersPerNode ?? '∞'}</span>}</td>
                            <td className="px-3 py-2">{lu ? <QuotaMeter used={lu.maxChildrenOnNode} limit={q?.maxChildNodes ?? null} className="max-w-[170px]" /> : <span className="text-xs text-ink-3">{q?.maxChildNodes ?? '∞'}</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </Panel>
      )}

      {tab === 'subscription' && <SubscriptionTab tenantId={tenantId} onChangePlan={() => setPlanDlg(true)} />}

      {tab === 'modules' && (
        <Panel title="Modules" description={`Capabilities available on the ${plan?.name ?? ''} plan. Switching a module off hides it for the tenant; data is never deleted.`}>
          <ul className="divide-y divide-line">
            {(Object.keys(MODULE_LABEL) as ModuleKey[]).map((m) => {
              const inPlan = plan?.modules.includes(m) ?? false;
              const on = tenant.enabledModules.includes(m);
              return (
                <li key={m} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium">{MODULE_LABEL[m]}</div>
                    <div className="font-mono text-[11px] text-ink-4">{m}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    {!inPlan && <Badge tone="neutral">Not in plan</Badge>}
                    {m === 'CORE_USERS' && <Badge tone="blue">Always on</Badge>}
                    <Switch
                      checked={on}
                      disabled={!inPlan || archived || m === 'CORE_USERS'}
                      onChange={(v) =>
                        mutatePlatform(
                          (d) => {
                            const t = d.tenants.find((x) => x.id === tenantId)!;
                            t.enabledModules = v ? [...t.enabledModules, m] : t.enabledModules.filter((x) => x !== m);
                            t.updatedAt = nowISO();
                          },
                          { module: 'Modules', action: v ? 'module.enabled' : 'module.disabled', target: `${tenant.name} · ${MODULE_LABEL[m]}`, tenantId, before: { enabled: on }, after: { enabled: v } },
                        ) && toast.success(`${MODULE_LABEL[m]} ${v ? 'enabled' : 'disabled'}`)
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      {tab === 'branding' && (
        <Card>
          <CardHeader
            title="White-label branding"
            description="Applied to the web portals and, at runtime after org-code entry, to the single white-label mobile app."
            icon={Palette}
            actions={
              <Button size="sm" disabled={archived} onClick={() => navigate(`/sa/branding?tenant=${tenant.id}`)}>
                Edit branding
              </Button>
            }
          />
          <BrandPreview branding={tenant.branding} tenantName={tenant.name} orgCode={tenant.code} />
          <KeyValue
            className="mt-4"
            cols={4}
            items={[
              { label: 'App name', value: tenant.branding.appName },
              { label: 'Colours', value: <span className="font-mono text-xs">{tenant.branding.primary} / {tenant.branding.secondary}</span> },
              { label: 'Custom domain', value: tenant.branding.customDomain ?? '—' },
              { label: 'Email from · SMS sender', value: `${tenant.branding.emailFromName ?? '—'} · ${tenant.branding.smsSenderId ?? '—'}` },
            ]}
          />
        </Card>
      )}

      {tab === 'admins' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="First Org Admin (onboarding invite)" actions={<SimulatedBadge />} />
            <PersonCell name={tenant.orgAdmin.name} sub={`${tenant.orgAdmin.email} · ${tenant.orgAdmin.mobile}`} size="md" />
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
              {tenant.orgAdmin.accepted ? <Badge tone="green">Invitation accepted</Badge> : <Badge tone="amber">Invitation pending</Badge>}
              <span className="text-xs text-ink-3">Invited {fmtDateTime(tenant.orgAdmin.invitedAt)}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                size="sm"
                icon={Send}
                disabled={archived}
                onClick={() =>
                  mutatePlatform(
                    (d) => {
                      d.tenants.find((x) => x.id === tenantId)!.orgAdmin.invitedAt = nowISO();
                    },
                    { module: 'Tenant onboarding', action: 'org_admin.invite_resent', target: `${tenant.name} · ${tenant.orgAdmin.email}`, tenantId },
                  ) && toast.info('Invitation re-sent (simulated)', `Email to ${tenant.orgAdmin.email} and SMS to ${tenant.orgAdmin.mobile}.`)
                }
              >
                Resend invitation
              </Button>
              {!tenant.orgAdmin.accepted && (
                <Button
                  size="sm"
                  icon={MailCheck}
                  onClick={() =>
                    mutatePlatform(
                      (d) => {
                        d.tenants.find((x) => x.id === tenantId)!.orgAdmin.accepted = true;
                      },
                      { module: 'Tenant onboarding', action: 'org_admin.invite_accepted', target: `${tenant.name} · ${tenant.orgAdmin.email}`, tenantId },
                    )
                  }
                >
                  Simulate acceptance
                </Button>
              )}
            </div>
          </Card>
          <Panel title="Users with the Org Admin role" description="From the tenant workspace">
            {orgAdmins(ws).length === 0 ? (
              <EmptyState title="No active Org Admins" compact />
            ) : (
              <ul className="divide-y divide-line">
                {orgAdmins(ws).map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <PersonCell name={e.fullName} sub={e.email} />
                    <span className="text-xs text-ink-3">{e.employeeCode}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}

      {tab === 'audit' && <TenantAudit rows={tenantAudit} />}

      <StatusChangeDialog tenant={statusTo ? tenant : null} to={statusTo} onClose={() => setStatusTo(null)} />
      <StartSupportDialog open={support} tenantId={tenant.id} onClose={() => setSupport(false)} />
      <ChangePlanDialog tenant={planDlg ? tenant : null} onClose={() => setPlanDlg(false)} />
    </>
  );
}

function SubscriptionTab({ tenantId, onChangePlan }: { tenantId: string; onChangePlan: () => void }) {
  const tenant = usePlatform((s) => s.tenants.find((t) => t.id === tenantId))!;
  const plans = usePlatform((s) => s.plans);
  const plan = plans.find((p) => p.id === tenant.planId);
  const archived = tenant.status === 'ARCHIVED';
  const [addOns, setAddOns] = useState<string[]>(tenant.addOns);
  const today = todayISO();
  const daysLeft = daysBetween(today, tenant.status === 'TRIAL' ? tenant.trialEndsAt ?? today : tenant.subscriptionEnd);

  const cols: Column<PaymentRecord>[] = [
    { key: 'invoiceNo', header: 'Invoice', cell: (p) => <span className="font-mono text-xs">{p.invoiceNo}</span> },
    { key: 'period', header: 'Period' },
    { key: 'amount', header: 'Amount', align: 'right', cell: (p) => fmtMoney(p.amount), sortValue: (p) => p.amount },
    { key: 'dueOn', header: 'Due', cell: (p) => fmtDate(p.dueOn) },
    { key: 'paidOn', header: 'Paid', cell: (p) => (p.paidOn ? `${fmtDate(p.paidOn)} · ${humanize(p.method)}` : '—'), hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (p) =>
        p.status !== 'PAID' && !archived ? (
          <Menu
            items={(['BANK_TRANSFER', 'UPI', 'CHEQUE'] as const).map((m) => ({ label: `Record ${humanize(m)} payment`, icon: CreditCard, onClick: () => recordPayment(tenantId, p.id, m) && toast.success('Payment recorded (simulated)', `${p.invoiceNo} marked paid.`) }))}
            trigger={(t) => (
              <Button size="xs" {...t}>
                Mark paid
              </Button>
            )}
          />
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Subscription"
            actions={
              <>
                <Button size="sm" icon={RefreshCw} disabled={archived || tenant.status === 'TRIAL'} onClick={() => renewSubscription(tenantId) && toast.success('Subscription renewed', 'Next period added.')}>
                  Renew
                </Button>
                {tenant.status === 'TRIAL' && (
                  <Menu
                    items={[7, 14, 30].map((d) => ({ label: `Extend by ${d} days`, icon: CalendarPlus, onClick: () => extendTrial(tenantId, d) && toast.success(`Trial extended by ${d} days`) }))}
                    trigger={(p) => (
                      <Button size="sm" icon={CalendarPlus} {...p}>
                        Extend trial
                      </Button>
                    )}
                  />
                )}
                <Button size="sm" variant="primary" disabled={archived} onClick={onChangePlan}>
                  Change plan
                </Button>
              </>
            }
          />
          <KeyValue
            cols={3}
            items={[
              { label: 'Plan', value: plan ? `${plan.name} · ${plan.segment}` : tenant.planId },
              { label: 'Billing cycle', value: humanize(tenant.billingCycle) },
              { label: 'Price (illustrative)', value: plan ? `${fmtMoney(tenant.billingCycle === 'ANNUAL' ? plan.priceAnnual : plan.priceMonthly)} / user / ${tenant.billingCycle === 'ANNUAL' ? 'year' : 'month'}` : '—' },
              { label: 'Period', value: `${fmtDate(tenant.subscriptionStart)} → ${fmtDate(tenant.subscriptionEnd)}` },
              { label: tenant.status === 'TRIAL' ? 'Trial ends' : 'Renews / ends', value: <span className={daysLeft < 0 ? 'text-red-700' : daysLeft <= 15 ? 'text-amber-700' : undefined}>{fmtDate(tenant.status === 'TRIAL' ? tenant.trialEndsAt : tenant.subscriptionEnd)} ({daysLeft < 0 ? `${-daysLeft} days ago` : `in ${daysLeft} days`})</span> },
              { label: 'Est. MRR', value: fmtMoney(estimateMrr(tenant, plans)) },
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Add-ons" />
          <MultiSelect value={addOns} onChange={setAddOns} options={ADD_ONS.map((a) => ({ value: a, label: a }))} placeholder="No add-ons" />
          <Button
            size="sm"
            className="mt-3"
            disabled={archived || JSON.stringify(addOns) === JSON.stringify(tenant.addOns)}
            onClick={() =>
              mutatePlatform(
                (d) => {
                  d.tenants.find((x) => x.id === tenantId)!.addOns = addOns;
                },
                { module: 'Subscriptions', action: 'addons.updated', target: tenant.name, tenantId, before: { addOns: tenant.addOns }, after: { addOns } },
              ) && toast.success('Add-ons updated')
            }
          >
            Save add-ons
          </Button>
        </Card>
      </div>
      <Panel
        title="Invoices & payments"
        description="Payment gateway integration is out of scope — payments are recorded manually (simulated)."
        actions={
          <Button
            size="sm"
            icon={FileText}
            disabled={archived || tenant.status === 'TRIAL'}
            onClick={() => {
              const due = addDays(tenant.subscriptionEnd, -5);
              const period = tenant.subscriptionEnd.slice(0, 7);
              const exists = tenant.payments.some((p) => p.period === period);
              if (exists) return toast.info('Invoice already issued for this period');
              const amount = (tenant.billingCycle === 'ANNUAL' ? plan?.priceAnnual ?? 0 : plan?.priceMonthly ?? 0) * Math.max(1, tenant.usage.activeUsers);
              mutatePlatform(
                (d) => {
                  d.tenants.find((x) => x.id === tenantId)!.payments.unshift({ id: `pay_${Date.now().toString(36)}`, invoiceNo: `INV-${period.slice(0, 4)}-${String(Math.floor(Math.random() * 9000) + 1000)}`, period, amount, currency: 'INR', dueOn: due < today ? today : due, status: 'DUE' });
                },
                { module: 'Subscriptions', action: 'invoice.generated', target: tenant.name, tenantId, after: { period, amount } },
              ) && toast.success('Invoice generated (simulated)');
            }}
          >
            Generate next invoice
          </Button>
        }
      >
        <DataTable rows={tenant.payments} columns={cols} rowKey={(p) => p.id} emptyTitle={tenant.status === 'TRIAL' ? 'No invoices during the trial' : 'No invoices yet'} />
      </Panel>
    </div>
  );
}

function TenantAudit({ rows }: { rows: AuditEntry[] }) {
  const cols: Column<AuditEntry>[] = [
    { key: 'at', header: 'When', cell: (a) => <span className="whitespace-nowrap">{fmtDateTime(a.at)}</span>, sortValue: (a) => a.at },
    { key: 'actorName', header: 'Actor' },
    { key: 'action', header: 'Action', cell: (a) => <span className="font-mono text-xs">{a.action}</span> },
    { key: 'target', header: 'Target' },
    { key: 'reason', header: 'Reason', cell: (a) => <span className="text-ink-2">{a.reason ?? '—'}</span>, hideBelow: 'lg' },
  ];
  return (
    <Panel title="Platform actions on this tenant" description="Immutable — entries can't be edited or deleted." actions={<CircleCheck size={15} className="text-emerald-600" />}>
      <DataTable rows={rows} columns={cols} rowKey={(a) => a.id} initialSort={{ key: 'at', dir: 'desc' }} emptyTitle="No platform actions recorded for this tenant" />
    </Panel>
  );
}
