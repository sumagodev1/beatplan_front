import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { AlertTriangle, Building2, CalendarClock, IndianRupee, Layers, ReceiptText, ScrollText, Sparkles, Users } from 'lucide-react';
import type { TenantStatus } from '@/types';
import { addDays, addMonths, daysBetween, fmtDate, fmtMonth, relativeTime, startOfMonth, todayISO } from '@/lib/time';
import { fmtMoney, fmtMoneyCompact, fmtNumber } from '@/lib/format';
import { usePlatform } from '@/store/platform';
import { BarChartX, ChartCard, DonutChart, LineChartX, STATE_COLORS } from '@/components/charts';
import { Badge, Button, PageHeader, Panel, StatCard, StatusBadge } from '@/components/ui';
import { estimateMrr, TenantCell } from '@/features/sa/shared';

const STATUS_COLOR: Record<TenantStatus, string> = {
  ACTIVE: STATE_COLORS.good,
  TRIAL: STATE_COLORS.info,
  SUSPENDED: STATE_COLORS.critical,
  EXPIRED: STATE_COLORS.warning,
  ARCHIVED: STATE_COLORS.neutral,
};

export default function SaDashboardPage() {
  const { tenants, plans, audit, settings } = usePlatform();
  const navigate = useNavigate();
  const today = todayISO();

  const stats = useMemo(() => {
    const live = tenants.filter((t) => t.status !== 'ARCHIVED');
    const byStatus = Object.fromEntries((['TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'ARCHIVED'] as TenantStatus[]).map((s) => [s, tenants.filter((t) => t.status === s).length])) as Record<TenantStatus, number>;
    const mrr = tenants.reduce((a, t) => a + estimateMrr(t, plans), 0);
    const activeUsers = live.reduce((a, t) => a + t.usage.activeUsers, 0);
    const trialsSoon = tenants.filter((t) => t.status === 'TRIAL' && t.trialEndsAt && daysBetween(today, t.trialEndsAt) <= 7);
    const overdue = tenants.flatMap((t) => t.payments.filter((p) => p.status === 'OVERDUE').map((p) => ({ t, p })));
    const threshold = settings.alerts.usageThresholdPct;
    const usageAlerts = live.filter((t) => t.limits.maxUsers && (t.usage.activeUsers / t.limits.maxUsers) * 100 >= threshold);
    const renewals = tenants.filter((t) => t.status === 'ACTIVE' && daysBetween(today, t.subscriptionEnd) <= Math.max(...settings.alerts.expiryReminderDays) && daysBetween(today, t.subscriptionEnd) >= 0);
    return { live, byStatus, mrr, activeUsers, trialsSoon, overdue, usageAlerts, renewals, threshold };
  }, [tenants, plans, settings, today]);

  const growth = useMemo(() => {
    const out: { month: string; tenants: number }[] = [];
    let m = startOfMonth(addMonths(today, -11));
    for (let i = 0; i < 12; i++) {
      const end = addDays(addMonths(m, 1), -1);
      out.push({ month: m.slice(0, 7), tenants: tenants.filter((t) => t.createdAt.slice(0, 10) <= end && !(t.status === 'ARCHIVED' && (t.statusHistory.at(-1)?.at.slice(0, 10) ?? '9999') <= end)).length });
      m = addMonths(m, 1);
    }
    return out;
  }, [tenants, today]);

  const byPlan = useMemo(() => plans.map((p) => ({ plan: p.name, tenants: tenants.filter((t) => t.planId === p.id && t.status !== 'ARCHIVED').length, mrr: Math.round(tenants.filter((t) => t.planId === p.id).reduce((a, t) => a + estimateMrr(t, plans), 0)) })), [plans, tenants]);
  const byIndustry = useMemo(() => {
    const m = new Map<string, number>();
    tenants.filter((t) => t.status !== 'ARCHIVED').forEach((t) => m.set(t.industry, (m.get(t.industry) ?? 0) + 1));
    return [...m.entries()].map(([industry, count]) => ({ industry, count })).sort((a, b) => b.count - a.count);
  }, [tenants]);

  const donut = (['ACTIVE', 'TRIAL', 'SUSPENDED', 'EXPIRED', 'ARCHIVED'] as TenantStatus[]).map((s) => ({ key: s, label: s.charAt(0) + s.slice(1).toLowerCase(), value: stats.byStatus[s], color: STATUS_COLOR[s] }));
  const overdueAmt = stats.overdue.reduce((a, x) => a + x.p.amount, 0);

  const attention = [
    ...stats.overdue.map(({ t, p }) => ({ id: p.id, tenant: t, tone: 'red' as const, title: `Invoice ${p.invoiceNo} overdue`, meta: `${fmtMoney(p.amount)} · due ${fmtDate(p.dueOn)}` })),
    ...stats.trialsSoon.map((t) => ({ id: 'tr' + t.id, tenant: t, tone: 'sky' as const, title: `Trial ends ${daysBetween(today, t.trialEndsAt!) <= 0 ? 'today' : `in ${daysBetween(today, t.trialEndsAt!)} days`}`, meta: `${t.planId.toLowerCase()} plan · ${t.usage.activeUsers} users` })),
    ...stats.usageAlerts.map((t) => ({ id: 'us' + t.id, tenant: t, tone: 'amber' as const, title: `${Math.round((t.usage.activeUsers / (t.limits.maxUsers ?? 1)) * 100)}% of user licences used`, meta: `${t.usage.activeUsers} / ${t.limits.maxUsers} users (threshold ${stats.threshold}%)` })),
    ...stats.renewals.map((t) => ({ id: 'rn' + t.id, tenant: t, tone: 'neutral' as const, title: `Renewal due ${fmtDate(t.subscriptionEnd)}`, meta: `${t.billingCycle.toLowerCase()} · ${t.planId.toLowerCase()}` })),
    ...tenants.filter((t) => t.status === 'SUSPENDED').map((t) => ({ id: 'su' + t.id, tenant: t, tone: 'red' as const, title: 'Suspended', meta: t.statusHistory.at(-1)?.reason ?? '' })),
  ];

  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Tenants, subscriptions and platform health across every organization on Sumago Beatplan."
        actions={
          <>
            <Button icon={Layers} onClick={() => navigate('/sa/blueprints')}>
              Blueprint Studio
            </Button>
            <Button variant="primary" icon={Sparkles} onClick={() => navigate('/sa/tenants/new')}>
              Onboard tenant
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Organizations" value={stats.live.length} icon={Building2} hint={`${stats.byStatus.ACTIVE} active · ${stats.byStatus.TRIAL} trial`} onClick={() => navigate('/sa/tenants')} />
        <StatCard label="Active users" value={fmtNumber(stats.activeUsers)} icon={Users} hint="Billable this month (assumption)" />
        <StatCard label="Est. MRR" value={fmtMoneyCompact(stats.mrr)} icon={IndianRupee} hint="Estimate · illustrative prices" onClick={() => navigate('/sa/subscriptions')} />
        <StatCard label="Est. ARR" value={fmtMoneyCompact(stats.mrr * 12)} icon={IndianRupee} hint="MRR × 12 (estimate)" />
        <StatCard label="Trials ending ≤ 7 days" value={stats.trialsSoon.length} icon={CalendarClock} hint={`${stats.byStatus.TRIAL} trials in total`} />
        <StatCard label="Overdue invoices" value={stats.overdue.length} icon={ReceiptText} hint={overdueAmt ? fmtMoney(overdueAmt) : 'None'} onClick={() => navigate('/sa/subscriptions?tab=invoices')} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard title="Tenants by status" description="Lifecycle distribution" table={{ columns: ['Status', 'Tenants'], rows: donut.map((d) => [d.label, d.value]) }}>
          <DonutChart data={donut} centerLabel="tenants" />
        </ChartCard>
        <ChartCard title="Tenant growth" description="Live tenants at month end, last 12 months" className="lg:col-span-2" table={{ columns: ['Month', 'Tenants'], rows: growth.map((g) => [fmtMonth(g.month), g.tenants]) }}>
          <LineChartX data={growth} xKey="month" series={[{ key: 'tenants', label: 'Tenants' }]} xFormat={(v) => fmtMonth(v)} height={200} area />
        </ChartCard>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Estimated MRR by plan" description="Active tenants only · illustrative per-user prices" table={{ columns: ['Plan', 'Tenants', 'Est. MRR (₹)'], rows: byPlan.map((p) => [p.plan, p.tenants, p.mrr]) }}>
          <BarChartX data={byPlan} xKey="plan" series={[{ key: 'mrr', label: 'Est. MRR' }]} yFormat={(v) => fmtMoneyCompact(v)} height={200} />
        </ChartCard>
        <ChartCard title="Tenants by industry" description="Blueprint applied at onboarding" table={{ columns: ['Industry', 'Tenants'], rows: byIndustry.map((r) => [r.industry, r.count]) }}>
          <BarChartX data={byIndustry} xKey="industry" series={[{ key: 'count', label: 'Tenants', color: '#257de0' }]} horizontal height={Math.max(180, byIndustry.length * 30)} barSize={16} />
        </ChartCard>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Panel title="Needs attention" description="Billing, trials and licence usage" className="lg:col-span-3" actions={<Badge tone={attention.length ? 'amber' : 'green'}>{attention.length} items</Badge>}>
          {attention.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-ink-3">Nothing needs attention right now.</p>
          ) : (
            <ul className="divide-y divide-line">
              {attention.slice(0, 9).map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => navigate(`/sa/tenants/${a.tenant.id}`)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
                    <TenantCell tenant={a.tenant} />
                    <span className="ml-auto min-w-0 text-right">
                      <span className="flex items-center justify-end gap-1.5 text-[13px] font-medium">
                        {a.tone === 'red' && <AlertTriangle size={13} className="text-red-600" />}
                        {a.title}
                      </span>
                      <span className="block truncate text-xs text-ink-3">{a.meta}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Recent platform activity"
          className="lg:col-span-2"
          actions={
            <Link to="/sa/audit" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
              <ScrollText size={13} /> Audit log
            </Link>
          }
        >
          <ul className="divide-y divide-line">
            {audit.slice(0, 8).map((a) => (
              <li key={a.id} className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-medium">{a.target}</span>
                  <span className="shrink-0 text-[11px] text-ink-4">{relativeTime(a.at)}</span>
                </div>
                <div className="truncate text-xs text-ink-3">
                  <span className="font-mono">{a.action}</span> · {a.actorName}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Tenants at a glance" className="mt-4" actions={<Button size="sm" onClick={() => navigate('/sa/tenants')}>All organizations</Button>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
                <th className="px-4 py-2 font-medium">Organization</th>
                <th className="px-3 py-2 font-medium">Industry</th>
                <th className="px-3 py-2 font-medium">Plan</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Users</th>
                <th className="px-3 py-2 text-right font-medium">Est. MRR</th>
              </tr>
            </thead>
            <tbody>
              {tenants.slice(0, 8).map((t) => (
                <tr key={t.id} onClick={() => navigate(`/sa/tenants/${t.id}`)} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <TenantCell tenant={t} />
                  </td>
                  <td className="px-3 py-2 text-ink-2">{t.industry}</td>
                  <td className="px-3 py-2">{plans.find((p) => p.id === t.planId)?.name ?? t.planId}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={t.status} />
                  </td>
                  <td className="px-3 py-2 text-right tabular">
                    {t.usage.activeUsers}
                    <span className="text-ink-4"> / {t.limits.maxUsers ?? '∞'}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular">{fmtMoney(estimateMrr(t, plans))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
