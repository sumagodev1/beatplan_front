/**
 * Super Admin → Platform dashboard (J.2 SA-2, PHASE3_CONTRACT §4 GET /platform/dashboard): organizations by status,
 * subscriptions by plan, renewals in the next 30 days, overdue payments, yesterday's metered usage.
 */
import { Link, useNavigate } from 'react-router';
import { Building2, CalendarClock, LayoutDashboard, Megaphone, ReceiptText, RefreshCw, Smartphone, Users } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { BarChartX, ChartCard, DonutChart, SERIES, STATE_COLORS } from '@/components/charts';
import { Badge, Button, DataTable, EmptyState, PageHeader, Panel, StatCard } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel, planName, rememberPlanNames } from '@/features/platform/errors';
import { Async, PaymentBadge, SubStatusBadge, WriteButton } from '@/features/platform/ui';
import { TENANT_STATUSES, type PlatformDashboard } from '@/features/platform/schemas';

const STATUS_COLOR: Record<string, string> = { ACTIVE: STATE_COLORS.good, TRIAL: STATE_COLORS.info, SUSPENDED: STATE_COLORS.critical, EXPIRED: STATE_COLORS.warning, ARCHIVED: STATE_COLORS.neutral };

export default function SaDashboardPage() {
  const dash = useAsync(() => platformApi.dashboard(), []);
  const plans = useAsync(() => platformApi.plans(), []);
  if (plans.data) rememberPlanNames(plans.data);
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        title={t('sa.dash.title')}
        icon={LayoutDashboard}
        description={dash.data ? t('sa.dash.generated', { at: fmtDateTime(dash.data.generatedAt) }) : t('sa.dash.description')}
        actions={
          <>
            <Button icon={RefreshCw} onClick={dash.reload} loading={dash.loading && Boolean(dash.data)}>
              {t('p.refresh')}
            </Button>
            <WriteButton variant="primary" onClick={() => navigate('/sa/tenants/new')}>
              {t('sa.tenants.onboard')}
            </WriteButton>
          </>
        }
      />
      <Async state={dash}>{(d) => <DashboardBody d={d} />}</Async>
    </>
  );
}

