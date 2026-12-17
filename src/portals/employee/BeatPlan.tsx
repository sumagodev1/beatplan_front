import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CalendarDays, CheckCircle2, MessageSquareWarning, Plus, Route, Send, Smartphone, XCircle } from 'lucide-react';
import type { Column } from '@/components/ui';
import type { BeatPlan, BeatStop, Workspace } from '@/types';
import { addDays, fmtDateTime, fmtShortDate, fmtWeekday, startOfWeek, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, DataTable, EmptyState, PageHeader, Panel, StatusBadge } from '@/components/ui';
import { CLASS_TONE, PRIORITY_TONE, approvalFor, planStats } from '@/features/field/helpers';
import { submitPlan, validatePlan } from '@/features/field/ops';
import { MissedReasonDialog } from '@/features/field/MissedReasonDialog';
import { DayRouteMap } from '@/features/field/BeatPlanView';
import { BeatPlanWorkspace } from '@/features/field/BeatPlanWorkspace';
import { CreatePlanDialog } from '@/features/field/PlanDialogs';
import { VisitDetailDrawer } from '@/features/field/VisitDetail';

const basePath = (id: string) => `/me/beat-plan?id=${id}`;

export default function MyBeatPlanPage() {
  const [params] = useSearchParams();
  const id = params.get('id');
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  if (id) {
    const plan = ws.beatPlans.find((p) => p.id === id);
    if (plan && plan.employeeId !== me.id)
      return (
        <>
          <PageHeader title={`My ${term.beatPlan.toLowerCase()}`} breadcrumbs={[{ label: `My ${term.beatPlan.toLowerCase()}`, to: '/me/beat-plan' }, { label: 'Plan' }]} />
          <EmptyState icon={Route} title="This plan belongs to someone else" description="The employee portal only shows your own plans." />
        </>
      );
    return <BeatPlanWorkspace planId={id} mode="EMPLOYEE" basePath={basePath} breadcrumbs={[{ label: `My ${term.beatPlan.toLowerCase()}`, to: '/me/beat-plan' }, { label: plan?.code ?? 'Plan' }]} />;
  }
  return <Overview ws={ws} />;
}

/** Latest approver comment on a plan (returned / rejected feedback). */
function lastComment(ws: Workspace, plan: BeatPlan): { decision: string; comment: string; by: string; at: string } | null {
  const req = approvalFor(ws, 'BEAT_PLAN', plan.id);
  if (!req) return null;
  const d = req.steps
    .flatMap((s) => s.decisions)
    .filter((x) => x.comment)
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  if (!d?.comment) return null;
  return { decision: d.decision, comment: d.comment, by: ws.employees.find((e) => e.id === d.userId)?.fullName ?? 'Approver', at: d.at };
}

