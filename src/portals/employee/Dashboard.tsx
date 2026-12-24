import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { Bell, CalendarCheck, CalendarDays, CalendarPlus, ChevronRight, ClipboardCheck, Clock, ListTodo, MapPin, Receipt, Route, Smartphone, Target } from 'lucide-react';
import { computeKpis, isTaskOverdue, presetRange } from '@/lib/kpi';
import { fmtMoneyCompact, fmtNumber, fmtPct } from '@/lib/format';
import { fmtDate, fmtMonth, hhmm, now, relativeTime, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { resolveLink, useMe, usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { Button, EmptyState, PageHeader, Panel, Progress, StatCard, StatusBadge } from '@/components/ui';
import { custName } from '@/components/domain/Common';
import { ATT_COLOR, ATT_LABEL, attendanceOn, bucketOf, todaysStops } from '@/features/ops/helpers';

export default function EmployeeDashboard() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const tenant = useTenant();
  const perms = usePerms();
  const navigate = useNavigate();
  const today = todayISO();
  const mine = useMemo(() => new Set([me.id]), [me.id]);
  const mtd = useMemo(() => computeKpis(ws, { employeeIds: mine }, presetRange('mtd')), [ws, mine]);

  const att = attendanceOn(ws, me.id, today);
  const bucket = bucketOf(ws, me, today);
  const stops = todaysStops(ws, me.id, today).sort((a, b) => a.sequence - b.sequence);
  const done = stops.filter((s) => s.status === 'VISITED').length;
  const next = stops.find((s) => s.status === 'PLANNED');

  const tasks = ws.tasks.filter((t) => t.assigneeId === me.id && t.status !== 'CLOSED');
  const overdue = tasks.filter((t) => isTaskOverdue(t.status, t.dueDate));
  const dueToday = tasks.filter((t) => t.dueDate === today && t.status !== 'SUBMITTED');
  const returned = tasks.filter((t) => t.status === 'RETURNED');
  const topTasks = [...tasks].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 4);

  const month = today.slice(0, 7);
  const target = ws.targets.find((t) => t.employeeId === me.id && t.month === month);

  const requests = [
    ...ws.leaves.filter((l) => l.employeeId === me.id && l.status === 'PENDING').map((l) => ({ id: l.id, kind: 'Leave', title: `${ws.leaveTypes.find((t) => t.code === l.typeCode)?.name ?? l.typeCode} · ${l.days} day${l.days === 1 ? '' : 's'}`, sub: `${fmtDate(l.from)}${l.to !== l.from ? ` – ${fmtDate(l.to)}` : ''}`, status: l.status, at: l.appliedAt, to: '/me/leave' })),
    ...ws.claims.filter((c) => c.employeeId === me.id && (c.status === 'SUBMITTED' || c.status === 'RETURNED')).map((c) => ({ id: c.id, kind: 'Expense', title: `${c.claimNo} · ${fmtMoneyCompact(c.total, tenant.currency)}`, sub: c.title, status: c.status, at: c.submittedAt ?? c.createdAt, to: `/me/expenses?id=${c.id}` })),
    ...ws.corrections.filter((c) => c.employeeId === me.id && c.status === 'PENDING').map((c) => ({ id: c.id, kind: 'Missed punch', title: `Correction for ${fmtDate(c.date)}`, sub: c.reason, status: c.status, at: c.appliedAt, to: '/me/attendance' })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const notifications = ws.notifications
    .filter((n) => n.userId === me.id || n.userId === '*')
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5);

  const hour = now().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const isWorking = bucket !== 'WEEKLY_OFF' && bucket !== 'HOLIDAY' && bucket !== 'ON_LEAVE';

  const quick = [
    { label: 'Open field app', icon: Smartphone, to: '/m', show: true },
    { label: `My ${term.beatPlan.toLowerCase()}`, icon: Route, to: '/me/beat-plan', show: perms.has('plan.record.view') },
    { label: 'Apply leave', icon: CalendarPlus, to: '/me/leave', show: perms.has('leave.request.create') },
    { label: 'New expense', icon: Receipt, to: '/me/expenses', show: perms.has('exp.claim.submit') },
  ].filter((q) => q.show);

  return (
    <>
      <PageHeader title={`${greeting}, ${me.fullName.split(' ')[0]}`} description={`${fmtDate(today)} · ${me.designation}`} />

      {/* ---------------------------------------------------------------- today */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel
          title="Attendance today"
          actions={
            <Link to="/me/attendance" className="text-xs text-brand-700 hover:underline">
              My attendance
            </Link>
          }
          bodyClassName="p-4"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl" style={{ background: `${ATT_COLOR[bucket]}1a`, color: ATT_COLOR[bucket] }}>
              <CalendarCheck size={20} />
            </span>
            <div className="min-w-0">
              <div className="text-base font-semibold">{att?.checkIn && !att.checkOut ? 'Checked in' : att?.checkOut ? 'Checked out' : ATT_LABEL[bucket]}</div>
              <div className="text-xs text-ink-3">
                {att?.checkIn ? `In ${hhmm(att.checkIn.at)}` : isWorking ? 'You have not checked in yet' : 'No work scheduled today'}
                {att?.checkOut ? ` · Out ${hhmm(att.checkOut.at)}` : ''}
                {att?.lateMinutes ? ` · ${att.lateMinutes} min late` : ''}
              </div>
            </div>
          </div>
          {isWorking && !att?.checkIn && (
            <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-2">
              Check-in needs GPS and a selfie, so it is done from the mobile app.{' '}
              <Link to="/m" className="font-medium text-brand-700 hover:underline">
                Open field app
              </Link>
            </p>
          )}
        </Panel>

        <Panel
          title={`Today's ${term.beatPlan.toLowerCase()}`}
          actions={
            <Link to="/me/beat-plan" className="text-xs text-brand-700 hover:underline">
              View plan
            </Link>
          }
          bodyClassName="p-4"
        >
          {stops.length ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className="text-base font-semibold">
                  {done} of {stops.length} stops done
                </span>
                <span className="tabular text-xs text-ink-3">{Math.round((done / stops.length) * 100)}%</span>
              </div>
              <Progress value={done} max={stops.length} className="mt-2" />
              {next ? (
                <div className="mt-3 flex items-center gap-2 text-[13px]">
                  <MapPin size={14} className="shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1 truncate">
                    Next: <span className="font-medium">{custName(ws, next.customerId)}</span>
                  </span>
                  <span className="tabular shrink-0 text-xs text-ink-3">
                    {next.windowStart}–{next.windowEnd}
                  </span>
                </div>
              ) : (
                <p className="mt-3 text-[13px] text-emerald-700">All planned stops are done for today.</p>
              )}
            </>
          ) : (
            <EmptyState icon={Route} title="No stops planned today" description={`Plan your week in My ${term.beatPlan.toLowerCase()}.`} compact />
          )}
        </Panel>

        <Panel
          title={`My ${term.tasks.toLowerCase()}`}
          actions={
            <Link to="/me/tasks" className="text-xs text-brand-700 hover:underline">
              All {term.tasks.toLowerCase()}
            </Link>
          }
          bodyClassName="p-0"
        >
          <div className="grid grid-cols-3 divide-x divide-line border-b border-line text-center">
            <Count label="Open" value={tasks.length} />
            <Count label="Due today" value={dueToday.length} tone={dueToday.length ? 'amber' : undefined} />
            <Count label="Overdue" value={overdue.length} tone={overdue.length ? 'red' : undefined} />
          </div>
          {topTasks.length ? (
            <ul className="divide-y divide-line">
              {topTasks.map((t) => {
                const od = isTaskOverdue(t.status, t.dueDate);
                return (
                  <li key={t.id}>
                    <Link to={`/me/tasks?id=${t.id}`} className="flex items-center gap-2 px-4 py-2 hover:bg-slate-50">
                      <ListTodo size={14} className="shrink-0 text-ink-4" />
                      <span className="min-w-0 flex-1 truncate text-[13px]">{t.title}</span>
                      <span className={cn('shrink-0 text-xs', od ? 'font-medium text-red-600' : 'text-ink-3')}>{od ? 'Overdue' : fmtDate(t.dueDate)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState title={`No open ${term.tasks.toLowerCase()}`} compact />
          )}
          {returned.length > 0 && <div className="border-t border-line px-4 py-2 text-xs text-amber-700">{returned.length} returned for rework — check the reviewer's comments.</div>}
        </Panel>
      </div>

      {/* ---------------------------------------------------------------- month to date */}
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Attendance (MTD)" icon={CalendarDays} value={fmtPct(mtd.attendancePct, 1)} onClick={() => navigate('/me/attendance')} />
        <StatCard label={`${term.visits} completed (MTD)`} icon={ClipboardCheck} value={fmtNumber(mtd.completedVisits)} hint={`${mtd.missedVisits} missed`} onClick={() => navigate('/me/visits')} />
        <StatCard label={`${term.beatPlan} adherence`} icon={Route} value={fmtPct(mtd.beatAdherencePct, 1)} hint={`${mtd.visitedStops} stops visited`} />
        <StatCard label="Productive calls" icon={Target} value={fmtPct(mtd.productivePct, 1)} hint={`Avg ${mtd.avgVisitMin} min`} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="My target" description={fmtMonth(month)} bodyClassName="p-4">
          {target ? (
            <>
              <div className="flex items-baseline justify-between">
                <span className="tabular text-xl font-semibold">{fmtMoneyCompact(target.achieved, tenant.currency)}</span>
                <span className="text-xs text-ink-3">of {fmtMoneyCompact(target.target, tenant.currency)}</span>
              </div>
              <Progress value={Math.min(target.achieved, target.target)} max={target.target} className="mt-2" tone={target.achieved >= target.target ? 'green' : 'blue'} />
              <p className="mt-2 text-xs text-ink-3">
                {target.achieved >= target.target ? 'Target achieved — well done!' : `${fmtMoneyCompact(target.target - target.achieved, tenant.currency)} to go · ${Math.round((target.achieved / target.target) * 100)}% achieved`}
              </p>
            </>
          ) : (
            <EmptyState icon={Target} title="No target set this month" compact />
          )}
        </Panel>

        <Panel title="My pending requests" description={requests.length ? `${requests.length} awaiting a decision or action` : undefined} bodyClassName="p-0">
          {requests.length ? (
            <ul className="divide-y divide-line">
              {requests.slice(0, 5).map((r) => (
                <li key={r.id}>
                  <Link to={r.to} className="flex items-center gap-2.5 px-4 py-2 hover:bg-slate-50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{r.title}</span>
                      <span className="block truncate text-xs text-ink-3">
                        {r.kind} · {r.sub}
                      </span>
                    </span>
                    <StatusBadge status={r.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Clock} title="Nothing pending" description="Leave, expense and missed-punch requests show here until they are decided." compact />
          )}
        </Panel>

        <Panel title="Notifications" bodyClassName="p-0">
          {notifications.length ? (
            <ul className="divide-y divide-line">
              {notifications.map((n) => (
                <li key={n.id}>
                  <Link to={resolveLink('EMPLOYEE', n.link)} className="flex items-start gap-2.5 px-4 py-2 hover:bg-slate-50">
                    <Bell size={14} className={cn('mt-0.5 shrink-0', n.read ? 'text-ink-4' : 'text-brand-600')} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-[13px]', !n.read && 'font-medium')}>{n.title}</span>
                      <span className="block truncate text-xs text-ink-3">{n.body}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-ink-4">{relativeTime(n.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Bell} title="No notifications" compact />
          )}
        </Panel>
      </div>

      {quick.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {quick.map((q) => (
            <Button key={q.label} variant="secondary" size="lg" icon={q.icon} iconRight={ChevronRight} className="justify-between" onClick={() => navigate(q.to)}>
              <span className="mr-auto truncate">{q.label}</span>
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: 'amber' | 'red' }) {
  return (
    <div className="px-2 py-2.5">
      <div className={cn('tabular text-lg font-semibold', tone === 'amber' && 'text-amber-600', tone === 'red' && 'text-red-600')}>{value}</div>
      <div className="text-[11px] text-ink-3">{label}</div>
    </div>
  );
}