function DashboardBody({ d }: { d: PlatformDashboard }) {
  const total = Object.values(d.tenantsByStatus).reduce((a, b) => a + b, 0);
  const statuses = [...new Set([...TENANT_STATUSES, ...Object.keys(d.tenantsByStatus)])];
  const donut = statuses.map((s) => ({ key: s, label: codeLabel('p.status', s), value: d.tenantsByStatus[s] ?? 0, color: STATUS_COLOR[s] ?? STATE_COLORS.neutral }));
  const plans = [...new Set(d.subscriptionsByPlan.map((r) => r.planKey))];
  const subStatuses = [...new Set(d.subscriptionsByPlan.map((r) => r.status))];
  const byPlan = plans.map((p) => ({ plan: planName(p), ...Object.fromEntries(subStatuses.map((s) => [s, d.subscriptionsByPlan.find((r) => r.planKey === p && r.status === s)?.count ?? 0])) }));
  const builds = Object.entries(d.usage.deviceBuilds).flatMap(([platform, m]) => Object.entries(m).map(([build, n]) => ({ platform, build, n })));

  return (
    <div className="space-y-4">
      <section aria-labelledby="dash-kpis">
        <h2 id="dash-kpis" className="sr-only">
          {t('sa.dash.kpis')}
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={t('sa.dash.tenants')} value={total} icon={Building2} hint={t('sa.dash.active', { n: d.tenantsByStatus.ACTIVE ?? 0 })} />
          <StatCard label={t('sa.dash.billable')} value={d.usage.billableActiveUsers} icon={Users} hint={d.usage.date ? t('sa.dash.usageOn', { date: fmtDate(d.usage.date) }) : t('sa.dash.noUsage')} />
          <StatCard label={t('sa.dash.devices')} value={d.usage.activeDevices} icon={Smartphone} hint={t('sa.dash.activeDay', { n: d.usage.activeUsersDay })} />
          <StatCard label={t('sa.dash.overdue')} value={d.paymentsOverdue} icon={ReceiptText} hint={tn('sa.dash.maintenance', d.openMaintenanceWindows)} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title={t('sa.dash.byStatus')} table={{ columns: [t('p.col.status'), t('p.col.count')], rows: donut.map((x) => [x.label, x.value]) }}>
          {total === 0 ? <EmptyState icon={Building2} title={t('sa.dash.noTenants')} compact /> : <DonutChart data={donut} centerLabel={t('sa.dash.tenants')} centerValue={total} />}
        </ChartCard>
        <ChartCard title={t('sa.dash.byPlan')} table={{ columns: [t('p.col.plan'), ...subStatuses.map((s) => codeLabel('p.subStatus', s))], rows: byPlan.map((r) => [r.plan, ...subStatuses.map((s) => (r as Record<string, number | string>)[s])]) }}>
          {byPlan.length === 0 ? (
            <EmptyState icon={ReceiptText} title={t('sa.dash.noSubs')} compact />
          ) : (
            <BarChartX data={byPlan} xKey="plan" stacked series={subStatuses.map((s, i) => ({ key: s, label: codeLabel('p.subStatus', s), color: SERIES[i % SERIES.length] }))} />
          )}
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t('sa.dash.expiring')} description={t('sa.dash.expiringHint')} bodyClassName="p-0">
          <DataTable
            rows={d.expiringIn30Days}
            rowKey={(r) => r.tenantId}
            dense
            emptyTitle={t('sa.dash.noExpiring')}
            columns={[
              {
                key: 'name',
                header: t('p.col.org'),
                cell: (r) => (
                  <Link to={`/sa/tenants/${r.tenantId}`} className="font-medium text-brand-700 hover:underline">
                    {r.name} <span className="text-xs text-ink-3">({r.code})</span>
                  </Link>
                ),
                sortValue: (r) => r.name,
              },
              { key: 'plan', header: t('p.col.plan'), cell: (r) => planName(r.planKey), hideBelow: 'md' },
              { key: 'status', header: t('p.col.status'), cell: (r) => <SubStatusBadge status={r.status} /> },
              { key: 'end', header: t('p.col.endDate'), cell: (r) => fmtDate(r.endDate), sortValue: (r) => r.endDate },
              { key: 'auto', header: t('p.col.autoRenew'), cell: (r) => (r.autoRenew ? <Badge tone="green">{t('p.yes')}</Badge> : <Badge>{t('p.no')}</Badge>), hideBelow: 'lg' },
              { key: 'pay', header: t('p.col.payment'), cell: (r) => <PaymentBadge status={r.paymentStatus} /> },
            ]}
          />
        </Panel>
        <Panel title={t('sa.dash.builds')} bodyClassName="p-0">
          {builds.length === 0 ? (
            <EmptyState icon={Smartphone} title={t('sa.dash.noBuilds')} compact />
          ) : (
            <ul className="divide-y divide-line">
              {builds.map((b) => (
                <li key={`${b.platform}-${b.build}`} className="flex items-center justify-between px-4 py-2 text-[13px]">
                  <span>{t('sa.dash.build', { platform: codeLabel('p.platform', b.platform), build: b.build })}</span>
                  <span className="font-semibold tabular-nums">{b.n}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-3 border-t border-line px-4 py-2 text-xs">
            <Link to="/sa/subscriptions" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
              <CalendarClock size={13} aria-hidden /> {t('sa.dash.toRenewals')}
            </Link>
            <Link to="/sa/banners" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
              <Megaphone size={13} aria-hidden /> {t('sa.dash.toMaintenance')}
            </Link>
          </div>
        </Panel>
      </div>
    </div>
  );
}
