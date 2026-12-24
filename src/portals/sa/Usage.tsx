/**
 * Super Admin → usage & licence report (PHASE3_CLOSEOUT_CONTRACT E2, J.2 #18): GET /platform/usage — latest metered
 * day (`usage_daily`) on or before `asOf` per organization, platform totals, licence utilization bars, CSV export
 * with the same filters (E8 cap). Filters and the page live in the URL.
 */
import { usableDate } from '@/lib/dateEntry';
import { Link } from 'react-router';
import { BarChart3, Building2, Database, Gauge, HardDrive, Smartphone, Users } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { cn } from '@/lib/utils';
import { DataTable, EmptyState, Field, FilterBar, PageHeader, Panel, Progress, SearchInput, Select, StatCard, UrlDateFilter } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel, rememberPlanNames } from '@/features/platform/errors';
import { TENANT_STATUSES, platformToday, type UsageReportRow } from '@/features/platform/schemas';
import { utilizationOf } from '@/features/platform/rules';
import { ErrorState, ExportButton, Pager, TEXT_TONE, TenantStatusBadge, fmtGb, limitText, usePagedReport, useUrlFilters, useUrlPage, useUrlText } from '@/features/platform/ui';

const pct = (n: number) => `${Math.round(n)}%`;

export default function UsageReportPage() {
  const { get, set, reset } = useUrlFilters();
  const [search, setSearch, q] = useUrlText('q');
  const asOf = usableDate(get('asOf'));
  const status = get('status');
  const planKey = get('plan');
  const today = platformToday();
  const futureDay = Boolean(asOf && asOf > today);
  const plans = useAsync(() => platformApi.plans(), []);
  if (plans.data) rememberPlanNames(plans.data);
  const filters = { asOf: asOf || undefined, status: status || undefined, planKey: planKey || undefined, q: q || undefined };
  const report = usePagedReport(futureDay ? null : (page) => platformApi.usageReport({ ...filters, page }), [asOf, status, planKey, q], useUrlPage());
  const d = report.data;
  const filtered = Boolean(q || status || planKey || asOf);

  return (
    <>
      <PageHeader
        title={t('sa.usage.title')}
        icon={BarChart3}
        description={t('sa.usage.description')}
        actions={<ExportButton testId="usage-export" fileName={`usage-${asOf || today}.csv`} onExport={() => platformApi.exportUsage(filters)} />}
      />
      <Panel bodyClassName="p-0" className="mb-4">
        <FilterBar
          className="px-4 py-3"
          right={
            <button
              type="button"
              className="text-[13px] text-brand-700 underline"
              onClick={() => {
                setSearch('');
                reset();
              }}
            >
              {t('p.clearFilters')}
            </button>
          }
        >
          <Field label={t('sa.usage.asOf')} error={futureDay ? t('v.notFuture') : null}>
            <UrlDateFilter inputSize="sm" value={asOf} max={today} onChange={(v) => set('asOf', v)} data-testid="usage-asof" />
          </Field>
          <Field label={t('p.col.plan')}>
            <Select selectSize="sm" value={planKey} onChange={(v) => set('plan', v)} placeholder={t('sa.tenants.anyPlan')} options={(plans.data ?? []).map((p) => ({ value: p.key, label: p.name }))} className="w-36" />
          </Field>
          <Field label={t('p.col.status')}>
            <Select selectSize="sm" value={status} onChange={(v) => set('status', v)} placeholder={t('sa.tenants.anyStatus')} options={TENANT_STATUSES.map((s) => ({ value: s, label: codeLabel('p.status', s) }))} className="w-36" />
          </Field>
          <Field label={t('sa.usage.search')}>
            <SearchInput value={search} onChange={setSearch} placeholder={t('sa.tenants.search')} className="w-full sm:w-56" />
          </Field>
        </FilterBar>
      </Panel>

      {report.error && !d ? (
        <ErrorState error={report.error} onRetry={report.reload} missingAsPending />
      ) : (
        <>
          <section aria-labelledby="usage-totals" className="mb-4">
            <h2 id="usage-totals" className="sr-only">
              {t('sa.usage.totals')}
            </h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="usage-totals">
              <StatCard label={t('sa.usage.orgs')} value={d?.totals.organizations ?? '—'} icon={Building2} />
              <StatCard label={t('sa.usage.activeUsers')} value={d?.totals.activeUsers ?? '—'} icon={Users} />
              <StatCard label={t('sa.usage.totalUsers')} value={d?.totals.totalUsers ?? '—'} icon={Users} />
              <StatCard
                label={t('sa.usage.licensed')}
                value={d ? limitText(d.totals.licensedUsers) : '—'}
                icon={Gauge}
                hint={d && d.totals.licensedUsers ? t('sa.usage.licensedPct', { pct: pct((d.totals.activeUsers / d.totals.licensedUsers) * 100) }) : undefined}
              />
              <StatCard label={t('sa.ur.devices')} value={d?.totals.devices ?? '—'} icon={Smartphone} />
              <StatCard label={t('sa.usage.storage')} value={d ? fmtGb(d.totals.storageGb) : '—'} icon={HardDrive} />
            </div>
          </section>
          <Panel
            title={d ? tn('sa.usage.count', d.total) : t('sa.usage.rows')}
            description={t('sa.usage.rowsHint')}
            bodyClassName="p-0"
            footer={d ? <Pager page={report.page} pageSize={d.pageSize} total={d.total} hasMore={d.hasMore} onPage={report.setPage} className="px-0 py-0" /> : undefined}
          >
            {Boolean(report.error) && <ErrorState error={report.error} onRetry={report.reload} compact />}
            <DataTable<UsageReportRow>
              rows={d?.rows ?? []}
              rowKey={(r) => r.tenantId}
              pageSize={100}
              empty={
                report.loading || futureDay ? (
                  <EmptyState title={futureDay ? t('v.notFuture') : t('common.loading')} compact />
                ) : (
                  <EmptyState icon={Database} title={filtered ? t('sa.usage.noMatch') : t('sa.usage.empty')} description={t('sa.usage.emptyHint')} compact />
                )
              }
              columns={[
                {
                  key: 'org',
                  header: t('p.col.org'),
                  sortable: false,
                  cell: (r) => (
                    <Link to={`/sa/tenants/${r.tenantId}?tab=usage`} className="min-w-0">
                      <span className="block truncate font-medium text-brand-700 hover:underline">{r.name}</span>
                      <span className="block font-mono text-xs text-ink-3">{r.orgCode}</span>
                    </Link>
                  ),
                },
                { key: 'status', header: t('p.col.status'), sortable: false, cell: (r) => <TenantStatusBadge status={r.status} />, hideBelow: 'md' },
                { key: 'plan', header: t('p.col.plan'), sortable: false, cell: (r) => r.planName ?? '—', hideBelow: 'lg' },
                {
                  key: 'util',
                  header: t('sa.usage.licences'),
                  sortable: false,
                  cell: (r) => {
                    const u = utilizationOf(r);
                    return (
                      <div className="min-w-36" data-testid={`usage-util-${r.orgCode}`}>
                        <div className="mb-1 flex justify-between gap-2 text-xs">
                          <span className="tabular-nums">{t('sa.usage.usedOf', { used: r.activeUsers, limit: limitText(r.maxUsers) })}</span>
                          <span className={cn('tabular-nums font-medium', u !== null && u >= 100 ? TEXT_TONE.danger : u !== null && u >= 80 ? TEXT_TONE.warning : TEXT_TONE.muted)}>{u === null ? t('p.unlimited') : pct(u)}</span>
                        </div>
                        {u === null ? <div className="h-1.5 rounded-full bg-slate-100" /> : <Progress value={u} max={100} auto size="sm" label={t('sa.usage.utilLabel', { org: r.name, pct: pct(u) })} />}
                      </div>
                    );
                  },
                },
                { key: 'total', header: t('sa.usage.totalUsers'), sortable: false, align: 'right', cell: (r) => r.totalUsers, hideBelow: 'xl' },
                { key: 'devices', header: t('sa.ur.devices'), sortable: false, align: 'right', cell: (r) => r.devices, hideBelow: 'md' },
                { key: 'depth', header: t('sa.usage.depth'), sortable: false, cell: (r) => t('sa.usage.depthOf', { used: r.hierarchyDepthUsed, max: r.maxHierarchyLevels }), hideBelow: 'lg' },
                { key: 'modules', header: t('sa.usage.modules'), sortable: false, align: 'right', cell: (r) => r.modulesEnabled, hideBelow: 'xl' },
                { key: 'storage', header: t('sa.usage.storage'), sortable: false, align: 'right', cell: (r) => fmtGb(r.storageGb), hideBelow: 'lg' },
                { key: 'measured', header: t('sa.usage.measured'), sortable: false, cell: (r) => (r.measuredOn ? fmtDate(r.measuredOn) : t('sa.usage.notMeasured')), hideBelow: 'xl' },
              ]}
            />
          </Panel>
        </>
      )}
    </>
  );
}
