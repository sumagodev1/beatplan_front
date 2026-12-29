import { useMemo, useState } from 'react';
import { t as tr } from '@/i18n';
import { useNavigate, useSearchParams } from 'react-router';
import { GitCompareArrows, Info, Target, TrendingUp, X } from 'lucide-react';
import type { Employee } from '@/types';
import { computeKpis, dailyVisitSeries, scorecards, KPI_ENGINE, type Scorecard } from '@/lib/kpi';
import { fmtMoneyCompact, fmtNumber, fmtPct } from '@/lib/format';
import { addDays, addMonths, fmtDate, fmtMonth, fmtShortDate, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMe, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import { BarChartX, ChartCard, LineChartX, SERIES } from '@/components/charts';
import { Avatar, Badge, Button, DataTable, Drawer, EmptyState, KeyValue, PageHeader, Panel, Progress, SearchInput, StatusBadge } from '@/components/ui';
import { custName } from '@/components/domain/Common';
import { rangeText, toRange, type RangeState } from '@/features/insights/range';
import { PeriodPicker } from '@/features/insights/PeriodPicker';
import { PeopleBreakdown } from '@/features/insights/widgets/PeopleBreakdown';
import { SEED_KPI_ROWS } from '@/features/insights/widgets/seedRows';
import { useDashboardPeriod } from '@/features/insights/widgets/useDashboardPeriod';
import { toast } from '@/store/toast';

/** Score weights; labels read at render time so they follow the organization's terms. */
const WEIGHTS = [
  { key: 'adherence', label: () => tr('p10.term.beatAdherence'), weight: 35 },
  { key: 'productive', label: () => 'Productive calls', weight: 25 },
  { key: 'attendance', label: () => 'Attendance', weight: 25 },
  { key: 'tasks', label: () => tr('p10.term.taskDiscipline'), weight: 15 },
] as const;

const taskScore = (overdue: number) => (overdue === 0 ? 100 : Math.max(0, 100 - overdue * 20));
const MAX_COMPARE = 4;

export default function PerformancePage() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const tenant = useTenant();
  const scope = useScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // one period in the URL: the people list asks the server, the score cards below still count the sample data
  const { period, setPeriod, days } = useDashboardPeriod();
  const range: RangeState = { preset: 'custom', ...days };
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const r = toRange(range);

  const team = useMemo(() => ws.employees.filter((e) => e.status === 'ACTIVE' && e.id !== me.id && e.workMode !== 'OFFICE' && scope.employeeIds.has(e.id)), [ws.employees, scope.employeeIds, me.id]);
  const cards = useMemo(() => scorecards(ws, team.map((e) => e.id), r).sort((a, b) => b.score - a.score), [ws, team, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = cards.filter((c) => !q.trim() || c.employee.fullName.toLowerCase().includes(q.toLowerCase()) || c.employee.employeeCode.toLowerCase().includes(q.toLowerCase()));
  const teamAvg = cards.length ? Math.round(cards.reduce((s, c) => s + c.score, 0) / cards.length) : 0;

  const month = todayISO().slice(0, 7);
  const targets = ws.targets.filter((t) => t.month === month && team.some((e) => e.id === t.employeeId));
  const drawerCard = cards.find((c) => c.employee.id === params.get('id'));

  const compare = selected.map((id) => cards.find((c) => c.employee.id === id)).filter((c): c is Scorecard => !!c);
  const compareData = [
    { metric: 'Score', ...Object.fromEntries(compare.map((c) => [c.employee.id, c.score])) },
    { metric: 'Adherence %', ...Object.fromEntries(compare.map((c) => [c.employee.id, c.adherencePct])) },
    { metric: 'Productive %', ...Object.fromEntries(compare.map((c) => [c.employee.id, c.productivePct])) },
    { metric: 'Attendance %', ...Object.fromEntries(compare.map((c) => [c.employee.id, c.attendancePct])) },
    ...(compare.some((c) => c.targetPct > 0) ? [{ metric: 'Target %', ...Object.fromEntries(compare.map((c) => [c.employee.id, c.targetPct])) }] : []),
  ];

  return (
    <>
      <PageHeader
        title={tr('p10.term.perfTitle')}
        icon={TrendingUp}
        description={tr('p10.term.perfSubtitle', { n: cards.length, version: KPI_ENGINE.version })}
        actions={
          <Button icon={Target} onClick={() => navigate('/mgr/reports?report=RPT-21')}>
            Scorecard report
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <SearchInput value={q} onChange={setQ} placeholder={tr('p10.term.searchPerson')} className="w-full sm:ml-auto sm:w-64" />
      </div>

      {/* W2: the people of the manager's node, from POST /kpis/breakdown (§2.8a), with the server's total */}
      {me.orgNodeId && (
        <PeopleBreakdown
          testId="perf-people"
          title={tr(SEED_KPI_ROWS['MANAGER.performance'].title)}
          codes={SEED_KPI_ROWS['MANAGER.performance'].codes}
          subject={{ kind: 'NODE', id: me.orgNodeId }}
          period={period}
        />
      )}

      <Panel bodyClassName="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3" className="mb-4">
        <span className="flex items-center gap-1.5 text-[13px] font-medium">
          <Info size={14} className="text-ink-3" /> Score weights
        </span>
        {WEIGHTS.map((w) => (
          <span key={w.key} className="text-[13px] text-ink-2">
            {w.label()} <span className="tabular font-semibold text-ink">{w.weight}%</span>
          </span>
        ))}
        <span className="text-xs text-ink-3">{tr('p10.term.taskDisciplineRule', { avg: teamAvg })}</span>
      </Panel>

      {cards.length === 0 ? (
        <EmptyState title={tr('p10.term.noFieldPeopleScope')} description={tr('p10.term.perfEmptyHint')} />
      ) : (
        <>
          {compare.length >= 2 && (
            <ChartCard
              className="mb-4"
              title={tr('p10.term.comparing', { n: compare.length })}
              description={rangeText(range)}
              actions={
                <Button size="xs" variant="ghost" icon={X} onClick={() => setSelected([])}>
                  Clear
                </Button>
              }
              table={{ columns: ['Metric', ...compare.map((c) => c.employee.fullName)], rows: compareData.map((d) => [d.metric, ...compare.map((c) => Number((d as Record<string, unknown>)[c.employee.id] ?? 0))]) }}
            >
              <BarChartX data={compareData} xKey="metric" series={compare.map((c, i) => ({ key: c.employee.id, label: c.employee.fullName, color: SERIES[i] }))} yDomain={[0, 100]} />
            </ChartCard>
          )}

          <Panel
            title="Scorecards"
            description={compare.length < 2 ? tr('p10.term.compareHint', { max: MAX_COMPARE }) : `${compare.length} selected for comparison`}
            actions={compare.length === 1 ? <Badge icon={<GitCompareArrows size={11} />}>Select one more to compare</Badge> : undefined}
            bodyClassName="p-0"
          >
            <DataTable<Scorecard>
              rows={list}
              rowKey={(c) => c.employee.id}
              selectable
              selected={selected}
              onSelectedChange={(ids) => {
                if (ids.length > MAX_COMPARE) toast.info(tr('p10.term.compareMax', { max: MAX_COMPARE }));
                setSelected(ids.slice(0, MAX_COMPARE));
              }}
              onRowClick={(c) => setParams({ id: c.employee.id })}
              initialSort={{ key: 'score', dir: 'desc' }}
              dense
              pageSize={15}
              columns={[
                {
                  key: 'name',
                  header: term.employee,
                  sortValue: (c) => c.employee.fullName,
                  cell: (c) => (
                    <span className="flex items-center gap-2">
                      <Avatar name={c.employee.fullName} size="xs" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{c.employee.fullName}</span>
                        <span className="block truncate text-[11px] text-ink-3">{c.employee.designation}</span>
                      </span>
                    </span>
                  ),
                },
                { key: 'score', header: 'Score', align: 'right', sortValue: (c) => c.score, cell: (c) => <ScoreCell score={c.score} /> },
                { key: 'adh', header: 'Adherence', align: 'right', sortValue: (c) => c.adherencePct, cell: (c) => <span className="tabular" title={`${c.visitedStops} of ${c.plannedStops} planned stops`}>{fmtPct(c.adherencePct)}</span> },
                { key: 'prod', header: 'Productive', align: 'right', sortValue: (c) => c.productivePct, cell: (c) => <span className="tabular">{fmtPct(c.productivePct)}</span> },
                { key: 'att', header: 'Attendance', align: 'right', sortValue: (c) => c.attendancePct, cell: (c) => <span className="tabular">{fmtPct(c.attendancePct)}</span> },
                { key: 'visits', header: term.visits, align: 'right', hideBelow: 'md', sortValue: (c) => c.completedVisits, cell: (c) => <span className="tabular">{fmtNumber(c.completedVisits)}</span> },
                { key: 'avg', header: 'Avg min', align: 'right', hideBelow: 'lg', sortValue: (c) => c.avgVisitMin, cell: (c) => <span className="tabular">{c.avgVisitMin}</span> },
                { key: 'tasks', header: `${term.tasks} closed / overdue`, align: 'right', hideBelow: 'lg', sortValue: (c) => c.tasksOverdue, cell: (c) => <span className={cn('tabular', c.tasksOverdue > 0 && 'text-red-600')}>{c.tasksClosed} / {c.tasksOverdue}</span> },
                { key: 'order', header: 'Order value', align: 'right', hideBelow: 'xl', sortValue: (c) => c.orderValue, cell: (c) => <span className="tabular">{c.orderValue ? fmtMoneyCompact(c.orderValue, tenant.currency) : '—'}</span> },
                { key: 'target', header: 'Target', align: 'right', hideBelow: 'md', sortValue: (c) => c.targetPct, cell: (c) => <span className="tabular">{c.targetPct ? fmtPct(c.targetPct) : '—'}</span> },
              ]}
            />
          </Panel>

          {targets.length > 0 && (
            <Panel className="mt-4" title="Targets vs achievement" description={`${fmtMonth(month)} · monthly order-value targets`} bodyClassName="p-0">
              <DataTable
                rows={targets}
                rowKey={(t) => t.employeeId}
                dense
                pageSize={10}
                initialSort={{ key: 'pct', dir: 'desc' }}
                columns={[
                  { key: 'emp', header: term.employee, sortValue: (t) => ws.employees.find((e) => e.id === t.employeeId)?.fullName ?? '', cell: (t) => ws.employees.find((e) => e.id === t.employeeId)?.fullName ?? '—' },
                  { key: 'target', header: 'Target', align: 'right', sortValue: (t) => t.target, cell: (t) => <span className="tabular">{fmtMoneyCompact(t.target, tenant.currency)}</span> },
                  { key: 'ach', header: 'Achieved', align: 'right', sortValue: (t) => t.achieved, cell: (t) => <span className="tabular">{fmtMoneyCompact(t.achieved, tenant.currency)}</span> },
                  {
                    key: 'pct',
                    header: 'Achievement',
                    sortValue: (t) => (t.target ? t.achieved / t.target : 0),
                    cell: (t) => {
                      const p = t.target ? Math.round((t.achieved / t.target) * 100) : 0;
                      return (
                        <span className="flex items-center gap-2">
                          <Progress value={Math.min(100, p)} size="sm" className="w-24 sm:w-40" tone={p >= 100 ? 'green' : 'blue'} />
                          <span className="tabular w-10 text-right text-[13px]">{p}%</span>
                        </span>
                      );
                    },
                  },
                ]}
              />
            </Panel>
          )}
        </>
      )}

      <Drawer
        open={!!drawerCard}
        onClose={() => setParams({})}
        width="lg"
        title={drawerCard?.employee.fullName ?? ''}
        description={drawerCard ? `${drawerCard.employee.designation} · ${drawerCard.employee.employeeCode} · ${rangeText(range)}` : undefined}
      >
        {drawerCard && <EmployeeDrill card={drawerCard} range={range} />}
      </Drawer>
    </>
  );
}

function ScoreCell({ score }: { score: number }) {
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-slate-100 sm:block">
        <span className="block h-full rounded-full bg-brand-600" style={{ width: `${score}%` }} />
      </span>
      <span className="tabular w-7 text-right font-semibold">{score}</span>
    </span>
  );
}

function EmployeeDrill({ card, range }: { card: Scorecard; range: RangeState }) {
  const ws = useWorkspace();
  const term = useTerm();
  const tenant = useTenant();
  const e: Employee = card.employee;
  const r = toRange(range);
  const one = useMemo(() => new Set([e.id]), [e.id]);
  const kpi = useMemo(() => computeKpis(ws, { employeeIds: one }, r), [ws, one, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => dailyVisitSeries(ws, { employeeIds: one }, r), [ws, one, r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayISO();
  const weekly = useMemo(
    () =>
      [3, 2, 1, 0].map((w) => {
        const to = addDays(today, -7 * w);
        const from = addDays(to, -6);
        const c = scorecards(ws, [e.id], { from, to })[0];
        return { week: `${fmtShortDate(from)}–${fmtShortDate(to)}`, score: c?.score ?? 0, adherence: c?.adherencePct ?? 0 };
      }),
    [ws, e.id, today],
  );
  const months = [5, 4, 3, 2, 1, 0].map((m) => addMonths(today, -m).slice(0, 7));
  const tgt = months.map((m) => {
    const t = ws.targets.find((x) => x.employeeId === e.id && x.month === m);
    return { month: fmtMonth(m), target: t?.target ?? 0, achieved: t?.achieved ?? 0 };
  });
  const hasTargets = tgt.some((t) => t.target > 0);
  const recent = ws.visits
    .filter((v) => v.employeeId === e.id)
    .sort((a, b) => (b.checkInAt ?? b.date).localeCompare(a.checkInAt ?? a.date))
    .slice(0, 6);

  const comp = [
    { label: tr('p10.term.beatAdherence'), value: kpi.beatAdherencePct, weight: 35, detail: `${kpi.visitedStops} of ${kpi.plannedStops} planned stops` },
    { label: 'Productive calls', value: kpi.productivePct, weight: 25, detail: `${kpi.completedVisits} completed ${term.visits.toLowerCase()}` },
    { label: 'Attendance', value: kpi.attendancePct, weight: 25, detail: `${rangeText(range)}` },
    { label: tr('p10.term.taskDiscipline'), value: taskScore(kpi.tasksOverdue), weight: 15, detail: `${kpi.tasksOverdue} overdue · ${kpi.tasksClosed} closed` },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4 rounded-xl border border-line p-4">
        <div className="text-center">
          <div className="tabular text-3xl font-semibold">{card.score}</div>
          <div className="text-xs text-ink-3">KPI score</div>
        </div>
        <KeyValue
          className="flex-1"
          cols={2}
          items={[
            { label: `${term.customer} coverage`, value: fmtPct(kpi.coveragePct, 1) },
            { label: tr('p10.term.avgVisit'), value: `${kpi.avgVisitMin} min` },
            { label: 'Order value', value: kpi.orderValue ? fmtMoneyCompact(kpi.orderValue, tenant.currency) : '—' },
            { label: 'Target (month)', value: kpi.targetValue ? fmtPct(kpi.targetAchievementPct) : 'No target' },
          ]}
        />
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold">KPI breakdown</h3>
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-xs text-ink-3">
              <th className="py-1.5 font-medium">Component</th>
              <th className="py-1.5 text-right font-medium">Value</th>
              <th className="py-1.5 text-right font-medium">Weight</th>
              <th className="py-1.5 text-right font-medium">Points</th>
            </tr>
          </thead>
          <tbody>
            {comp.map((c) => (
              <tr key={c.label} className="border-b border-line">
                <td className="py-1.5">
                  {c.label}
                  <div className="text-[11px] text-ink-3">{c.detail}</div>
                </td>
                <td className="tabular py-1.5 text-right">{fmtPct(c.value)}</td>
                <td className="tabular py-1.5 text-right text-ink-3">{c.weight}%</td>
                <td className="tabular py-1.5 text-right font-medium">{((c.value * c.weight) / 100).toFixed(1)}</td>
              </tr>
            ))}
            <tr>
              <td className="py-1.5 font-medium" colSpan={3}>
                Total (rounded)
              </td>
              <td className="tabular py-1.5 text-right font-semibold">{card.score}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <ChartCard title={`Daily ${term.visits.toLowerCase()}`} description={rangeText(range)} table={{ columns: ['Date', 'Planned', 'Completed', 'Missed'], rows: series.map((p) => [p.date, p.planned, p.completed, p.missed]) }}>
        <LineChartX
          height={180}
          data={series.map((p) => ({ date: fmtShortDate(p.date), planned: p.planned, completed: p.completed }))}
          xKey="date"
          series={[
            { key: 'planned', label: 'Planned stops', color: SERIES[0] },
            { key: 'completed', label: 'Completed', color: SERIES[2] },
          ]}
        />
      </ChartCard>

      <ChartCard title="Weekly score trend" description="Last 4 weeks" table={{ columns: ['Week', 'Score', 'Adherence %'], rows: weekly.map((w) => [w.week, w.score, w.adherence]) }}>
        <LineChartX
          height={170}
          data={weekly}
          xKey="week"
          yDomain={[0, 100]}
          series={[
            { key: 'score', label: 'Score', color: SERIES[0] },
            { key: 'adherence', label: 'Adherence %', color: SERIES[1] },
          ]}
        />
      </ChartCard>

      {hasTargets && (
        <ChartCard title="Target vs achieved" description="Last 6 months" table={{ columns: ['Month', 'Target', 'Achieved'], rows: tgt.map((t) => [t.month, t.target, t.achieved]) }}>
          <BarChartX
            height={180}
            data={tgt}
            xKey="month"
            yFormat={(v) => fmtMoneyCompact(v, tenant.currency)}
            series={[
              { key: 'target', label: 'Target', color: SERIES[0] },
              { key: 'achieved', label: 'Achieved', color: SERIES[2] },
            ]}
          />
        </ChartCard>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold">Recent {term.visits.toLowerCase()}</h3>
        {recent.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {recent.map((v) => (
              <li key={v.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{custName(ws, v.customerId)}</span>
                  <span className="block text-xs text-ink-3">
                    {fmtDate(v.date)}
                    {v.outcome ? ` · ${v.outcome}` : ''}
                    {v.durationMin ? ` · ${v.durationMin} min` : ''}
                  </span>
                </span>
                <StatusBadge status={v.status} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={`No ${term.visits.toLowerCase()} yet`} compact />
        )}
      </section>
    </div>
  );
}
