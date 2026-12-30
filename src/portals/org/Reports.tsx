import { useMemo, useState } from 'react';
import { t as tr } from '@/i18n';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { BarChart3, ChevronRight, Download, FileBarChart, FileClock, Bookmark, Trash2, Wand2, Share2, Lock } from 'lucide-react';
import { REPORT_CATALOG, REPORT_TITLE_NOTE } from '@/data/reports';
import { computeKpis, dailyVisitSeries, KPI_ENGINE } from '@/lib/kpi';
import { fmtMoneyCompact, fmtNumber, fmtPct, fmtBytesKb } from '@/lib/format';
import { fmtDateTime, fmtShortDate, relativeTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import { BarChartX, ChartCard, LineChartX } from '@/components/charts';
import { Badge, Button, Callout, DataTable, EmptyState, IconButton, PageHeader, Panel, SearchInput, Segmented, StatusBadge, Tabs } from '@/components/ui';
import { EXPENSE_TYPE_LABEL, datasetMeta } from '@/features/insights/datasets';
import { RangePicker } from '@/features/insights/RangePicker';
import { rangeState, toRange, type RangeState } from '@/features/insights/range';
import { regenerateReportCsv, regenerateSavedViewCsv } from '@/features/insights/regenerate';

type Tab = 'catalogue' | 'analytics' | 'saved' | 'exports';

export default function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'catalogue';
  const ws = useWorkspace();
  const me = useMe();
  const visibleSaved = ws.savedReports.filter((s) => s.shared || s.createdBy === me.id);
  const perms = usePerms();
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        title="Reports & analytics"
        description={`${REPORT_CATALOG.length} standard reports (21 core · 12 industry), saved views and exports. Every figure comes from KPI engine v${KPI_ENGINE.version}.`}
        icon={FileBarChart}
        actions={
          perms.has('report.builder.use') ? (
            <Button variant="primary" icon={Wand2} onClick={() => navigate('/org/reports/builder')}>
              Report builder
            </Button>
          ) : undefined
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => setParams(k === 'catalogue' ? {} : { tab: k }, { replace: true })}
        items={[
          { key: 'catalogue', label: 'Standard reports', icon: FileBarChart, count: REPORT_CATALOG.length },
          { key: 'analytics', label: 'Analytics overview', icon: BarChart3 },
          { key: 'saved', label: 'Saved views', icon: Bookmark, count: visibleSaved.length },
          { key: 'exports', label: 'Exports', icon: FileClock, count: ws.exports.length },
        ]}
      />
      {tab === 'catalogue' && <Catalogue />}
      {tab === 'analytics' && <Analytics />}
      {tab === 'saved' && <SavedViews />}
      {tab === 'exports' && <Exports />}
    </>
  );
}

