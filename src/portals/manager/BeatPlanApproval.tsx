import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, CheckCheck, CheckCircle2, CornerUpLeft, Inbox, Route, Users, XCircle } from 'lucide-react';
import type { Column } from '@/components/ui';
import type { BeatPlan, Employee, Workspace } from '@/types';
import { canAct, currentStep } from '@/lib/approvals';
import { resolvePolicy } from '@/lib/policy';
import { addDays, fmtDateTime, fmtShortDate, fmtWeekday, startOfWeek, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, Checkbox, DataTable, EmptyState, KeyValue, PageHeader, Panel, Progress, StatCard, StatusBadge, Tabs, Timeline } from '@/components/ui';
import { ApprovalRoute, PersonCell, empName } from '@/components/domain/Common';
import { CLASS_TONE, PRIORITY_TONE, lockInstant, pastRelative, pendingApprovalFor, planStats, stopsByDay } from '@/features/field/helpers';
import { decideFor, validatePlan } from '@/features/field/ops';
import { DayRouteMap, PlannedVsActual, classACoverage } from '@/features/field/BeatPlanView';
import { VisitDetailDrawer } from '@/features/field/VisitDetail';

export default function BeatPlanApprovalPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('id', id);
    else next.delete('id');
    setParams(next, { replace: true });
  };
  const [checked, setChecked] = useState<string[]>([]);
  const [visitId, setVisitId] = useState<string | null>(null);
  const canApprove = perms.has('plan.record.approve');

  const teamPlans = useMemo(() => ws.beatPlans.filter((p) => !p.isTemplate && scope.employeeIds.has(p.employeeId) && p.employeeId !== me.id), [ws.beatPlans, scope.employeeIds, me.id]);
  const queue = useMemo(() => teamPlans.filter((p) => p.status === 'SUBMITTED').sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '')), [teamPlans]);
  const actionable = (p: BeatPlan) => {
    const req = pendingApprovalFor(ws, 'BEAT_PLAN', p.id);
    return !!req && canAct(ws, req, me.id);
  };
  const mine = queue.filter(actionable);
  const selected = (openId ? ws.beatPlans.find((p) => p.id === openId && scope.employeeIds.has(p.employeeId)) : undefined) ?? mine[0] ?? queue[0];

  useEffect(() => setChecked((c) => c.filter((id) => mine.some((p) => p.id === id))), [mine.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const decide = async (plan: BeatPlan, decision: 'APPROVED' | 'REJECTED' | 'RETURNED') => {
    let comment: string | undefined;
    if (decision !== 'APPROVED') {
      const r = await confirmWithReason({
        title: decision === 'REJECTED' ? `Reject ${plan.code}?` : `Return ${plan.code} for changes?`,
        message: decision === 'RETURNED' ? 'The plan goes back to draft so the requester can edit and resubmit.' : 'The requester is notified with your comment.',
        requireReason: 'Comment for the requester',
        confirmLabel: decision === 'REJECTED' ? 'Reject' : 'Return',
        tone: decision === 'REJECTED' ? 'danger' : 'primary',
      });
      if (r === null) return;
      comment = r;
    }
    let msg = '';
    const ok = mutateWs((d) => (msg = decideFor(d as Workspace, me.id, 'BEAT_PLAN', plan.id, decision, comment)), {
      audit: { module: 'Beat plans', action: `beat_plan.${decision.toLowerCase()}`, target: plan.code, after: { decision, comment, employee: empName(ws, plan.employeeId) } },
    });
    if (ok) {
      toast.success(msg, `${plan.code} · ${empName(ws, plan.employeeId)}`);
      const next = mine.find((p) => p.id !== plan.id);
      setOpen(next?.id ?? null);
    }
  };

  const bulkApprove = () => {
    const ids = checked.slice();
    let done = 0;
    const ok = mutateWs(
      (d) => {
        for (const id of ids) {
          decideFor(d as Workspace, me.id, 'BEAT_PLAN', id, 'APPROVED', 'Bulk approved');
          done++;
        }
      },
      { audit: { module: 'Beat plans', action: 'beat_plan.bulk_approved', target: `${ids.length} plans`, after: { codes: ids.map((id) => ws.beatPlans.find((p) => p.id === id)?.code) } } },
    );
    if (ok) {
      toast.success(`${done} ${term.beatPlans.toLowerCase()} approved`);
      setChecked([]);
    }
  };

  const late = queue.filter((p) => p.submittedAt && p.lockAt && p.submittedAt > p.lockAt).length;

  return (
    <>
      <PageHeader icon={Route} title={`${term.beatPlan} approval`} description={`Review ${term.beatPlans.toLowerCase()} submitted by your team: route by day, class A coverage and policy checks. Decisions run through the approval engine.`} />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Awaiting you" value={mine.length} icon={Inbox} />
        <StatCard label="Submitted (team)" value={queue.length} hint={`${queue.length - mine.length} at another level`} />
        <StatCard label="Late submissions" value={late} icon={AlertTriangle} hint="after lock time" />
        <StatCard label="Team members" value={ws.employees.filter((e) => scope.employeeIds.has(e.id) && e.id !== me.id && e.status === 'ACTIVE').length} icon={Users} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Panel
          title="Queue"
          description="Oldest first"
          actions={
            mine.length > 0 && (
              <Button size="xs" variant="primary" icon={CheckCheck} disabled={!checked.length || !canApprove} onClick={bulkApprove} title={canApprove ? undefined : 'Requires plan.record.approve'}>
                Approve {checked.length || ''}
              </Button>
            )
          }
        >
          {queue.length === 0 ? (
            <EmptyState compact icon={CheckCircle2} title="All caught up" description={`No submitted ${term.beatPlans.toLowerCase()} in your scope.`} />
          ) : (
            <>
              {mine.length > 1 && (
                <div className="border-b border-line px-4 py-2">
                  <Checkbox checked={checked.length === mine.length} indeterminate={checked.length > 0 && checked.length < mine.length} onChange={(v) => setChecked(v ? mine.map((p) => p.id) : [])} label={`Select all ${mine.length} awaiting you`} />
                </div>
              )}
              <ul className="max-h-[640px] divide-y divide-line overflow-y-auto">
                {queue.map((p) => {
                  const st = planStats(p);
                  const can = actionable(p);
                  const req = pendingApprovalFor(ws, 'BEAT_PLAN', p.id);
                  const step = req ? currentStep(req) : undefined;
                  const isLate = p.submittedAt && p.lockAt && p.submittedAt > p.lockAt;
                  return (
                    <li key={p.id} className={cn('flex items-start gap-2.5 px-4 py-2.5', selected?.id === p.id && 'bg-brand-50/60')}>
                      {can ? <Checkbox checked={checked.includes(p.id)} onChange={(v) => setChecked((c) => (v ? [...c, p.id] : c.filter((x) => x !== p.id)))} /> : <span className="w-4" />}
                      <button type="button" onClick={() => setOpen(p.id)} className="min-w-0 flex-1 text-left">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium">{empName(ws, p.employeeId)}</span>
                          {isLate && <Badge tone="amber">late</Badge>}
                        </div>
                        <div className="truncate text-xs text-ink-3">
                          {p.code} · {fmtShortDate(p.startDate)}–{fmtShortDate(p.endDate)} · {st.total} stops / {st.days} days
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink-3">
                          {can ? <span className="font-medium text-brand-700">Your decision</span> : `Waiting on ${step?.approverIds.map((id) => empName(ws, id)).join(', ') || 'another level'}`} · {pastRelative(p.submittedAt)}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Panel>

        {selected ? <ReviewPanel ws={ws} plan={selected} canDecide={canApprove && actionable(selected)} onDecide={decide} onOpenVisit={setVisitId} /> : <Panel><EmptyState icon={Route} title="Pick a plan to review" /></Panel>}
      </div>

      <TeamWeek ws={ws} plans={teamPlans} onOpen={setOpen} />
      <VisitDetailDrawer visitId={visitId} onClose={() => setVisitId(null)} portal="MANAGER" />
    </>
  );
}

function ReviewPanel({ ws, plan, canDecide, onDecide, onOpenVisit }: { ws: Workspace; plan: BeatPlan; canDecide: boolean; onDecide: (p: BeatPlan, d: 'APPROVED' | 'REJECTED' | 'RETURNED') => void; onOpenVisit: (id: string) => void }) {
  const term = useTerm();
  const days = stopsByDay(plan);
  const [day, setDay] = useState<string>('');
  const [tab, setTab] = useState<'route' | 'actual' | 'history'>('route');
  useEffect(() => {
    setDay(days[0]?.[0] ?? '');
    setTab(plan.status === 'SUBMITTED' || plan.status === 'DRAFT' ? 'route' : 'actual');
  }, [plan.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dayStops = days.find(([d]) => d === day)?.[1] ?? [];
  const st = planStats(plan);
  const cov = classACoverage(ws, plan);
  const issues = validatePlan(ws, plan);
  const pol = resolvePolicy(ws, plan.employeeId).effective.beat;
  const req = pendingApprovalFor(ws, 'BEAT_PLAN', plan.id) ?? ws.approvals.find((a) => a.type === 'BEAT_PLAN' && a.refId === plan.id);
  const isLate = plan.submittedAt && plan.submittedAt > (plan.lockAt ?? lockInstant(plan, pol.lockTime, pol.lockDaysBefore));

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {plan.name} <StatusBadge status={plan.status} />
        </span>
      }
      description={`${plan.code} · ${empName(ws, plan.employeeId)} · ${fmtShortDate(plan.startDate)} – ${fmtShortDate(plan.endDate)}`}
      actions={
        canDecide && (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="ghost" icon={CornerUpLeft} onClick={() => onDecide(plan, 'RETURNED')}>
              Return
            </Button>
            <Button size="sm" variant="danger" icon={XCircle} onClick={() => onDecide(plan, 'REJECTED')}>
              Reject
            </Button>
            <Button size="sm" variant="success" icon={CheckCircle2} onClick={() => onDecide(plan, 'APPROVED')}>
              Approve
            </Button>
          </div>
        )
      }
    >
      <div className="grid grid-cols-2 gap-3 border-b border-line p-4 sm:grid-cols-4">
        <Mini label="Stops" value={`${st.total}`} sub={`${st.days} days · max ${pol.maxStopsPerDay}/day`} />
        <Mini label="Class A coverage" value={`${cov.planned}/${cov.owned}`} sub="owned A planned" tone={cov.owned && cov.planned < cov.owned ? 'warn' : undefined} />
        <Mini label="Submitted" value={pastRelative(plan.submittedAt)} sub={isLate ? 'after lock time' : plan.submittedAt ? fmtDateTime(plan.submittedAt) : undefined} tone={isLate ? 'warn' : undefined} />
        <Mini label="Adherence" value={st.due ? `${st.adherencePct}%` : '—'} sub={st.due ? `${st.visited} of ${st.due} due` : 'not started'} />
      </div>
      {issues.length > 0 && (
        <div className="space-y-1.5 border-b border-line p-4">
          {issues.slice(0, 4).map((i, k) => (
            <Callout key={k} tone={i.level === 'error' ? 'danger' : 'warning'}>
              {i.text}
            </Callout>
          ))}
        </div>
      )}
      {plan.notes && <div className="border-b border-line px-4 py-2 text-[13px] text-ink-2">Note: “{plan.notes}”</div>}
      <div className="border-b border-line px-4 pt-1">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { key: 'route', label: 'Route by day' },
            { key: 'actual', label: 'Planned vs actual' },
            { key: 'history', label: 'Approval & history' },
          ]}
        />
      </div>
      {tab === 'route' && (
        <div className="p-4">
          {days.length === 0 ? (
            <EmptyState compact title="No stops" />
          ) : (
            <>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {days.map(([d, s]) => (
                  <button key={d} type="button" onClick={() => setDay(d)} className={cn('rounded-lg border px-2.5 py-1 text-xs', d === day ? 'border-brand-500 bg-brand-50 font-medium text-brand-800' : 'border-line text-ink-2 hover:bg-slate-50')}>
                    {fmtWeekday(d)} · {s.length}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <ol className="divide-y divide-line rounded-lg border border-line">
                  {dayStops.map((s) => {
                    const c = ws.customers.find((x) => x.id === s.customerId);
                    return (
                      <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[11px] font-semibold text-white">{s.sequence}</span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{c?.name ?? term.customer}</div>
                          <div className="truncate text-xs text-ink-3">
                            {s.windowStart}–{s.windowEnd} · {s.purpose}
                          </div>
                        </div>
                        {c && <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>}
                        <Badge tone={PRIORITY_TONE[s.priority]}>{s.priority.toLowerCase()}</Badge>
                      </li>
                    );
                  })}
                </ol>
                <DayRouteMap ws={ws} stops={dayStops} height={300} />
              </div>
            </>
          )}
        </div>
      )}
      {tab === 'actual' && (
        <div className="p-4">
          <PlannedVsActual ws={ws} plan={plan} onOpenVisit={onOpenVisit} />
        </div>
      )}
      {tab === 'history' && (
        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
          <div>{req ? <ApprovalRoute ws={ws} req={req} /> : <div className="text-xs text-ink-3">No approval request.</div>}</div>
          <Timeline items={plan.history.slice().reverse().map((h, i) => ({ id: String(i), title: h.text, meta: `${fmtDateTime(h.at)} · ${h.actor}` }))} />
        </div>
      )}
    </Panel>
  );
}

function Mini({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'warn' }) {
  return (
    <div>
      <div className="text-xs text-ink-3">{label}</div>
      <div className={cn('text-lg font-semibold tabular', tone === 'warn' && 'text-amber-700')}>{value}</div>
      {sub && <div className={cn('text-[11px]', tone === 'warn' ? 'text-amber-700' : 'text-ink-3')}>{sub}</div>}
    </div>
  );
}

interface WeekRow {
  emp: Employee;
  plan?: BeatPlan;
  planned: number;
  visited: number;
  missed: number;
  due: number;
  adherence: number;
}

function TeamWeek({ ws, plans, onOpen }: { ws: Workspace; plans: BeatPlan[]; onOpen: (id: string) => void }) {
  const term = useTerm();
  const scope = useScope();
  const me = useMe();
  const week = startOfWeek(todayISO());
  const weekEnd = addDays(week, 6);
  const rows: WeekRow[] = ws.employees
    .filter((e) => scope.employeeIds.has(e.id) && e.id !== me.id && e.status === 'ACTIVE' && e.workMode !== 'OFFICE')
    .map((emp) => {
      const plan = plans.find((p) => p.employeeId === emp.id && p.startDate <= weekEnd && p.endDate >= week && !['DRAFT', 'REJECTED'].includes(p.status)) ?? plans.find((p) => p.employeeId === emp.id && p.startDate <= weekEnd && p.endDate >= week);
      const stops = plan ? plan.stops.filter((s) => s.date >= week && s.date <= weekEnd) : [];
      const visited = stops.filter((s) => s.status === 'VISITED').length;
      const missed = stops.filter((s) => s.status === 'MISSED').length;
      const due = stops.filter((s) => s.date < todayISO() || s.status !== 'PLANNED').length;
      return { emp, plan, planned: stops.length, visited, missed, due, adherence: due ? Math.round((visited / due) * 100) : 0 };
    });
  const columns: Column<WeekRow>[] = [
    { key: 'emp', header: term.employee, sortValue: (r) => r.emp.fullName, cell: (r) => <PersonCell name={r.emp.fullName} sub={r.emp.designation} /> },
    { key: 'plan', header: 'Plan', sortValue: (r) => r.plan?.status ?? '', cell: (r) => (r.plan ? <span className="flex items-center gap-1.5 text-xs">{r.plan.code} <StatusBadge status={r.plan.status} /></span> : <Badge tone="red">No plan</Badge>) },
    { key: 'planned', header: 'Planned', align: 'right', sortValue: (r) => r.planned, cell: (r) => <span className="tabular">{r.planned}</span> },
    { key: 'visited', header: 'Visited', align: 'right', sortValue: (r) => r.visited, cell: (r) => <span className="tabular">{r.visited}</span>, hideBelow: 'sm' },
    { key: 'missed', header: 'Missed', align: 'right', sortValue: (r) => r.missed, cell: (r) => <span className={cn('tabular', r.missed > 0 && 'text-red-600')}>{r.missed}</span>, hideBelow: 'sm' },
    {
      key: 'adh',
      header: 'Adherence',
      sortValue: (r) => r.adherence,
      cell: (r) =>
        r.due ? (
          <div className="flex w-32 items-center gap-2">
            <Progress value={r.adherence} size="sm" tone={r.adherence >= 80 ? 'green' : r.adherence >= 60 ? 'amber' : 'red'} className="flex-1" />
            <span className="w-9 text-right text-xs tabular">{r.adherence}%</span>
          </div>
        ) : (
          <span className="text-xs text-ink-4">—</span>
        ),
    },
  ];
  return (
    <Panel className="mt-4" title="Team planned vs actual — this week" description={`${fmtShortDate(week)} – ${fmtShortDate(weekEnd)} · click a row to review the plan`}>
      <KeyValue
        cols={4}
        className="border-b border-line p-4"
        items={[
          { label: 'Planned stops', value: rows.reduce((s, r) => s + r.planned, 0) },
          { label: 'Visited', value: rows.reduce((s, r) => s + r.visited, 0) },
          { label: 'Missed', value: rows.reduce((s, r) => s + r.missed, 0) },
          { label: 'Without a plan', value: rows.filter((r) => !r.plan).length },
        ]}
      />
      <DataTable rows={rows} columns={columns} rowKey={(r) => r.emp.id} onRowClick={(r) => r.plan && onOpen(r.plan.id)} initialSort={{ key: 'adh', dir: 'asc' }} pageSize={12} />
    </Panel>
  );
}