function Overview({ ws }: { ws: Workspace }) {
  const me = useMe();
  const term = useTerm();
  const perms = usePerms();
  const navigate = useNavigate();
  const today = todayISO();
  const week = startOfWeek(today);
  const nextWeek = addDays(week, 7);
  const [createOpen, setCreateOpen] = useState(false);
  const [visitId, setVisitId] = useState<string | null>(null);
  const [missStop, setMissStop] = useState<{ plan: BeatPlan; stop: BeatStop } | null>(null);
  const canCreate = perms.has('plan.record.create');
  const canSubmit = perms.has('plan.record.submit');

  const myPlans = useMemo(() => ws.beatPlans.filter((p) => p.employeeId === me.id && !p.isTemplate).sort((a, b) => b.startDate.localeCompare(a.startDate)), [ws.beatPlans, me.id]);
  const current = myPlans.find((p) => p.startDate <= addDays(week, 6) && p.endDate >= week && ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(p.status)) ?? myPlans.find((p) => p.startDate <= addDays(week, 6) && p.endDate >= week);
  const next = myPlans.find((p) => p.startDate >= nextWeek && p.startDate <= addDays(nextWeek, 6));
  const todays = current ? current.stops.filter((s) => s.date === today).sort((a, b) => a.sequence - b.sequence) : [];

  const submit = (plan: BeatPlan) => {
    let mode = '';
    const ok = mutateWs((d) => void (mode = submitPlan(d as Workspace, { id: me.id, name: me.fullName }, plan.id)), {
      audit: { module: 'Beat plans', action: 'beat_plan.submitted', target: plan.code, after: { stops: plan.stops.length } },
    });
    if (ok) toast.success(mode === 'AUTO' ? 'Submitted and auto-approved' : 'Submitted for approval', mode === 'AUTO' ? 'Your policy does not require approval.' : 'Your manager has been notified.');
  };

  const columns: Column<BeatPlan>[] = [
    {
      key: 'name',
      header: 'Plan',
      sortValue: (p) => p.code,
      cell: (p) => (
        <div>
          <div className="font-medium">{p.name}</div>
          <div className="text-xs text-ink-3">{p.code}</div>
        </div>
      ),
    },
    { key: 'dates', header: 'Period', sortValue: (p) => p.startDate, cell: (p) => <span className="text-xs text-ink-2">{fmtShortDate(p.startDate)} – {fmtShortDate(p.endDate)}</span> },
    { key: 'stops', header: 'Stops', align: 'right', sortValue: (p) => p.stops.length, cell: (p) => <span className="tabular">{p.stops.length}</span>, hideBelow: 'sm' },
    { key: 'adh', header: 'Adherence', align: 'right', sortValue: (p) => planStats(p).adherencePct, cell: (p) => <span className="tabular text-ink-2">{planStats(p).due ? `${planStats(p).adherencePct}%` : '—'}</span>, hideBelow: 'sm' },
    { key: 'status', header: 'Status', sortValue: (p) => p.status, cell: (p) => <StatusBadge status={p.status} /> },
  ];

  return (
    <>
      <PageHeader
        icon={Route}
        title={`My ${term.beatPlan.toLowerCase()}`}
        description={`Today's stops, this week's and next week's ${term.beatPlans.toLowerCase()}. Draft a plan, submit it for approval and track planned vs actual.`}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setCreateOpen(true)} disabled={!canCreate} title={canCreate ? undefined : 'Requires plan.record.create'}>
            New plan
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel
          title={
            <span className="flex items-center gap-2">
              <CalendarDays size={16} /> Today · {fmtWeekday(today)}
            </span>
          }
          description={current ? `${current.code} · ${current.name}` : `No approved ${term.beatPlan.toLowerCase()} for this week`}
        >
          {todays.length === 0 ? (
            <EmptyState compact icon={Route} title="No stops today" description={current ? 'Nothing planned for today on this week’s plan.' : `Create a ${term.beatPlan.toLowerCase()} to plan your ${term.visits.toLowerCase()}.`} />
          ) : (
            <div className="space-y-3 p-4">
              <Callout tone="info" icon={Smartphone}>
                Check-in, forms, photos and signatures are captured in the mobile app; this page shows the status.
              </Callout>
              <ol className="divide-y divide-line rounded-lg border border-line">
                {todays.map((s) => {
                  const c = ws.customers.find((x) => x.id === s.customerId);
                  const v = s.visitId ? ws.visits.find((x) => x.id === s.visitId) : undefined;
                  return (
                    <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
                      <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white', s.status === 'VISITED' ? 'bg-emerald-600' : s.status === 'MISSED' ? 'bg-red-500' : 'bg-brand-600')}>{s.sequence}</span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{c?.name}</div>
                        <div className="truncate text-xs text-ink-3">
                          {s.windowStart}–{s.windowEnd} · {s.purpose}
                        </div>
                      </div>
                      {c && <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>}
                      <Badge tone={PRIORITY_TONE[s.priority]}>{s.priority.toLowerCase()}</Badge>
                      {v ? (
                        <Button size="xs" variant="ghost" onClick={() => setVisitId(v.id)}>
                          <StatusBadge status={v.status} />
                        </Button>
                      ) : s.status === 'PLANNED' ? (
                        <Button size="xs" variant="ghost" icon={XCircle} onClick={() => current && setMissStop({ plan: current, stop: s })}>
                          Missed?
                        </Button>
                      ) : (
                        <StatusBadge status={s.status} />
                      )}
                    </li>
                  );
                })}
              </ol>
              <DayRouteMap ws={ws} stops={todays} height={260} />
            </div>
          )}
        </Panel>

        <div className="space-y-4">
          <PlanCard ws={ws} label="This week" plan={current} onOpen={(p) => navigate(basePath(p.id))} onSubmit={submit} canSubmit={canSubmit} onCreate={canCreate ? () => setCreateOpen(true) : undefined} />
          <PlanCard ws={ws} label="Next week" plan={next} onOpen={(p) => navigate(basePath(p.id))} onSubmit={submit} canSubmit={canSubmit} onCreate={canCreate ? () => setCreateOpen(true) : undefined} />
        </div>
      </div>

      <Panel className="mt-4" title={`All my ${term.beatPlans.toLowerCase()}`}>
        <DataTable rows={myPlans} columns={columns} rowKey={(p) => p.id} onRowClick={(p) => navigate(basePath(p.id))} initialSort={{ key: 'dates', dir: 'desc' }} pageSize={8} emptyTitle="No plans yet" />
      </Panel>

      <CreatePlanDialog ws={ws} open={createOpen} onClose={() => setCreateOpen(false)} fixedEmployeeId={me.id} basePath={basePath} />
      <VisitDetailDrawer visitId={visitId} onClose={() => setVisitId(null)} portal="EMPLOYEE" />
      <MissedReasonDialog ws={ws} target={missStop ? { planId: missStop.plan.id, stopId: missStop.stop.id, customerId: missStop.stop.customerId, label: missStop.plan.code } : null} onClose={() => setMissStop(null)} />
    </>
  );
}

