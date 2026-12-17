import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  AlertTriangle, ArrowDown, ArrowUp, CalendarClock, CheckCircle2, Copy, CornerUpLeft, GripVertical, Lock, Plus, Route, Save, Send, Trash2,
  UserRoundCog, XCircle,
} from 'lucide-react';
import type { BeatStop, Priority, Workspace } from '@/types';
import { canAct } from '@/lib/approvals';
import { resolvePolicy } from '@/lib/policy';
import { dateRange, dayOfWeek, fmtDate, fmtDateTime, fmtWeekday, nowISO, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs, useWriteBlock } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { useMe, usePerms, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, EmptyState, Input, PageHeader, Panel, Select, SimulatedBadge, StatusBadge, Tabs, Timeline, type Crumb } from '@/components/ui';
import { ApprovalRoute, empName } from '@/components/domain/Common';
import { CLASS_TONE, PERIOD_LABEL, RECURRENCE_LABEL, isPlanEditable, lockInstant, planStats, pendingApprovalFor, approvalFor, stopsByDay } from './helpers';
import { addStops, decideFor, removeStop, reorderDay, requestPlanChange, submitPlan, updateStop, validatePlan } from './ops';
import { classACoverage, DayRouteMap, PlannedVsActual } from './BeatPlanView';
import { CustomerPicker } from './CustomerPicker';
import { CopyPlanDialog, ReassignPlanDialog, ReschedulePlanDialog } from './PlanDialogs';
import { VisitDetailDrawer } from './VisitDetail';

export type PlanMode = 'ORG' | 'EMPLOYEE';

