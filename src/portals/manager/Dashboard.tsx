import { useMemo } from 'react';
import { t as tr } from '@/i18n';
import { Link, useNavigate } from 'react-router';
import { CalendarCheck, Clock, Gauge, Inbox, LayoutDashboard, ListTodo, Lock, MapPin, TrendingUp, Users } from 'lucide-react';
import { computeKpis, dailyVisitSeries, presetRange, scorecards, KPI_ENGINE } from '@/lib/kpi';
import { REQUEST_TYPES, currentStep, isStepOverdue, pendingFor } from '@/lib/approvals';
import { liveView } from '@/lib/gps';
import { scopeMeta } from '@/lib/rbac';
import { fmtNumber, fmtPct } from '@/lib/format';
import { fmtShortDate, hhmm, relativeTime, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { usePlatform } from '@/store/platform';
import { useMe, usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { ChartCard, LineChartX, SERIES } from '@/components/charts';
import { Avatar, Badge, Button, DataTable, EmptyState, PageHeader, Panel, StatCard, StatusBadge } from '@/components/ui';
import { ATT_COLOR, ATT_LABEL, LIVE_COLOR, LIVE_LABEL, attendanceOn, bucketOf, todaysStops, type AttendanceBucket } from '@/features/ops/helpers';
import { rangeText, type RangeState } from '@/features/insights/range';
import { PeriodPicker } from '@/features/insights/PeriodPicker';
import { KpiRow } from '@/features/insights/widgets/KpiRow';
import { SEED_KPI_ROWS } from '@/features/insights/widgets/seedRows';
import { useDashboardPeriod } from '@/features/insights/widgets/useDashboardPeriod';
import { AlertList, LiveMiniMap, RankingList, computeAlerts } from '@/features/insights/dashboard';
import type { Employee, LiveStatus } from '@/types';

interface TeamRow {
  employee: Employee;
  bucket: AttendanceBucket;
  checkIn?: string;
  checkOut?: string;
  live: LiveStatus;
  lastPing?: string;
  battery?: number;
  stopsDone: number;
  stopsTotal: number;
}

export default function ManagerDashboard() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const versions = usePlatform((s) => s.appVersions);
  // §3.3: one period for the dashboard, kept in the URL; the KPI row asks the server for the manager's node
  const { period, setPeriod, days } = useDashboardPeriod();
  const range: RangeState = { preset: 'custom', ...days };
  const r = days;
  const oneDay = days.from === days.to;
  const trendRange = oneDay ? presetRange('7d') : r;
  const today = todayISO();

  const team = useMemo(() => ws.employees.filter((e) => e.status === 'ACTIVE' && e.id !== me.id && scope.employeeIds.has(e.id)), [ws.employees, scope.employeeIds, me.id]);
  const teamIds = useMemo(() => new Set(team.map((e) => e.id)), [team]);

  const kpi = useMemo(() => computeKpis(ws, { employeeIds: teamIds }, r), [ws, teamIds, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => dailyVisitSeries(ws, { employeeIds: teamIds }, trendRange), [ws, teamIds, trendRange.from, trendRange.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const cards = useMemo(() => scorecards(ws, team.filter((e) => e.workMode !== 'OFFICE').map((e) => e.id), trendRange).sort((a, b) => b.score - a.score), [ws, team, trendRange.from, trendRange.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const alerts = useMemo(() => computeAlerts(ws, teamIds, versions, 'MANAGER', term), [ws, teamIds, versions, term]);
  const inbox = useMemo(() => pendingFor(ws, me.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [ws, me.id]);

  const rows: TeamRow[] = useMemo(
    () =>
      team.map((employee) => {
        const att = attendanceOn(ws, employee.id, today);
        const l = ws.live.find((x) => x.employeeId === employee.id);
        const lv = l ? liveView(l) : null;
        const stops = todaysStops(ws, employee.id, today);
        return {
          employee,
          bucket: bucketOf(ws, employee, today),
          checkIn: att?.checkIn?.at,
          checkOut: att?.checkOut?.at,
          live: lv?.displayStatus ?? 'NOT_TRACKING',
          lastPing: lv?.lastPingAt,
          battery: lv?.battery,
          stopsDone: stops.filter((s) => s.status === 'VISITED').length,
          stopsTotal: stops.length,
        };
      }),
    [ws, team, today],
  );

  if (!perms.any('dashboard.team.view', 'portal.manager.access')) {
    return (
      <>
        <PageHeader title="Team dashboard" icon={LayoutDashboard} />
        <EmptyState icon={Lock} title="Team dashboard not available" description="Your role needs the “Team dashboard” permission (dashboard.team.view)." action={<Button onClick={() => navigate('/me')}>Go to my dashboard</Button>} />
      </>
    );
  }

  const t = kpi.today;
  const trendNote = oneDay ? 'Last 7 days' : rangeText(range);
  const overdueInbox = inbox.filter((a) => isStepOverdue(currentStep(a))).length;

  return (
    <>
      <PageHeader
        title="Team dashboard"
        icon={LayoutDashboard}
        description={`${team.length} people in your ${scopeMeta(scope.scope).label.toLowerCase()} scope`}
        actions={
          <Button icon={TrendingUp} onClick={() => navigate('/mgr/performance')}>
            Performance
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <Badge tone="neutral" icon={<Gauge size={11} />}>
          KPI engine v{KPI_ENGINE.version}
        </Badge>
      </div>

      {/* §3.2 MANAGER kpi_row, from the server: the node the manager is placed in (else their own figures) */}
      <KpiRow
        testId="mgr-kpi-visits"
        title={tr(SEED_KPI_ROWS['MANAGER.visits'].title)}
        codes={SEED_KPI_ROWS['MANAGER.visits'].codes}
        subject={me.orgNodeId ? { kind: 'NODE', id: me.orgNodeId } : { kind: 'ME' }}
        period={period}
      />

      {team.length === 0 ? (
        <EmptyState icon={Users} title="No team members in your scope" description={tr('p10.term.mgrNoTeamHint')} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="On duty now" icon={Users} value={`${fmtNumber(t.checkedIn)} / ${fmtNumber(kpi.employees)}`} hint={`${t.present + t.late} checked in today · ${t.onLeave} on leave`} onClick={() => navigate('/mgr/team')} />
            <StatCard label="Attendance" icon={CalendarCheck} value={fmtPct(kpi.attendancePct, 1)} hint={`${t.late} late · ${t.absent} absent · ${t.notMarked} not marked`} onClick={() => navigate('/mgr/attendance')} />
            <StatCard label={`${term.tasks} overdue`} icon={ListTodo} value={fmtNumber(kpi.tasksOverdue)} hint={`${kpi.tasksOpen} open`} onClick={() => navigate('/mgr/tasks')} />
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Panel
              className="xl:col-span-2"
              title="Team status today"
              description={`${kpi.live} live · ${kpi.stale} stale · ${kpi.offline} offline location`}
              actions={
                <Link to="/mgr/team" className="text-xs text-brand-700 hover:underline">
                  Team live status
                </Link>
              }
              bodyClassName="p-0"
            >
              <DataTable<TeamRow>
                rows={rows}
                rowKey={(x) => x.employee.id}
                dense
                pageSize={8}
                onRowClick={(x) => navigate(`/mgr/location?id=${x.employee.id}`)}
                columns={[
                  {
                    key: 'name',
                    header: term.employee,
                    sortValue: (x) => x.employee.fullName,
                    cell: (x) => (
                      <span className="flex items-center gap-2">
                        <Avatar name={x.employee.fullName} size="xs" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{x.employee.fullName}</span>
                          <span className="block truncate text-[11px] text-ink-3">{x.employee.designation}</span>
                        </span>
                      </span>
                    ),
                  },
                  {
                    key: 'att',
                    header: 'Attendance',
                    sortValue: (x) => x.bucket,
                    cell: (x) => (
                      <span className="inline-flex items-center gap-1.5 text-[13px]">
                        <span className="size-2 rounded-full" style={{ background: ATT_COLOR[x.bucket] }} />
                        {ATT_LABEL[x.bucket]}
                      </span>
                    ),
                  },
                  { key: 'in', header: 'In / out', sortValue: (x) => x.checkIn ?? '', hideBelow: 'sm', cell: (x) => <span className="tabular text-[13px]">{x.checkIn ? `${hhmm(x.checkIn)}${x.checkOut ? ` – ${hhmm(x.checkOut)}` : ''}` : '—'}</span> },
                  {
                    key: 'live',
                    header: 'Location',
                    sortValue: (x) => x.live,
                    cell: (x) => (
                      <span className="inline-flex items-center gap-1.5 text-[13px]" title={x.lastPing ? `Last ping ${relativeTime(x.lastPing)}` : undefined}>
                        <span className={cn('size-2 rounded-full', x.live === 'LIVE' && 'animate-pulse')} style={{ background: LIVE_COLOR[x.live] }} />
                        {LIVE_LABEL[x.live]}
                        {x.lastPing && x.live !== 'LIVE' && <span className="hidden text-[11px] text-ink-3 md:inline">· {relativeTime(x.lastPing)}</span>}
                      </span>
                    ),
                  },
                  {
                    key: 'stops',
                    header: 'Stops',
                    align: 'right',
                    sortValue: (x) => (x.stopsTotal ? x.stopsDone / x.stopsTotal : -1),
                    cell: (x) => (x.stopsTotal ? <span className="tabular text-[13px]">{x.stopsDone}/{x.stopsTotal}</span> : <span className="text-ink-4">—</span>),
                  },
                  { key: 'bat', header: 'Battery', align: 'right', hideBelow: 'md', sortValue: (x) => x.battery ?? -1, cell: (x) => (x.battery !== undefined ? <span className={cn('tabular text-[13px]', x.battery < 20 && 'font-medium text-red-600')}>{x.battery}%</span> : '—') },
                ]}
              />
            </Panel>
            <Panel
              title="Waiting for me"
              description={inbox.length ? `${inbox.length} pending${overdueInbox ? ` · ${overdueInbox} past SLA` : ''}` : 'Nothing pending'}
              actions={
                <Link to="/mgr/approvals" className="text-xs text-brand-700 hover:underline">
                  Approvals inbox
                </Link>
              }
              bodyClassName="p-0"
            >
              {inbox.length ? (
                <ul className="divide-y divide-line">
                  {inbox.slice(0, 7).map((a) => {
                    const over = isStepOverdue(currentStep(a));
                    return (
                      <li key={a.id}>
                        <Link to={`/mgr/approvals?id=${a.id}`} className="flex items-start gap-2.5 px-4 py-2 hover:bg-slate-50">
                          <Inbox size={15} className="mt-0.5 shrink-0 text-ink-4" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium">{a.title}</span>
                            <span className="block truncate text-xs text-ink-3">
                              {REQUEST_TYPES[a.type].label} · {ws.employees.find((e) => e.id === a.requesterId)?.fullName ?? '—'} · {relativeTime(a.createdAt)}
                            </span>
                          </span>
                          {over ? <StatusBadge status="OVERDUE" label="Past SLA" tone="red" /> : <Clock size={13} className="mt-1 shrink-0 text-ink-4" />}
                        </Link>
                      </li>
                    );
                  })}
                  {inbox.length > 7 && (
                    <li className="px-4 py-2 text-xs">
                      <Link to="/mgr/approvals" className="text-brand-700 hover:underline">
                        +{inbox.length - 7} more
                      </Link>
                    </li>
                  )}
                </ul>
              ) : (
                <EmptyState icon={Inbox} title="You're all caught up" compact />
              )}
            </Panel>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            <ChartCard
              className="lg:col-span-2"
              title={`Daily ${term.visits.toLowerCase()}`}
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
            <Panel
              title="Leaderboard"
              description={`KPI score · ${trendNote}`}
              actions={
                <Link to="/mgr/performance" className="text-xs text-brand-700 hover:underline">
                  Details
                </Link>
              }
              bodyClassName="pb-2"
            >
              {cards.length ? <RankingList title="Ranked by score" cards={cards.slice(0, 8)} to={(c) => `/mgr/performance?id=${c.employee.id}`} /> : <EmptyState title={tr('p10.term.noFieldPeople')} compact />}
            </Panel>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel title="Alerts" description={tr('p10.term.mgrAlertsHint')} bodyClassName="p-0">
              <AlertList alerts={alerts} />
            </Panel>
            <Panel
              title="Team on the map"
              description="Simulated GPS feed"
              actions={
                <Link to="/mgr/location" className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline">
                  <MapPin size={12} /> Team location
                </Link>
              }
              bodyClassName="p-0"
            >
              <LiveMiniMap ws={ws} ids={teamIds} height={230} onMarker={(id) => navigate(`/mgr/location?id=${id}`)} />
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