/* ------------------------------------------------------------------ catalogue */
function Catalogue() {
  const tenant = useTenant();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | 'core' | 'industry' | 'mine'>('all');
  const mine = (bps?: string[]) => !bps || (!!tenant.blueprintCode && bps.includes(tenant.blueprintCode));

  const list = REPORT_CATALOG.filter((r) => {
    if (kind === 'core' && r.kind !== 'CORE') return false;
    if (kind === 'industry' && r.kind !== 'INDUSTRY') return false;
    if (kind === 'mine' && !(r.kind === 'CORE' || mine(r.blueprints))) return false;
    if (!q.trim()) return true;
    const s = q.toLowerCase();
    return [r.id, r.name, r.description, r.category, r.module].some((x) => x.toLowerCase().includes(s));
  });
  const groups = new Map<string, typeof list>();
  for (const r of list) {
    const k = r.kind === 'CORE' ? r.category : `Industry · ${r.category}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const industryMine = REPORT_CATALOG.filter((r) => r.kind === 'INDUSTRY' && mine(r.blueprints)).length;

  return (
    <div className="space-y-4">
      <Callout tone="info" title="About report titles">
        {REPORT_TITLE_NOTE}
      </Callout>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Search reports…" className="w-full sm:w-72" />
        <Segmented ariaLabel="Reports"
          size="sm"
          value={kind}
          onChange={setKind}
          options={[
            { key: 'all', label: 'All 33' },
            { key: 'core', label: 'Core 21' },
            { key: 'industry', label: 'Industry 12' },
            { key: 'mine', label: `My industry (${21 + industryMine})` },
          ]}
        />
      </div>
      {list.length === 0 && <EmptyState title="No reports match" compact />}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {[...groups.entries()].map(([g, reports]) => (
          <Panel key={g} title={g} description={`${reports.length} ${reports.length === 1 ? 'report' : 'reports'}`}>
            <ul className="divide-y divide-line">
              {reports.map((r) => {
                const inBp = mine(r.blueprints);
                return (
                  <li key={r.id}>
                    <Link to={`/org/reports/view/${r.id}`} className={cn('flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50', !inBp && 'opacity-70')}>
                      <span className="mt-0.5 w-14 shrink-0 font-mono text-xs text-ink-3">{r.id}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-medium text-ink">{r.name}</span>
                          {r.kind === 'INDUSTRY' && (inBp ? <Badge tone="blue">Your industry</Badge> : <Badge>Not in your blueprint</Badge>)}
                        </span>
                        <span className="block text-xs text-ink-3">{r.description}</span>
                        <span className="mt-0.5 block text-[11px] text-ink-4">
                          {r.module}
                          {r.blueprints ? ` · ${r.blueprints.join(', ')}` : ''}
                        </span>
                      </span>
                      <ChevronRight size={15} className="mt-1 shrink-0 text-ink-4" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ analytics overview */
function Analytics() {
  const ws = useWorkspace();
  const term = useTerm();
  const tenant = useTenant();
  const scope = useScope();
  const ids = scope.scope === 'ORG' ? null : scope.employeeIds;
  const [range, setRange] = useState<RangeState>(rangeState('30d'));
  const r = toRange(range);
  const kpi = useMemo(() => computeKpis(ws, { employeeIds: ids }, r), [ws, ids, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => dailyVisitSeries(ws, { employeeIds: ids }, r), [ws, ids, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const outcomes = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of ws.visits) if (v.status === 'COMPLETED' && v.outcome && v.date >= r.from && v.date <= r.to && (!ids || ids.has(v.employeeId))) m.set(v.outcome, (m.get(v.outcome) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [ws.visits, ids, r.from, r.to]);

  const expense = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of ws.claims) {
      if (ids && !ids.has(c.employeeId)) continue;
      if (c.status === 'DRAFT' || c.status === 'REJECTED') continue;
      for (const i of c.items) if (i.date >= r.from && i.date <= r.to) m.set(i.type, (m.get(i.type) ?? 0) + i.amount);
    }
    return Object.keys(EXPENSE_TYPE_LABEL).map((k) => ({ name: EXPENSE_TYPE_LABEL[k].replace(/ \(.+\)/, ''), value: Math.round(m.get(k) ?? 0) }));
  }, [ws.claims, ids, r.from, r.to]);

  const attTrend = useMemo(() => {
    return series.map((p) => {
      const recs = ws.attendance.filter((a) => a.date === p.date && (!ids || ids.has(a.employeeId)) && !['WEEKLY_OFF', 'HOLIDAY', 'ON_LEAVE'].includes(a.status));
      const att = recs.reduce((s, a) => s + (a.status === 'PRESENT' || a.status === 'LATE' ? 1 : a.status === 'HALF_DAY' ? 0.5 : 0), 0);
      return { date: fmtShortDate(p.date), pct: recs.length ? Math.round((att / recs.length) * 100) : 0 };
    });
  }, [series, ws.attendance, ids]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RangePicker value={range} onChange={setRange} presets={['7d', '30d', 'mtd', 'custom']} />
        <span className="text-xs text-ink-3">KPI engine v{KPI_ENGINE.version} · {scope.scope === 'ORG' ? 'whole organization' : 'your data scope'}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <MiniStat label="Attendance" value={fmtPct(kpi.attendancePct, 1)} />
        <MiniStat label={`${term.beatPlan} adherence`} value={fmtPct(kpi.beatAdherencePct, 1)} />
        <MiniStat label={`Completed ${term.visits.toLowerCase()}`} value={fmtNumber(kpi.completedVisits)} />
        <MiniStat label="Productive" value={fmtPct(kpi.productivePct, 1)} />
        <MiniStat label={`${term.customer} coverage`} value={fmtPct(kpi.coveragePct, 1)} />
        <MiniStat label="Expenses claimed" value={fmtMoneyCompact(kpi.claimsSubmittedValue, tenant.currency)} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title={`Planned stops vs completed ${term.visits.toLowerCase()}`}
          table={{ columns: ['Date', 'Planned', 'Completed', 'Missed'], rows: series.map((p) => [p.date, p.planned, p.completed, p.missed]) }}
        >
          <LineChartX
            data={series.map((p) => ({ date: fmtShortDate(p.date), planned: p.planned, completed: p.completed }))}
            xKey="date"
            series={[
              { key: 'planned', label: 'Planned stops' },
              { key: 'completed', label: 'Completed' },
            ]}
          />
        </ChartCard>
        <ChartCard title="Daily attendance %" description="Working days only" table={{ columns: ['Date', 'Attendance %'], rows: attTrend.map((a) => [a.date, a.pct]) }}>
          <LineChartX data={attTrend} xKey="date" series={[{ key: 'pct', label: 'Attendance %' }]} yFormat={(v) => `${v}%`} yDomain={[0, 100]} />
        </ChartCard>
        <ChartCard title={`${term.visit} outcomes`} description={tr('p10.term.topOutcomes')} table={{ columns: ['Outcome', term.visits], rows: outcomes.map(([k, v]) => [k, v]) }}>
          {outcomes.length ? (
            <BarChartX data={outcomes.map(([k, v]) => ({ name: k, value: v }))} xKey="name" series={[{ key: 'value', label: term.visits }]} horizontal height={Math.max(140, outcomes.length * 30 + 30)} />
          ) : (
            <EmptyState title={tr('p10.term.noCompletedVisits')} compact />
          )}
        </ChartCard>
        <ChartCard title="Expenses by type" description="Submitted, approved and paid claim items" table={{ columns: ['Type', 'Amount'], rows: expense.map((e) => [e.name, e.value]) }}>
          <BarChartX data={expense} xKey="name" series={[{ key: 'value', label: 'Amount' }]} yFormat={(v) => fmtMoneyCompact(v, tenant.currency)} />
        </ChartCard>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3 shadow-card">
      <div className="truncate text-xs text-ink-3">{label}</div>
      <div className="tabular mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ saved views */
function SavedViews() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const term = useTerm();
  const scope = useScope();
  const navigate = useNavigate();
  const list = ws.savedReports.filter((s) => s.shared || s.createdBy === me.id);
  const name = (id: string) => ws.employees.find((e) => e.id === id)?.fullName ?? '—';

  const remove = async (id: string, label: string) => {
    if (!(await confirm({ title: 'Delete saved view?', message: `“${label}” will be removed for everyone it is shared with.`, confirmLabel: 'Delete', tone: 'danger' }))) return;
    if (mutateWs((d) => void (d.savedReports = d.savedReports.filter((s) => s.id !== id)), { audit: { module: 'Reports', action: 'report_view.deleted', target: label } })) toast.success('Saved view deleted');
  };

  return (
    <Panel title="Saved report views" description="Builder configurations saved by you or shared with the organization.">
      <DataTable
        rows={list}
        rowKey={(r) => r.id}
        emptyTitle="No saved views yet"
        emptyDescription="Build a report in the Report builder and save it as a view."
        onRowClick={perms.has('report.builder.use') ? (r) => navigate(`/org/reports/builder?view=${r.id}`) : undefined}
        columns={[
          { key: 'name', header: 'Name', cell: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'dataset', header: 'Dataset', cell: (r) => datasetMeta(ws, r.dataset, term)?.label ?? r.dataset },
          { key: 'columns', header: 'Columns', sortValue: (r) => r.columns.length, cell: (r) => <span className="tabular">{r.columns.length}</span>, align: 'right' },
          { key: 'filters', header: 'Filters', sortValue: (r) => r.filters.length, cell: (r) => <span className="tabular">{r.filters.length}</span>, align: 'right' },
          { key: 'groupBy', header: 'Grouped by', cell: (r) => r.groupBy ?? '—', hideBelow: 'md' },
          { key: 'createdBy', header: 'Owner', sortValue: (r) => name(r.createdBy), cell: (r) => name(r.createdBy), hideBelow: 'md' },
          { key: 'shared', header: 'Sharing', cell: (r) => (r.shared ? <Badge tone="sky" icon={<Share2 size={11} />}>Shared</Badge> : <Badge icon={<Lock size={11} />}>Private</Badge>) },
          { key: 'createdAt', header: 'Created', sortValue: (r) => r.createdAt, cell: (r) => relativeTime(r.createdAt), hideBelow: 'lg' },
          {
            key: 'actions',
            header: '',
            sortable: false,
            cell: (r) => (
              <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                <IconButton
                  icon={Download}
                  size="sm"
                  label="Download CSV (current data)"
                  disabled={!perms.has('report.export.run')}
                  onClick={() => {
                    if (regenerateSavedViewCsv(ws, term, r, scope.scope === 'ORG' ? null : scope.employeeIds)) toast.success('CSV downloaded', 'Generated from current data (last 30 days).');
                  }}
                />
                {(r.createdBy === me.id || perms.isOrgAdmin) && <IconButton icon={Trash2} size="sm" variant="danger" label="Delete view" onClick={() => remove(r.id, r.name)} />}
              </span>
            ),
          },
        ]}
      />
    </Panel>
  );
}

/* ------------------------------------------------------------------ exports */
function Exports() {
  const ws = useWorkspace();
  const term = useTerm();
  const scope = useScope();
  const perms = usePerms();
  const redownload = (name: string) => {
    const code = /^(RPT-\d+)/.exec(name)?.[1];
    const ids = scope.scope === 'ORG' ? null : scope.employeeIds;
    if (code && regenerateReportCsv(ws, term, code, ids)) return toast.success('CSV regenerated', 'Built from current data with the report defaults.');
    const view = ws.savedReports.find((v) => name.startsWith(v.name));
    if (view && regenerateSavedViewCsv(ws, term, view, ids)) return toast.success('CSV regenerated', 'Built from current data.');
    toast.warning('Cannot regenerate this export', 'The source report or saved view is no longer available.');
  };
  return (
    <Panel title="Export history" description="CSV files are downloaded in the browser and can be regenerated from current data. Excel and PDF rendering is simulated — only the job record is kept.">
      <DataTable
        rows={ws.exports}
        rowKey={(r) => r.id}
        emptyTitle="No exports yet"
        initialSort={{ key: 'at', dir: 'desc' }}
        columns={[
          { key: 'reportName', header: 'Report', cell: (r) => <span className="font-medium">{r.reportName}</span> },
          { key: 'format', header: 'Format', cell: (r) => <Badge tone={r.format === 'CSV' ? 'teal' : 'neutral'}>{r.format}</Badge> },
          { key: 'requestedBy', header: 'Requested by', hideBelow: 'md' },
          { key: 'at', header: 'When', sortValue: (r) => r.at, cell: (r) => fmtDateTime(r.at) },
          { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'rows', header: 'Rows', align: 'right', cell: (r) => fmtNumber(r.rows) },
          { key: 'sizeKb', header: 'Size', align: 'right', hideBelow: 'md', cell: (r) => fmtBytesKb(r.sizeKb) },
          {
            key: 'dl',
            header: '',
            sortable: false,
            cell: (r) =>
              r.format === 'CSV' ? (
                <Button size="xs" icon={Download} disabled={!perms.has('report.export.run') || r.status !== 'READY'} onClick={() => redownload(r.reportName)}>
                  CSV
                </Button>
              ) : (
                <span className="text-xs text-ink-4" title="Excel / PDF generation is simulated in this demo">
                  Simulated file
                </span>
              ),
          },
        ]}
      />
    </Panel>
  );
}
