import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { CalendarX2, Navigation, Play, Plus, SkipForward, Route as RouteIcon } from 'lucide-react';
import { cn, uid } from '@/lib/utils';
import { dateRange, fmtDate, fmtTime, fmtWeekday, nowISO, todayISO } from '@/lib/time';
import { distanceM, fmtDistance } from '@/lib/geo';
import { Badge, Progress, StatusBadge } from '@/components/ui';
import { toast } from '@/store/toast';
import { perform } from '../actions';
import { lastKnownPosition, todaysPlan, useMobileCtx } from '../lib';
import { MButton, MEmpty, MHeader, MScreen, Sheet } from '../ui';

const SEQ_CLS: Record<string, string> = {
  PLANNED: 'bg-brand-600 text-brand-contrast',
  VISITED: 'bg-emerald-600 text-white',
  MISSED: 'bg-red-600 text-white',
  SKIPPED: 'bg-slate-400 text-white',
};

export function BeatScreen() {
  const { ws, me, term, policy, perms } = useMobileCtx();
  const navigate = useNavigate();
  const today = todayISO();
  const [date, setDate] = useState(today);
  const { plan, stops } = todaysPlan(ws, me.id, date);
  const todayPlan = todaysPlan(ws, me.id, today).plan;
  const days = useMemo(() => {
    const p = plan ?? todayPlan;
    return p ? dateRange(p.startDate, p.endDate).filter((d) => p.stops.some((s) => s.date === d)) : [today];
  }, [plan, todayPlan, today]);
  const pos = lastKnownPosition(ws, me.id);
  const [skip, setSkip] = useState<{ stopId: string; customerId: string } | null>(null);
  const [reason, setReason] = useState('');
  const [skipMode, setSkipMode] = useState<'MISSED' | 'SKIPPED'>('MISSED');
  const active = ws.visits.find((v) => v.employeeId === me.id && v.status === 'IN_PROGRESS');
  const isToday = date === today;
  const counts = { visited: stops.filter((s) => s.status === 'VISITED').length, missed: stops.filter((s) => s.status === 'MISSED' || s.status === 'SKIPPED').length, pending: stops.filter((s) => s.status === 'PLANNED').length };
  const canUnplanned = policy.visit.allowUnplanned && perms.has('visit.unplanned.create');

  const doSkip = () => {
    if (!skip || !plan || !reason) return;
    const ok = perform({ kind: 'VISIT_MISSED', employeeId: me.id, visitId: uid('vis'), stopId: skip.stopId, beatPlanId: plan.id, customerId: skip.customerId, date, reason, at: nowISO(), skip: skipMode === 'SKIPPED' }, { successMessage: `Stop marked ${skipMode === 'SKIPPED' ? 'skipped' : 'missed'}` });
    if (ok) {
      setSkip(null);
      setReason('');
    }
  };

  return (
    <MScreen
      header={<MHeader title={`My ${term.beatPlan.toLowerCase()}`} subtitle={plan ? `${plan.code} · ${fmtWeekday(date)}` : fmtWeekday(date)} right={canUnplanned ? <button type="button" onClick={() => navigate('/m/customers?pick=visit')} className="flex h-11 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-brand-700 active:bg-brand-50"><Plus size={18} />Unplanned</button> : undefined} />}
    >
      {days.length > 1 && (
        <div className="flex gap-2 overflow-x-auto border-b border-line bg-surface px-4 py-2.5">
          {days.map((d) => (
            <button key={d} type="button" onClick={() => setDate(d)} className={cn('flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-xl border text-[12px]', d === date ? 'border-brand-600 bg-brand-600 text-brand-contrast' : 'border-line-strong bg-surface text-ink-2', d === today && d !== date && 'border-brand-400')}>
              <span className="font-medium">{fmtWeekday(d).split(',')[0].split(' ')[0]}</span>
              <span className="text-[16px] font-semibold">{d.slice(8)}</span>
            </button>
          ))}
        </div>
      )}
      {!plan ? (
        <MEmpty icon={CalendarX2} title={`No ${term.beatPlan.toLowerCase()} for ${isToday ? 'today' : fmtDate(date)}`} text={canUnplanned ? `You can still record unplanned ${term.visits.toLowerCase()}.` : `Ask your ${term.manager.toLowerCase()} to assign a plan.`} action={canUnplanned ? <MButton icon={Plus} onClick={() => navigate('/m/customers?pick=visit')}>Unplanned {term.visit.toLowerCase()}</MButton> : undefined} />
      ) : (
        <div className="space-y-3 px-4 py-4">
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold">{plan.name}</div>
                <div className="text-[12px] text-ink-3">
                  {plan.period.toLowerCase()} plan · {plan.recurrence === 'NONE' ? 'one-time' : `repeats ${plan.recurrence.toLowerCase()}`}
                </div>
              </div>
              <StatusBadge status={plan.status} />
            </div>
            <Progress value={counts.visited + counts.missed} max={Math.max(1, stops.length)} className="mt-3" label="Stops closed" />
            <div className="mt-2 flex justify-between text-[12.5px] text-ink-2">
              <span>
                <b className="tabular">{counts.visited}</b> visited
              </span>
              <span>
                <b className="tabular">{counts.missed}</b> missed/skipped
              </span>
              <span>
                <b className="tabular">{counts.pending}</b> pending
              </span>
            </div>
            {plan.status === 'SUBMITTED' && <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">This plan is awaiting approval by your {term.manager.toLowerCase()}.</div>}
            {plan.status === 'DRAFT' && <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[12.5px] text-ink-2">Draft plan — submit it from the web portal for approval.</div>}
          </div>

          {stops.map((s) => {
            const c = ws.customers.find((x) => x.id === s.customerId);
            if (!c) return null;
            const visit = s.visitId ? ws.visits.find((v) => v.id === s.visitId) : undefined;
            const inProgress = visit?.status === 'IN_PROGRESS';
            const d = distanceM(pos, c.location);
            return (
              <div key={s.id} className={cn('rounded-2xl border bg-surface p-3.5 shadow-card', inProgress ? 'border-brand-300' : 'border-line')}>
                <button type="button" onClick={() => navigate(`/m/customers/${c.id}`)} className="flex w-full items-start gap-3 text-left">
                  <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold', SEQ_CLS[s.status])}>{s.sequence}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold">{c.name}</div>
                    <div className="truncate text-[12.5px] text-ink-3">
                      {c.type} · Class {c.category} · {fmtDistance(d)}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">
                        {s.windowStart}–{s.windowEnd}
                      </Badge>
                      <Badge tone={s.priority === 'HIGH' ? 'red' : s.priority === 'MEDIUM' ? 'amber' : 'neutral'}>{s.priority.toLowerCase()} priority</Badge>
                      <span className="text-[12px] text-ink-3">{s.purpose}</span>
                    </div>
                  </div>
                  <StatusBadge status={inProgress ? 'IN_PROGRESS' : s.status} />
                </button>
                {visit && visit.status === 'COMPLETED' && (
                  <div className="mt-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-[12.5px] text-emerald-900">
                    {visit.outcome} · {fmtTime(visit.checkInAt)}–{fmtTime(visit.checkOutAt)}
                    {visit.flagged && <span className="text-amber-800"> · flagged</span>}
                  </div>
                )}
                {visit && visit.status === 'MISSED' && <div className="mt-2 rounded-lg bg-red-50 px-3 py-1.5 text-[12.5px] text-red-800">{visit.missedReason}</div>}
                {isToday && (s.status === 'PLANNED' || inProgress) && (
                  <div className="mt-3 grid grid-cols-[1fr_auto_auto] gap-2">
                    <MButton small icon={Play} onClick={() => navigate(`/m/visit/${c.id}?stop=${s.id}`)} disabled={!!active && !inProgress}>
                      {inProgress ? 'Continue' : 'Start'}
                    </MButton>
                    <MButton small variant="secondary" block={false} icon={Navigation} onClick={() => toast.info('Navigation (simulated)', `Opening turn-by-turn directions to ${c.name} — ${fmtDistance(d)} away.`)} aria-label="Navigate">
                      Go
                    </MButton>
                    {!inProgress && (
                      <MButton small variant="secondary" block={false} icon={SkipForward} onClick={() => setSkip({ stopId: s.id, customerId: c.id })} aria-label="Skip or mark missed">
                        Skip
                      </MButton>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {stops.length === 0 && <MEmpty icon={RouteIcon} title="No stops on this day" />}
        </div>
      )}

      <Sheet
        open={!!skip}
        onClose={() => setSkip(null)}
        title="Can't make this visit?"
        footer={
          <MButton variant="danger" disabled={!reason} onClick={doSkip}>
            Mark {skipMode === 'SKIPPED' ? 'skipped' : 'missed'}
          </MButton>
        }
      >
        <div className="mb-3 grid grid-cols-2 gap-2">
          {(['MISSED', 'SKIPPED'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setSkipMode(m)} className={cn('h-11 rounded-xl border text-[14px] font-medium', skipMode === m ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2')}>
              {m === 'MISSED' ? 'Missed' : 'Skip today'}
            </button>
          ))}
        </div>
        <div className="mb-1 text-[13px] font-medium text-ink-2">Reason (required)</div>
        <div className="space-y-1.5">
          {ws.missedReasons.map((r) => (
            <button key={r} type="button" onClick={() => setReason(r)} className={cn('flex min-h-11 w-full items-center rounded-xl border px-3 text-left text-[14px]', reason === r ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line text-ink-2')}>
              {r}
            </button>
          ))}
        </div>
      </Sheet>
    </MScreen>
  );
}
