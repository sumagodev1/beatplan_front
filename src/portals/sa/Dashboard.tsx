/**
 * Super Admin → Platform dashboard (J.2 SA-2, PHASE3_CONTRACT §4 GET /platform/dashboard): organizations by status,
 * subscriptions by plan, renewals in the next 30 days, overdue payments, yesterday's metered usage — and (close-out E4)
 * users, active sessions, utilization, module adoption, recent platform activity, security alerts and force-update
 * compliance, all for the filters in the URL (period, plan, status, industry, country). A section whose field the
 * backend does not serve yet is not shown.
 */
import { usableDate } from '@/lib/dateEntry';
import { Link, useNavigate } from 'react-router';
import { Activity, Building2, CalendarClock, Gauge, KeyRound, LayoutDashboard, Megaphone, ReceiptText, RefreshCw, ShieldAlert, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { BarChartX, ChartCard, DonutChart, SERIES, STATE_COLORS } from '@/components/charts';
import { Badge, Button, DataTable, EmptyState, Field, FilterBar, PageHeader, Panel, Progress, Select, StatCard, UrlDateFilter } from '@/components/ui';
import { platformApi, type DashboardQuery } from '@/features/platform/api';
import { codeLabel, featureName, planName, rememberFeatureLabels, rememberPlanNames } from '@/features/platform/errors';
import { Async, PaymentBadge, SubStatusBadge, WriteButton, useUrlFilters } from '@/features/platform/ui';
import { TENANT_STATUSES, type PlatformDashboard } from '@/features/platform/schemas';
import { auditActionLabel, badRange } from './Audit';

const STATUS_COLOR: Record<string, string> = { ACTIVE: STATE_COLORS.good, TRIAL: STATE_COLORS.info, SUSPENDED: STATE_COLORS.critical, EXPIRED: STATE_COLORS.warning, ARCHIVED: STATE_COLORS.neutral };

const FILTER_KEYS = ['from', 'to', 'plan', 'status', 'industry', 'country'] as const;

export default function SaDashboardPage() {
  const { get, set, reset } = useUrlFilters();
  const from = usableDate(get('from'));
  const to = usableDate(get('to'));
  const q: DashboardQuery = { from: from || undefined, to: to || undefined, planKey: get('plan') || undefined, status: get('status') || undefined, industry: get('industry') || undefined, country: get('country') || undefined };
  const bad = badRange(from, to);
  const dash = useAsync(bad ? null : () => platformApi.dashboard(q), [bad, ...FILTER_KEYS.map(get)]);
  const plans = useAsync(() => platformApi.plans(), []);
  if (plans.data) rememberPlanNames(plans.data);
  const features = useAsync(() => platformApi.features(), []);
  if (features.data) rememberFeatureLabels(features.data);
  // Filter choices from the organization directory (first 100 by name).
  const orgs = useAsync(() => platformApi.tenants({ pageSize: 100, sort: 'name', order: 'asc' }), []);
  const distinct = (pick: (r: { industry: string | null; country: string }) => string | null) => [...new Set((orgs.data?.rows ?? []).map(pick).filter((x): x is string => Boolean(x)))].sort();
  const navigate = useNavigate();
  const filtered = FILTER_KEYS.some((k) => get(k));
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
      <Panel bodyClassName="p-0" className="mb-4">
        <FilterBar
          className="px-4 py-3"
          right={
            filtered ? (
              <Button size="sm" variant="ghost" onClick={() => reset()}>
                {t('p.clearFilters')}
              </Button>
            ) : undefined
          }
        >
          <Field label={t('p.from')}>
            <UrlDateFilter inputSize="sm" value={from} max={to || undefined} onChange={(v) => set('from', v)} data-testid="dash-from" />
          </Field>
          <Field label={t('p.to')} error={bad ? t('v.dateOrder') : null}>
            <UrlDateFilter inputSize="sm" value={to} min={from || undefined} onChange={(v) => set('to', v)} />
          </Field>
          <Field label={t('p.col.plan')}>
            <Select selectSize="sm" value={get('plan')} onChange={(v) => set('plan', v)} placeholder={t('sa.tenants.anyPlan')} options={(plans.data ?? []).map((p) => ({ value: p.key, label: p.name }))} className="w-36" data-testid="dash-plan" />
          </Field>
          <Field label={t('p.col.status')}>
            <Select selectSize="sm" value={get('status')} onChange={(v) => set('status', v)} placeholder={t('sa.tenants.anyStatus')} options={TENANT_STATUSES.map((x) => ({ value: x, label: codeLabel('p.status', x) }))} className="w-36" />
          </Field>
          <Field label={t('p.col.industry')}>
            <Select selectSize="sm" value={get('industry')} onChange={(v) => set('industry', v)} placeholder={t('sa.dash.anyIndustry')} options={distinct((r) => r.industry).map((x) => ({ value: x, label: x }))} className="w-40" />
          </Field>
          <Field label={t('sa.dash.country')}>
            <Select selectSize="sm" value={get('country')} onChange={(v) => set('country', v)} placeholder={t('sa.dash.anyCountry')} options={distinct((r) => r.country).map((x) => ({ value: x, label: x }))} className="w-28" />
          </Field>
        </FilterBar>
      </Panel>
      {bad ? <EmptyState title={t('v.dateOrder')} compact /> : <Async state={dash}>{(d) => <DashboardBody d={d} />}</Async>}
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
          {d.users && <StatCard label={t('sa.dash.users')} value={d.users.total} icon={Users} hint={t('sa.dash.usersActive', { n: d.users.active })} />}
          {d.activeSessions !== undefined && <StatCard label={t('sa.dash.sessions')} value={d.activeSessions} icon={KeyRound} hint={t('sa.dash.sessionsHint')} />}
          {d.forceUpdateCompliance && (
            <StatCard
              label={t('sa.dash.compliance')}
              value={d.forceUpdateCompliance.pct === null ? '—' : `${Math.round(d.forceUpdateCompliance.pct)}%`}
              icon={ShieldCheck}
              hint={t('sa.dash.complianceHint', { ok: d.forceUpdateCompliance.onSupportedBuild, n: d.forceUpdateCompliance.devices })}
            />
          )}
        </div>
      </section>

      {(d.utilization || d.moduleAdoption) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {d.utilization && (
            <Panel title={t('sa.dash.utilization')} description={t('sa.dash.utilizationHint')}>
              <ul className="space-y-3" data-testid="dash-utilization">
                {(
                  [
                    ['usersPct', t('sa.dash.util.users')],
                    ['hierarchyPct', t('sa.dash.util.hierarchy')],
                    ['storagePct', t('sa.dash.util.storage')],
                  ] as const
                ).map(([k, label]) => {
                  const v = d.utilization![k];
                  return (
                    <li key={k}>
                      <div className="mb-1 flex justify-between text-[13px]">
                        <span>{label}</span>
                        <span className="font-semibold tabular-nums">{v === null ? t('sa.dash.util.none') : `${Math.round(v)}%`}</span>
                      </div>
                      {v !== null && <Progress value={v} max={100} auto size="sm" label={`${label}: ${Math.round(v)}%`} />}
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
          {d.moduleAdoption && (
            <Panel title={t('sa.dash.adoption')} description={t('sa.dash.adoptionHint')} bodyClassName="p-0">
              {d.moduleAdoption.length === 0 ? (
                <EmptyState icon={Gauge} title={t('sa.dash.noAdoption')} compact />
              ) : (
                <ul className="divide-y divide-line" data-testid="dash-adoption">
                  {d.moduleAdoption.map((m) => {
                    const share = total ? (m.organizations / total) * 100 : 0;
                    return (
                      <li key={m.moduleKey} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                        <span className="w-44 truncate">{featureName(m.moduleKey)}</span>
                        <Progress value={share} max={100} size="sm" className="flex-1" label={t('sa.dash.adoptionBar', { module: featureName(m.moduleKey), n: m.organizations })} />
                        <span className="w-10 text-right font-semibold tabular-nums">{m.organizations}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          )}
        </div>
      )}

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

      {(d.recentActivity || d.securityAlerts) && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {d.recentActivity && (
            <Panel title={t('sa.dash.activity')} bodyClassName="p-0" actions={<Link to="/sa/audit" className="text-xs text-brand-700 hover:underline">{t('sa.dash.toAudit')}</Link>}>
              {d.recentActivity.length === 0 ? (
                <EmptyState icon={Activity} title={t('sa.dash.noActivity')} compact />
              ) : (
                <ul className="divide-y divide-line" data-testid="dash-activity">
                  {d.recentActivity.map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-3 px-4 py-2 text-[13px]">
                      <span className="min-w-0">
                        <span className="block truncate font-medium" title={r.action}>
                          {auditActionLabel(r.action)}
                        </span>
                        <span className="block truncate text-xs text-ink-3">
                          {r.actorName ?? t('sa.audit.system')}
                          {r.reason ? ` · ${r.reason}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs whitespace-nowrap text-ink-3">{fmtDateTime(r.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
          {d.securityAlerts && (
            <Panel title={t('sa.dash.security')} bodyClassName="p-0" actions={<Link to="/sa/audit?tab=security" className="text-xs text-brand-700 hover:underline">{t('sa.dash.toSecurity')}</Link>}>
              {d.securityAlerts.length === 0 ? (
                <EmptyState icon={ShieldCheck} title={t('sa.dash.noSecurity')} compact />
              ) : (
                <ul className="divide-y divide-line" data-testid="dash-security">
                  {d.securityAlerts.map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-3 px-4 py-2 text-[13px]">
                      <span className="flex min-w-0 items-start gap-2">
                        <ShieldAlert size={14} className="mt-0.5 shrink-0 text-amber-700" aria-hidden />
                        <span className="min-w-0">
                          <span className="block font-medium">{codeLabel('p.securityEvent', r.type)}</span>
                          <span className="block truncate text-xs text-ink-3">
                            {r.platformUserName ?? '—'}
                            {r.ip ? ` · ${r.ip}` : ''}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-xs whitespace-nowrap text-ink-3">{fmtDateTime(r.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