/** Full beat-plan editor: day sequencing (drag & drop), route map, validation, submission, approval and planned-vs-actual. */
export function BeatPlanWorkspace({ planId, mode, breadcrumbs, basePath }: { planId: string; mode: PlanMode; breadcrumbs: Crumb[]; basePath: (id: string) => string }) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const term = useTerm();
  const block = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const plan = ws.beatPlans.find((p) => p.id === planId);
  const tab = (params.get('tab') as 'plan' | 'actual' | 'approval') ?? 'plan';
  const setTab = (t: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };
  const [day, setDay] = useState<string>('');
  const [picker, setPicker] = useState(false);
  const [dialog, setDialog] = useState<'copy' | 'reassign' | 'reschedule' | null>(null);
  const [selectedStop, setSelectedStop] = useState<string | null>(null);
  const [visitId, setVisitId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const days = useMemo(() => {
    if (!plan) return [];
    const withStops = new Set(plan.stops.map((s) => s.date));
    return dateRange(plan.startDate, plan.endDate).filter((d) => dayOfWeek(d) !== 0 || withStops.has(d));
  }, [plan]);
  useEffect(() => {
    if (plan && (!day || !days.includes(day))) setDay(days.includes(todayISO()) ? todayISO() : days[0] ?? plan.startDate);
  }, [plan, days, day]);

  if (!plan) {
    return (
      <>
        <PageHeader title={term.beatPlan} breadcrumbs={breadcrumbs} />
        <EmptyState icon={Route} title={`${term.beatPlan} not found`} description="It may have been deleted, or it belongs to another tenant." />
      </>
    );
  }

  const actor = { id: me.id, name: me.fullName };
  const owner = plan.employeeId === me.id;
  const editableState = isPlanEditable(plan);
  const canEditRights = mode === 'ORG' ? perms.has('plan.record.create') : owner && perms.has('plan.record.create');
  const editable = editableState && canEditRights && !block;
  const canSubmit = editable && !plan.isTemplate && (perms.has('plan.record.submit') || perms.isOrgAdmin);
  const pending = pendingApprovalFor(ws, 'BEAT_PLAN', plan.id);
  const latestApproval = approvalFor(ws, 'BEAT_PLAN', plan.id);
  const mayDecide = !!pending && canAct(ws, pending, me.id) && (perms.has('plan.record.approve') || perms.isOrgAdmin);
  const pol = resolvePolicy(ws, plan.employeeId).effective.beat;
  const lock = lockInstant(plan, pol.lockTime, pol.lockDaysBefore);
  const issues = validatePlan(ws, plan);
  const st = planStats(plan);
  const cover = classACoverage(ws, plan);
  const dayStops = plan.stops.filter((s) => s.date === day).sort((a, b) => a.sequence - b.sequence);
  const stopsPerDay = stopsByDay(plan);

  const run = (fn: (d: Workspace) => void, audit?: { action: string; after?: unknown }, success?: string) => {
    const ok = mutateWs((d) => fn(d as Workspace), audit ? { audit: { module: 'Beat plans', action: audit.action, target: plan.code, after: audit.after } } : {});
    if (ok && success) toast.success(success);
    return ok;
  };

  const onDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = dayStops.map((s) => s.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    run((d) => reorderDay(d, plan.id, day, ids));
  };
  const move = (stop: BeatStop, dir: -1 | 1) => {
    const ids = dayStops.map((s) => s.id);
    const i = ids.indexOf(stop.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run((d) => reorderDay(d, plan.id, day, ids));
  };

  const submit = async () => {
    let result = '';
    const ok = mutateWs(
      (d) => {
        result = submitPlan(d as Workspace, actor, plan.id);
      },
      { audit: { module: 'Beat plans', action: 'beat_plan.submitted', target: plan.code, after: { stops: plan.stops.length } } },
    );
    if (ok) toast.success(result === 'AUTO' ? `${term.beatPlan} approved automatically` : `${term.beatPlan} submitted`, result === 'AUTO' ? 'Policy does not require approval.' : 'Routed to the approver resolved by the approval rule.');
  };

  const decidePlan = async (decision: 'APPROVED' | 'REJECTED' | 'RETURNED') => {
    let comment: string | undefined;
    if (decision !== 'APPROVED') {
      const r = await confirmWithReason({ title: decision === 'REJECTED' ? `Reject ${plan.code}?` : `Return ${plan.code} for changes?`, requireReason: 'Comment for the requester', confirmLabel: decision === 'REJECTED' ? 'Reject' : 'Return', tone: decision === 'REJECTED' ? 'danger' : 'primary' });
      if (r === null) return;
      comment = r;
    }
    let msg = '';
    const ok = mutateWs(
      (d) => {
        msg = decideFor(d as Workspace, me.id, 'BEAT_PLAN', plan.id, decision, comment);
      },
      { audit: { module: 'Beat plans', action: `beat_plan.${decision.toLowerCase()}`, target: plan.code, after: { decision, comment } } },
    );
    if (ok) toast.success(msg);
  };

  const reopen = async () => {
    const r = await confirmWithReason({ title: 'Request a change to this plan?', message: 'The plan goes back to draft; after editing you must submit it again for approval.', requireReason: 'What needs to change?', confirmLabel: 'Reopen as draft' });
    if (r === null) return;
    run((d) => requestPlanChange(d, actor, plan.id, r), { action: 'beat_plan.change_requested', after: { reason: r } }, 'Plan reopened as draft');
  };

  const editBlockedReason = block ?? (!editableState ? `A ${plan.status.toLowerCase().replace('_', ' ')} plan is locked for editing` : !canEditRights ? 'You do not have permission plan.record.create for this plan' : null);

  return (
    <>
      <PageHeader
        breadcrumbs={breadcrumbs}
        icon={Route}
        title={plan.name}
        badge={
          <span className="flex items-center gap-1.5">
            <StatusBadge status={plan.status} />
            {plan.isTemplate && <Badge tone="violet">Template</Badge>}
          </span>
        }
        description={
          <span>
            <span className="font-mono">{plan.code}</span> · {empName(ws, plan.employeeId)} · {PERIOD_LABEL[plan.period]} · {fmtDate(plan.startDate)} → {fmtDate(plan.endDate)} · {RECURRENCE_LABEL[plan.recurrence]}
          </span>
        }
        actions={
          <>
            {mode === 'ORG' && (perms.has('plan.record.create') || perms.isOrgAdmin) && (
              <Button size="sm" icon={Copy} onClick={() => setDialog('copy')} disabled={!!block}>
                Copy
              </Button>
            )}
            {mode === 'ORG' && plan.status !== 'COMPLETED' && !plan.isTemplate && (
              <>
                <Button size="sm" icon={UserRoundCog} onClick={() => setDialog('reassign')} disabled={!!block || !perms.has('exception.record.action')} title={perms.has('exception.record.action') ? undefined : 'Requires exception.record.action'}>
                  Reassign
                </Button>
                <Button size="sm" icon={CalendarClock} onClick={() => setDialog('reschedule')} disabled={!!block || !perms.has('exception.record.action')} title={perms.has('exception.record.action') ? undefined : 'Requires exception.record.action'}>
                  Reschedule
                </Button>
              </>
            )}
            {mode === 'EMPLOYEE' && owner && ['APPROVED', 'SUBMITTED'].includes(plan.status) && plan.startDate > todayISO() && (
              <Button size="sm" icon={CornerUpLeft} onClick={reopen} disabled={!!block}>
                Request change
              </Button>
            )}
            {editable && (
              <Button size="sm" icon={Save} onClick={() => run((d) => d.beatPlans.find((p) => p.id === plan.id)!.history.push({ at: nowISO(), actor: me.fullName, text: 'Draft saved' }), undefined, 'Draft saved')}>
                Save draft
              </Button>
            )}
            {canSubmit && (
              <Button size="sm" variant="primary" icon={Send} onClick={submit} disabled={issues.some((i) => i.level === 'error')} title={issues.find((i) => i.level === 'error')?.text}>
                {pol.approvalRequired ? 'Submit for approval' : 'Submit'}
              </Button>
            )}
            {mayDecide && (
              <>
                <Button size="sm" icon={CornerUpLeft} onClick={() => decidePlan('RETURNED')}>
                  Return
                </Button>
                <Button size="sm" variant="danger" icon={XCircle} onClick={() => decidePlan('REJECTED')}>
                  Reject
                </Button>
                <Button size="sm" variant="success" icon={CheckCircle2} onClick={() => decidePlan('APPROVED')}>
                  Approve
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Stops" value={st.total} hint={`${st.days} day(s)`} />
        <Kpi label="Visited" value={st.visited} hint={`${st.missed} missed`} />
        <Kpi label="Adherence" value={`${st.adherencePct}%`} hint="visited ÷ due stops" />
        <Kpi label="Class A coverage" value={`${cover.planned}/${cover.owned}`} hint={`A-class ${term.customers.toLowerCase()} planned`} />
        <Kpi label="Lock time" value={fmtDateTime(lock)} hint={nowISO() > lock ? 'Passed' : 'Edits allowed until'} small />
      </div>

      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'plan', label: 'Plan & sequence', icon: Route },
          { key: 'actual', label: 'Planned vs actual', icon: CheckCircle2, hidden: plan.isTemplate },
          { key: 'approval', label: 'Approval & history', icon: Send, count: pending ? 1 : undefined },
        ]}
      />

      {tab === 'plan' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Panel
            title={day ? fmtWeekday(day) + (day === todayISO() ? ' · Today' : '') : 'Day'}
            description={editable ? 'Drag rows (or use the arrows) to set the visiting sequence. Changes save automatically.' : editBlockedReason ?? undefined}
            actions={
              editable ? (
                <Button size="sm" variant="primary" icon={Plus} onClick={() => setPicker(true)} disabled={dayStops.length >= pol.maxStopsPerDay}>
                  Add {term.customers.toLowerCase()}
                </Button>
              ) : (
                <Badge tone="neutral" icon={<Lock size={11} />}>
                  Read-only
                </Badge>
              )
            }
          >
            <div className="flex gap-1.5 overflow-x-auto border-b border-line px-3 py-2">
              {days.map((d) => {
                const n = plan.stops.filter((s) => s.date === d).length;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDay(d)}
                    className={cn('flex shrink-0 flex-col items-center rounded-lg border px-2.5 py-1 text-xs', d === day ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-line text-ink-2 hover:bg-slate-50', d === todayISO() && d !== day && 'border-brand-200')}
                  >
                    <span className="font-medium">{fmtWeekday(d).split(',')[0]}</span>
                    <span className={cn('tabular text-[11px]', n > pol.maxStopsPerDay ? 'text-red-600' : 'text-ink-3')}>{n} stops</span>
                  </button>
                );
              })}
            </div>
            {dayStops.length === 0 ? (
              <EmptyState compact icon={Route} title="No stops on this day" description={editable ? `Add ${term.customers.toLowerCase()} from the employee's ${term.territories.toLowerCase()}.` : undefined} />
            ) : (
              <ol className="divide-y divide-line">
                {dayStops.map((s, i) => {
                  const c = ws.customers.find((x) => x.id === s.customerId);
                  const v = s.visitId ? ws.visits.find((x) => x.id === s.visitId) : undefined;
                  return (
                    <li
                      key={s.id}
                      draggable={editable}
                      onDragStart={(e: DragEvent) => {
                        setDragId(s.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        if (!editable) return;
                        e.preventDefault();
                        setOverId(s.id);
                      }}
                      onDragLeave={() => setOverId((o) => (o === s.id ? null : o))}
                      onDrop={(e) => {
                        e.preventDefault();
                        onDrop(s.id);
                        setDragId(null);
                        setOverId(null);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverId(null);
                      }}
                      onClick={() => setSelectedStop(s.id)}
                      className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5', selectedStop === s.id && 'bg-brand-50/50', dragId === s.id && 'opacity-50', overId === s.id && dragId !== s.id && 'border-t-2 border-t-brand-500')}
                    >
                      {editable && <GripVertical size={15} className="shrink-0 cursor-grab text-ink-4" aria-label="Drag to reorder" />}
                      <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white', s.status === 'VISITED' ? 'bg-emerald-600' : s.status === 'MISSED' ? 'bg-red-600' : 'bg-brand-600')}>{s.sequence}</span>
                      <div className="min-w-[160px] flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium">{c?.name ?? 'Unknown'}</span>
                          {c && <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>}
                          {s.status !== 'PLANNED' && <StatusBadge status={s.status} />}
                        </div>
                        <div className="truncate text-xs text-ink-3">{c?.address}</div>
                      </div>
                      {editable ? (
                        <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <Input inputSize="sm" type="time" value={s.windowStart} className="w-[104px]" onChange={(e) => run((d) => updateStop(d, plan.id, s.id, { windowStart: e.target.value, windowEnd: s.windowEnd }))} aria-label="Window start" />
                          <span className="text-xs text-ink-3">–</span>
                          <Input inputSize="sm" type="time" value={s.windowEnd} className="w-[104px]" onChange={(e) => run((d) => updateStop(d, plan.id, s.id, { windowStart: s.windowStart, windowEnd: e.target.value }))} aria-label="Window end" />
                          <Select selectSize="sm" value={s.priority} className="w-[104px]" onChange={(v) => run((d) => updateStop(d, plan.id, s.id, { priority: v as Priority }))} options={[{ value: 'HIGH', label: 'High' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'LOW', label: 'Low' }]} aria-label="Priority" />
                          <div className="flex">
                            <button type="button" className="rounded p-1 text-ink-3 hover:bg-slate-100 disabled:opacity-30" disabled={i === 0} onClick={() => move(s, -1)} aria-label="Move up">
                              <ArrowUp size={14} />
                            </button>
                            <button type="button" className="rounded p-1 text-ink-3 hover:bg-slate-100 disabled:opacity-30" disabled={i === dayStops.length - 1} onClick={() => move(s, 1)} aria-label="Move down">
                              <ArrowDown size={14} />
                            </button>
                            <button type="button" className="rounded p-1 text-red-600 hover:bg-red-50" onClick={() => run((d) => removeStop(d, plan.id, s.id))} aria-label="Remove stop">
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-ink-3">
                          <span className="tabular">
                            {s.windowStart}–{s.windowEnd}
                          </span>
                          <Badge tone={s.priority === 'HIGH' ? 'red' : s.priority === 'MEDIUM' ? 'amber' : 'neutral'}>{s.priority.toLowerCase()}</Badge>
                          {v && (
                            <button type="button" className="font-medium text-brand-700 hover:underline" onClick={(e) => { e.stopPropagation(); setVisitId(v.id); }}>
                              {term.visit}
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>

          <div className="space-y-4">
            <Panel title="Route for the day" actions={<SimulatedBadge label="Simulated map" />} bodyClassName="p-3">
              <DayRouteMap ws={ws} stops={dayStops} height={300} selectedStopId={selectedStop} onSelect={setSelectedStop} />
            </Panel>
            <Panel title="Policy checks" description={`Effective beat policy for ${empName(ws, plan.employeeId)}: max ${pol.maxStopsPerDay} stops/day · lock ${pol.lockDaysBefore} day(s) before start at ${pol.lockTime} · ${pol.approvalRequired ? 'approval required' : 'no approval needed'}`} bodyClassName="p-3 space-y-2">
              {issues.length === 0 ? (
                <Callout tone="success">All checks passed.</Callout>
              ) : (
                issues.slice(0, 6).map((i, k) => (
                  <Callout key={k} tone={i.level === 'error' ? 'danger' : 'warning'} icon={AlertTriangle}>
                    {i.text}
                  </Callout>
                ))
              )}
              <div className="pt-1">
                <div className="mb-1 text-xs font-medium text-ink-3">Stops per day</div>
                <div className="flex items-end gap-1.5">
                  {stopsPerDay.map(([d, list]) => (
                    <div key={d} className="flex flex-1 flex-col items-center gap-1" title={`${fmtWeekday(d)}: ${list.length}`}>
                      <div className="flex h-14 w-full items-end rounded bg-slate-50">
                        <div className={cn('w-full rounded-t', list.length > pol.maxStopsPerDay ? 'bg-red-500' : 'bg-brand-500')} style={{ height: `${Math.min(100, (list.length / Math.max(pol.maxStopsPerDay, 1)) * 100)}%` }} />
                      </div>
                      <span className="text-[10px] text-ink-3">{fmtWeekday(d).slice(0, 3)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {tab === 'actual' && (
        <Panel title="Planned vs actual" description={`Each planned stop compared with the ${term.visit.toLowerCase()} recorded against it.`} bodyClassName="p-4">
          <PlannedVsActual ws={ws} plan={plan} onOpenVisit={setVisitId} />
        </Panel>
      )}

      {tab === 'approval' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Approval route" description={latestApproval ? `${latestApproval.code} · rule “${latestApproval.ruleName}”` : undefined} bodyClassName="p-4">
            {latestApproval ? <ApprovalRoute ws={ws} req={latestApproval} /> : <EmptyState compact title="Not submitted yet" description={pol.approvalRequired ? 'Submitting routes the plan up the reporting hierarchy as configured in the approval rules.' : 'Policy: plans are auto-approved on submit.'} />}
          </Panel>
          <Panel title="History" bodyClassName="p-4">
            <Timeline items={plan.history.slice().reverse().map((h, i) => ({ id: String(i), title: h.text, meta: `${h.actor} · ${fmtDateTime(h.at)}` }))} />
          </Panel>
        </div>
      )}

      <CustomerPicker ws={ws} open={picker} onClose={() => setPicker(false)} employeeId={plan.employeeId} exclude={dayStops.map((s) => s.customerId)} title={`Add ${term.customers.toLowerCase()} · ${day ? fmtWeekday(day) : ''}`} onConfirm={(ids) => run((d) => addStops(d, plan.id, ids.map((customerId) => ({ customerId, date: day }))), undefined, `${ids.length} stop(s) added`)} />
      <CopyPlanDialog ws={ws} plan={dialog === 'copy' ? plan : null} open={dialog === 'copy'} onClose={() => setDialog(null)} basePath={basePath} />
      <ReassignPlanDialog ws={ws} plan={dialog === 'reassign' ? plan : null} open={dialog === 'reassign'} onClose={() => setDialog(null)} />
      <ReschedulePlanDialog ws={ws} plan={dialog === 'reschedule' ? plan : null} open={dialog === 'reschedule'} onClose={() => setDialog(null)} />
      <VisitDetailDrawer visitId={visitId} onClose={() => setVisitId(null)} portal={mode === 'ORG' ? 'ORG' : 'EMPLOYEE'} />
    </>
  );
}

function Kpi({ label, value, hint, small }: { label: string; value: React.ReactNode; hint?: string; small?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-surface px-3.5 py-2.5 shadow-card">
      <div className="truncate text-xs font-medium text-ink-3">{label}</div>
      <div className={cn('tabular truncate font-semibold', small ? 'text-sm leading-7' : 'text-xl leading-7')}>{value}</div>
      {hint && <div className="truncate text-[11px] text-ink-3">{hint}</div>}
    </div>
  );
}