function PlanCard({ ws, label, plan, onOpen, onSubmit, canSubmit, onCreate }: { ws: Workspace; label: string; plan?: BeatPlan; onOpen: (p: BeatPlan) => void; onSubmit: (p: BeatPlan) => void; canSubmit: boolean; onCreate?: () => void }) {
  const term = useTerm();
  if (!plan)
    return (
      <Panel title={label}>
        <EmptyState compact icon={Route} title={`No ${term.beatPlan.toLowerCase()}`} action={onCreate && <Button size="sm" icon={Plus} onClick={onCreate}>Create plan</Button>} />
      </Panel>
    );
  const st = planStats(plan);
  const fb = lastComment(ws, plan);
  const errors = validatePlan(ws, plan).filter((i) => i.level === 'error');
  const editable = plan.status === 'DRAFT' || plan.status === 'REJECTED';
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {label} <StatusBadge status={plan.status} />
        </span>
      }
      description={`${plan.code} · ${fmtShortDate(plan.startDate)} – ${fmtShortDate(plan.endDate)}`}
      actions={
        <div className="flex gap-1.5">
          <Button size="sm" onClick={() => onOpen(plan)}>
            {editable ? 'Edit' : 'Open'}
          </Button>
          {editable && (
            <Button size="sm" variant="primary" icon={Send} onClick={() => onSubmit(plan)} disabled={!canSubmit || errors.length > 0} title={!canSubmit ? 'Requires plan.record.submit' : errors[0]?.text}>
              Submit
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            { l: 'Stops', v: st.total },
            { l: 'Days', v: st.days },
            { l: 'Visited', v: st.visited },
            { l: 'Missed', v: st.missed },
          ].map((x) => (
            <div key={x.l} className="rounded-lg bg-slate-50 py-2">
              <div className="text-lg font-semibold tabular">{x.v}</div>
              <div className="text-[11px] text-ink-3">{x.l}</div>
            </div>
          ))}
        </div>
        {plan.status === 'SUBMITTED' && (
          <Callout tone="info" icon={MessageSquareWarning}>
            Waiting for approval since {fmtDateTime(plan.submittedAt)}.
          </Callout>
        )}
        {(plan.status === 'APPROVED' || plan.status === 'IN_PROGRESS') && (
          <Callout tone="success" icon={CheckCircle2}>
            Approved {plan.approvedAt ? fmtDateTime(plan.approvedAt) : ''}. Need a change? Open the plan and use “Request change”.
          </Callout>
        )}
        {fb && (plan.status === 'DRAFT' || plan.status === 'REJECTED') && (
          <Callout tone={fb.decision === 'REJECTED' ? 'danger' : 'warning'} title={`${fb.decision === 'REJECTED' ? 'Rejected' : 'Returned'} by ${fb.by}`}>
            “{fb.comment}”
          </Callout>
        )}
        {editable && errors.length > 0 && <div className="text-xs text-red-600">{errors[0].text}</div>}
      </div>
    </Panel>
  );
}
