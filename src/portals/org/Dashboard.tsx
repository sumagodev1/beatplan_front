import { useMemo, useState } from 'react';
import { t as tr } from '@/i18n';
import { Link, useNavigate } from 'react-router';
import { Activity, BadgeCheck, CalendarCheck, ClipboardCheck, FileBarChart, Gauge, Inbox, LayoutDashboard, Lock, MapPin, Receipt, Route, Target, Upload, Users, Network, Store } from 'lucide-react';
import { computeKpis, dailyVisitSeries, scorecards, KPI_ENGINE } from '@/lib/kpi';
import { currentStep, isStepOverdue } from '@/lib/approvals';
import { fmtMoneyCompact, fmtNumber, fmtPct } from '@/lib/format';
import { fmtShortDate, hhmm, nowISO } from '@/lib/time';
import { usePlatform } from '@/store/platform';
import { usePerms, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import { BarChartX, ChartCard, DonutChart, LineChartX, SERIES } from '@/components/charts';
import { Badge, Button, Callout, EmptyState, PageHeader, Panel, StatCard } from '@/components/ui';
import { ATT_COLOR } from '@/features/ops/helpers';
import { EXPENSE_TYPE_LABEL } from '@/features/insights/datasets';
import { RangePicker } from '@/features/insights/RangePicker';
import { rangeState, rangeText, toRange, type RangeState } from '@/features/insights/range';
import { AlertList, LiveMiniMap, RankingList, RecentActivity, computeAlerts } from '@/features/insights/dashboard';
import { presetRange } from '@/lib/kpi';

export default function OrgDashboard() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const term = useTerm();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const versions = usePlatform((s) => s.appVersions);
  const ids = scope.scope === 'ORG' ? null : scope.employeeIds;
  const [range, setRange] = useState<RangeState>(rangeState('today'));
  const r = toRange(range);
  // Trend charts need more than one day: "Today" shows the last 7 days.
  const trendRange = range.preset === 'today' ? presetRange('7d') : r;

  const kpi = useMemo(() => computeKpis(ws, { employeeIds: ids }, r), [ws, ids, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => dailyVisitSeries(ws, { employeeIds: ids }, trendRange), [ws, ids, trendRange.from, trendRange.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const cards = useMemo(() => {
    const fieldIds = ws.employees.filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && (!ids || ids.has(e.id))).map((e) => e.id);
    return scorecards(ws, fieldIds, trendRange).sort((a, b) => b.score - a.score);
  }, [ws, ids, trendRange.from, trendRange.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const alerts = useMemo(() => computeAlerts(ws, ids, versions, 'ORG', term), [ws, ids, versions, term]);
  const expense = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of ws.claims) {
      if ((ids && !ids.has(c.employeeId)) || c.status === 'DRAFT' || c.status === 'REJECTED') continue;
      for (const i of c.items) if (i.date >= trendRange.from && i.date <= trendRange.to) m.set(i.type, (m.get(i.type) ?? 0) + i.amount);
    }
    return Object.keys(EXPENSE_TYPE_LABEL).map((k) => ({ name: EXPENSE_TYPE_LABEL[k].replace(/ \(.+\)/, ''), value: Math.round(m.get(k) ?? 0) }));
  }, [ws.claims, ids, trendRange.from, trendRange.to]);

  const slaBreached = ws.approvals.filter((a) => a.status === 'PENDING' && (!ids || ids.has(a.requesterId)) && isStepOverdue(currentStep(a))).length;
  const isEmpty = ws.employees.length <= 2 && ws.visits.length === 0;

  if (!perms.has('dashboard.org.view')) {
    return (
      <>
        <PageHeader title="Organization dashboard" icon={LayoutDashboard} />
        <EmptyState icon={Lock} title="Dashboard not available for your role" description="The organization dashboard needs the “Organization dashboard” permission (dashboard.org.view)." action={<Button onClick={() => navigate('/mgr')}>Open team dashboard</Button>} />
      </>
    );
  }

  const t = kpi.today;
  const donut = [
    { key: 'PRESENT', label: 'Present', value: t.present, color: ATT_COLOR.PRESENT },
    { key: 'LATE', label: 'Late', value: t.late, color: ATT_COLOR.LATE },
    { key: 'HALF_DAY', label: 'Half day', value: t.halfDay, color: ATT_COLOR.HALF_DAY },
    { key: 'ABSENT', label: 'Absent', value: t.absent, color: ATT_COLOR.ABSENT },
    { key: 'ON_LEAVE', label: 'On leave', value: t.onLeave, color: ATT_COLOR.ON_LEAVE },
    { key: 'NOT_MARKED', label: 'Not marked', value: t.notMarked, color: ATT_COLOR.NOT_MARKED },
  ];
  const top = cards.slice(0, 5);
  const bottom = cards.length > 5 ? cards.slice(-Math.min(5, cards.length - 5)).reverse() : [];
  const trendNote = range.preset === 'today' ? 'Last 7 days (trend view for “Today”)' : rangeText(range);
  const scorecardReport = '/org/reports/view/RPT-21';

  return (
    <>
      <PageHeader
        title="Organization dashboard"
        icon={LayoutDashboard}
        description={`${tenant.name} · ${scope.scope === 'ORG' ? 'whole organization' : 'limited to your data scope'}`}
        actions={
          perms.has('report.standard.view') ? (
            <Button icon={FileBarChart} onClick={() => navigate('/org/reports')}>
              Reports
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <RangePicker value={range} onChange={setRange} presets={['today', '7d', '30d', 'mtd', 'custom']} />
        <span className="flex items-center gap-2 text-xs text-ink-3">
          <Badge tone="neutral" icon={<Gauge size={11} />}>
            KPI engine v{KPI_ENGINE.version}
          </Badge>
          as of {hhmm(nowISO())}
        </span>
      </div>

      {isEmpty && (
        <Callout
          tone="info"
          title="Your organization is almost ready"
          className="mb-4"
          action={
            <span className="flex flex-wrap gap-2">
              <Button size="sm" icon={Upload} onClick={() => navigate('/org/employees/import')}>
                {tr('p10.term.importPeople')}
              </Button>
              <Button size="sm" icon={Network} onClick={() => navigate('/org/hierarchy')}>
                Build hierarchy
              </Button>
              <Button size="sm" icon={Store} onClick={() => navigate('/org/customers')}>
                Add {term.customers.toLowerCase()}
              </Button>
            </span>
          }
        >
          Dashboards fill in as soon as employees check in, follow {term.beatPlans.toLowerCase()} and record {term.visits.toLowerCase()}.
        </Callout>
      )}

      {/* ---------------------------------------------------------------- KPI tiles */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label={tr('p10.term.activePeople')} icon={Users} value={fmtNumber(kpi.employees)} hint={`${fmtNumber(kpi.fieldEmployees)} field · ${fmtNumber(t.checkedIn)} on duty now`} onClick={() => navigate('/org/employees')} />
        <StatCard label="Attendance" icon={CalendarCheck} value={fmtPct(kpi.attendancePct, 1)} hint={`Today ${t.present + t.late} in · ${t.late} late`} onClick={() => navigate('/org/attendance')} />
        <StatCard label={`Completed ${term.visits.toLowerCase()}`} icon={ClipboardCheck} value={fmtNumber(kpi.completedVisits)} hint={`vs ${fmtNumber(kpi.plannedStops)} planned stops`} onClick={() => navigate('/org/visits')} />
        <StatCard label="Pending · missed" icon={Activity} value={`${fmtNumber(kpi.pendingStops)} · ${fmtNumber(kpi.missedVisits)}`} hint={`${fmtNumber(kpi.missedStops)} stops missed/skipped`} onClick={() => navigate('/org/visits')} />
        <StatCard label="Plan adherence" icon={Route} value={fmtPct(kpi.beatAdherencePct, 1)} hint={`${fmtNumber(kpi.visitedStops)} stops visited`} onClick={() => navigate('/org/beat-plans')} />
        <StatCard label="Coverage" icon={MapPin} value={fmtPct(kpi.coveragePct, 1)} hint={`${fmtNumber(kpi.customersVisited)} of ${fmtNumber(kpi.customersInScope)} ${term.customers.toLowerCase()}`} onClick={() => navigate('/org/customers')} />
        <StatCard label="Productive calls" icon={BadgeCheck} value={fmtPct(kpi.productivePct, 1)} hint={`Avg ${kpi.avgVisitMin} min per ${term.visit.toLowerCase()}`} />
        {kpi.targetValue > 0 && (
          <StatCard label="Target achievement" icon={Target} value={fmtPct(kpi.targetAchievementPct, 1)} hint={`${fmtMoneyCompact(kpi.targetAchievedValue, tenant.currency)} of ${fmtMoneyCompact(kpi.targetValue, tenant.currency)}`} />
        )}
        {(kpi.orderValue > 0 || kpi.targetValue > 0) && <StatCard label="Order value" icon={Receipt} value={fmtMoneyCompact(kpi.orderValue, tenant.currency)} hint={rangeText(range)} />}
        <StatCard label="Expenses claimed" icon={Receipt} value={fmtMoneyCompact(kpi.claimsSubmittedValue, tenant.currency)} hint={`${rangeText(range)} · ${kpi.claimsPending} awaiting approval`} onClick={() => navigate('/org/expenses')} />
        <StatCard label="Pending approvals" icon={Inbox} value={fmtNumber(kpi.pendingApprovals)} hint={slaBreached ? `${slaBreached} past SLA` : 'All within SLA'} onClick={() => navigate('/org/approvals')} />
        <StatCard label="Live tracking" icon={MapPin} value={`${fmtNumber(kpi.live)} live`} hint={`${kpi.stale} stale · ${kpi.offline} offline`} onClick={() => navigate('/org/tracking')} />
      </div>

      {/* ---------------------------------------------------------------- charts */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard
          className="lg:col-span-2"
          title={`Planned stops vs completed ${term.visits.toLowerCase()}`}
          description={trendNote}
          table={{ columns: ['Date', 'Planned stops', 'Completed', 'Missed'], rows: series.map((p) => [p.date, p.planned, p.completed, p.missed]) }}
        >
          <LineChartX
            data={series.map((p) => ({ date: fmtShortDate(p.date), planned: p.planned, completed: p.completed, missed: p.missed }))}
            xKey="date"
            series={[
              { key: 'planned', label: 'Planned stops', color: SERIES[0] },
              { key: 'completed', label: 'Completed', color: SERIES[2] },
              { key: 'missed', label: 'Missed', color: SERIES[1] },
            ]}
          />
        </ChartCard>
        <ChartCard title="Attendance today" description={`${fmtNumber(kpi.employees)} ${term.employees.toLowerCase()}`} table={{ columns: ['Status', term.employees], rows: donut.map((d) => [d.label, d.value]) }}>
          {kpi.employees ? <DonutChart data={donut} centerLabel="checked in" centerValue={fmtNumber(t.present + t.late + t.halfDay)} /> : <EmptyState title={tr('p10.term.noPeopleYet')} compact />}
        </ChartCard>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel
          title="Productivity ranking"
          description={`KPI score · ${trendNote}`}
          actions={
            <Link to={scorecardReport} className="text-xs text-brand-700 hover:underline">
              Scorecard report
            </Link>
          }
          bodyClassName="pb-2"
        >
          {cards.length ? (
            <>
              <RankingList title="Top performers" cards={top} to={(c) => `/org/employees/${c.employee.id}`} />
              {bottom.length > 0 && <RankingList title="Needs attention" cards={bottom} to={(c) => `/org/employees/${c.employee.id}`} />}
            </>
          ) : (
            <EmptyState title={tr('p10.term.noFieldPeopleScope2')} compact />
          )}
        </Panel>
        <ChartCard title="Expenses by type" description={`Claim items · ${trendNote}`} table={{ columns: ['Type', 'Amount'], rows: expense.map((e) => [e.name, e.value]) }}>
          <BarChartX data={expense} xKey="name" series={[{ key: 'value', label: 'Amount' }]} horizontal height={210} showLegend={false} yFormat={(v) => fmtMoneyCompact(v, tenant.currency)} />
        </ChartCard>
        <Panel
          title="Live positions"
          description="Simulated GPS feed"
          actions={
            <Link to="/org/tracking" className="text-xs text-brand-700 hover:underline">
              Open live tracking
            </Link>
          }
          bodyClassName="p-0"
        >
          <LiveMiniMap ws={ws} ids={ids} height={230} onMarker={(id) => navigate(`/org/tracking?id=${id}`)} />
        </Panel>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Alerts" description="Needs action now" bodyClassName="p-0">
          <AlertList alerts={alerts} />
        </Panel>
        <Panel
          title="Recent activity"
          description="From the immutable audit log"
          actions={
            <Link to="/org/audit" className="text-xs text-brand-700 hover:underline">
              View audit log
            </Link>
          }
          bodyClassName="p-0"
        >
          <RecentActivity ws={ws} limit={8} ids={ids} />
        </Panel>
      </div>
    </>
  );
}
