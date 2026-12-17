import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import {
  AlertTriangle, Bell, CalendarCheck, ClipboardList, Download, FileText, Inbox, Info, ListTodo, MapPin, OctagonAlert, Play, Receipt,
  Route, Target, UserPlus, Users, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { fmtTime, nowISO, relativeTime, todayISO } from '@/lib/time';
import { fmtMoneyCompact } from '@/lib/format';
import { pendingFor } from '@/lib/approvals';
import { liveView } from '@/lib/gps';
import { isTaskOverdue } from '@/lib/kpi';
import { scopedEmployeeIds } from '@/lib/rbac';
import { usePlatform } from '@/store/platform';
import { useTenant } from '@/hooks';
import { Progress, StatusBadge } from '@/components/ui';
import { useMobile, mobile } from '../store';
import { elapsed, todaysPlan, useMobileCtx, useNow } from '../lib';
import { IconTile, MCard, MScreen, MSection } from '../ui';
import { useVersionStatus } from './Auth';

export function HomeScreen() {
  const { ws, me, perms, term, isManager } = useMobileCtx();
  const tenant = useTenant();
  const navigate = useNavigate();
  const ref = useNow(1000);
  const today = todayISO();
  const banners = usePlatform((s) => s.banners);
  const dismissed = useMobile((s) => s.dismissedBanners);
  const softDismissed = useMobile((s) => s.softUpdateDismissed);
  const version = useVersionStatus();

  const att = ws.attendance.find((a) => a.employeeId === me.id && a.date === today);
  const { plan, stops } = todaysPlan(ws, me.id);
  const done = stops.filter((s) => s.status !== 'PLANNED').length;
  const visited = stops.filter((s) => s.status === 'VISITED').length;
  const next = stops.find((s) => s.status === 'PLANNED');
  const nextCust = next && ws.customers.find((c) => c.id === next.customerId);
  const activeVisit = ws.visits.find((v) => v.employeeId === me.id && v.status === 'IN_PROGRESS');
  const activeCust = activeVisit && ws.customers.find((c) => c.id === activeVisit.customerId);
  const myTasks = ws.tasks.filter((t) => t.assigneeId === me.id);
  const openTasks = myTasks.filter((t) => ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'RETURNED'].includes(t.status));
  const overdue = openTasks.filter((t) => isTaskOverdue(t.status, t.dueDate));
  const returned = openTasks.filter((t) => t.status === 'RETURNED');
  const approvals = pendingFor(ws, me.id);
  const unread = ws.notifications.filter((n) => n.userId === me.id && !n.read);
  const target = ws.targets.find((t) => t.employeeId === me.id && t.month === today.slice(0, 7));
  const monthClaims = ws.claims.filter((c) => c.employeeId === me.id && c.periodTo >= today.slice(0, 8) + '01');
  const draftItems = useMobile((s) => s.expenseDraft.length);

  const team = useMemo(() => {
    if (!perms.has('gps.live.view')) return null;
    const ids = scopedEmployeeIds(ws, me.id);
    ids.delete(me.id);
    const counts = { LIVE: 0, STALE: 0, OFFLINE: 0, NOT_TRACKING: 0 };
    for (const l of ws.live) if (ids.has(l.employeeId)) counts[liveView(l, ref).displayStatus]++;
    return { size: ws.employees.filter((e) => ids.has(e.id) && e.status === 'ACTIVE').length, ...counts };
  }, [ws, me.id, perms, Math.floor(ref.getTime() / 30000)]); // eslint-disable-line react-hooks/exhaustive-deps

  const nowIso = nowISO();
  const mobileBanners = banners.filter((b) => b.active && b.channels.includes('MOBILE') && b.startsAt <= nowIso && b.endsAt >= nowIso && (b.audience === 'ALL' || b.tenantIds.includes(tenant.id)) && !dismissed.includes(b.id));
  const hour = ref.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <MScreen
      header={
        <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-[13px] font-bold text-brand-contrast">{tenant.branding.logoText}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[16px] leading-5 font-semibold">
              {greeting}, {me.fullName.split(' ')[0]}
            </div>
            <div className="truncate text-[12px] text-ink-3">
              {tenant.branding.appName} · {me.designation}
            </div>
          </div>
          <button type="button" onClick={() => navigate('/m/notifications')} className="relative flex h-11 w-11 items-center justify-center rounded-full text-ink-2 active:bg-slate-100" aria-label="Notifications">
            <Bell size={22} />
            {unread.length > 0 && <span className="absolute top-1.5 right-1.5 flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] leading-[18px] font-semibold text-white">{unread.length > 9 ? '9+' : unread.length}</span>}
          </button>
        </header>
      }
    >
      <div className="space-y-3 px-4 pt-4">
        {mobileBanners.map((b) => (
          <div key={b.id} className={cn('flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-[13px]', b.severity === 'CRITICAL' ? 'border-red-200 bg-red-50 text-red-900' : b.severity === 'WARNING' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900')}>
            {b.severity === 'CRITICAL' ? <OctagonAlert size={16} className="mt-0.5 shrink-0" /> : b.severity === 'WARNING' ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <Info size={16} className="mt-0.5 shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{b.title}</div>
              <div>{b.message}</div>
            </div>
            {b.dismissible && (
              <button type="button" onClick={() => mobile.set((s) => ({ dismissedBanners: [...s.dismissedBanners, b.id] }))} className="-m-1 flex h-9 w-9 shrink-0 items-center justify-center" aria-label="Dismiss">
                <X size={15} />
              </button>
            )}
          </div>
        ))}
        {version.outdated && !version.forced && softDismissed !== version.policy?.latestVersion && (
          <div className="flex items-center gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-[13px] text-sky-900">
            <Download size={16} className="shrink-0" />
            <div className="min-w-0 flex-1">
              Version {version.policy?.latestVersion} is available{version.belowMin ? ' — your version is below the supported minimum' : ''}.
            </div>
            <button type="button" onClick={() => mobile.set({ installedVersion: version.policy!.latestVersion })} className="h-9 rounded-lg bg-sky-700 px-3 text-[12px] font-semibold text-white">
              Update
            </button>
            <button type="button" onClick={() => mobile.set({ softUpdateDismissed: version.policy!.latestVersion })} className="h-9 px-1 text-[12px] font-medium">
              Later
            </button>
          </div>
        )}
        {tenant.status === 'EXPIRED' && <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900">Your company's subscription has expired — the app is read-only.</div>}

        {activeVisit && activeCust && (
          <MCard onClick={() => navigate(`/m/visit/${activeCust.id}${activeVisit.stopId ? `?stop=${activeVisit.stopId}` : ''}`)} className="border-brand-200 bg-brand-50">
            <div className="flex items-center gap-3">
              <IconTile icon={Play} tone="brand" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-brand-700 uppercase">{term.visit} in progress</div>
                <div className="truncate text-[15px] font-semibold">{activeCust.name}</div>
              </div>
              <span className="tabular text-[18px] font-semibold text-brand-800">{elapsed(activeVisit.checkInAt!, ref)}</span>
            </div>
          </MCard>
        )}

        {perms.has('att.record.mark') && (
          <MCard onClick={() => navigate('/m/attendance')}>
            <div className="flex items-center gap-3">
              <IconTile icon={CalendarCheck} tone={att?.checkIn && !att.checkOut ? 'green' : 'slate'} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink-3">Attendance today</div>
                <div className="text-[15px] font-semibold">
                  {!att?.checkIn ? (att?.status === 'ON_LEAVE' ? 'On leave' : att?.status === 'WEEKLY_OFF' ? 'Weekly off' : 'Not checked in') : att.checkOut ? `Checked out ${fmtTime(att.checkOut.at)}` : `Checked in ${fmtTime(att.checkIn.at)}`}
                </div>
              </div>
              {att?.checkIn ? <StatusBadge status={att.status} /> : <span className="rounded-lg bg-brand-600 px-3 py-2 text-[13px] font-semibold text-brand-contrast">Check in</span>}
            </div>
          </MCard>
        )}

        {perms.has('plan.record.view') && (
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
            <button type="button" onClick={() => navigate('/m/beat')} className="block w-full p-4 text-left active:bg-slate-50">
            <div className="flex items-center gap-3">
              <IconTile icon={Route} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink-3">Today's {term.beatPlan.toLowerCase()}</div>
                <div className="text-[15px] font-semibold">{plan ? `${visited} of ${stops.length} ${term.visits.toLowerCase()} done` : `No ${term.beatPlan.toLowerCase()} for today`}</div>
              </div>
              {plan && <StatusBadge status={plan.status} />}
            </div>
            {plan && stops.length > 0 && <Progress value={done} max={stops.length} className="mt-3" label={`${term.beatPlan} progress`} />}
            </button>
            {next && nextCust && !activeVisit && (
              <div className="mx-4 mb-4 flex items-center gap-3 rounded-xl bg-slate-50 p-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[13px] font-bold text-brand-contrast">{next.sequence}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] text-ink-3">Next · {next.windowStart}–{next.windowEnd}</div>
                  <div className="truncate text-[14px] font-medium">{nextCust.name}</div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/m/visit/${nextCust.id}?stop=${next.id}`)}
                  className="h-10 rounded-lg bg-brand-600 px-3 text-[13px] font-semibold text-brand-contrast"
                >
                  Start
                </button>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {perms.has('task.record.view') && (
            <MCard onClick={() => navigate('/m/tasks')} className="p-3.5">
              <IconTile icon={ListTodo} tone={overdue.length ? 'red' : 'sky'} size={36} />
              <div className="mt-2 text-[22px] leading-7 font-semibold tabular">{openTasks.length}</div>
              <div className="text-[13px] text-ink-3">Open {term.tasks.toLowerCase()}</div>
              {(overdue.length > 0 || returned.length > 0) && (
                <div className="mt-1 text-[12px] font-medium text-red-700">
                  {overdue.length > 0 && `${overdue.length} overdue`}
                  {overdue.length > 0 && returned.length > 0 && ' · '}
                  {returned.length > 0 && `${returned.length} returned`}
                </div>
              )}
            </MCard>
          )}
          {isManager && perms.has('approval.request.act') ? (
            <MCard onClick={() => navigate('/m/approvals')} className="p-3.5">
              <IconTile icon={Inbox} tone={approvals.length ? 'amber' : 'slate'} size={36} />
              <div className="mt-2 text-[22px] leading-7 font-semibold tabular">{approvals.length}</div>
              <div className="text-[13px] text-ink-3">Pending approvals</div>
            </MCard>
          ) : perms.has('exp.claim.submit') ? (
            <MCard onClick={() => navigate('/m/expenses')} className="p-3.5">
              <IconTile icon={Receipt} tone="violet" size={36} />
              <div className="mt-2 text-[22px] leading-7 font-semibold tabular">{fmtMoneyCompact(monthClaims.reduce((s, c) => s + c.total, 0))}</div>
              <div className="text-[13px] text-ink-3">Claims this month</div>
              {draftItems > 0 && <div className="mt-1 text-[12px] font-medium text-amber-700">{draftItems} unsent item(s)</div>}
            </MCard>
          ) : null}
        </div>

        {team && (
          <MCard onClick={() => navigate('/m/team')}>
            <div className="flex items-center gap-3">
              <IconTile icon={Users} tone="green" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink-3">My team · {team.size} people</div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />{team.LIVE} live</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" />{team.STALE} stale</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-slate-400" />{team.OFFLINE} offline</span>
                  <span className="text-ink-3">{team.NOT_TRACKING} off duty</span>
                </div>
              </div>
            </div>
          </MCard>
        )}

        {target && (
          <MCard>
            <div className="flex items-center gap-3">
              <IconTile icon={Target} tone="amber" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink-3">Target this month</div>
                <div className="text-[15px] font-semibold">
                  {fmtMoneyCompact(target.achieved)} <span className="font-normal text-ink-3">of {fmtMoneyCompact(target.target)}</span>
                </div>
              </div>
              <span className="text-[17px] font-semibold tabular">{Math.round((target.achieved / target.target) * 100)}%</span>
            </div>
            <Progress value={target.achieved} max={target.target} tone={target.achieved >= target.target ? 'green' : 'blue'} className="mt-3" label="Target achievement" />
          </MCard>
        )}
      </div>

      <MSection title="Quick actions">
        <div className="grid grid-cols-4 gap-2">
          {[
            perms.has('customer.record.create') && { icon: UserPlus, label: `New ${term.customer.toLowerCase()}`, to: '/m/customers/new' },
            { icon: FileText, label: 'Forms', to: '/m/forms' },
            { icon: MapPin, label: 'My map', to: '/m/map' },
            perms.has('exp.claim.submit') && { icon: Receipt, label: 'Expense', to: '/m/expenses/new' },
            perms.has('visit.unplanned.create') && { icon: ClipboardList, label: `Unplanned ${term.visit.toLowerCase()}`, to: '/m/customers?pick=visit' },
          ]
            .filter(Boolean)
            .slice(0, 8)
            .map((q) => {
              const a = q as { icon: typeof MapPin; label: string; to: string };
              return (
                <button key={a.to} type="button" onClick={() => navigate(a.to)} className="flex min-h-[78px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-surface px-1 text-center shadow-card active:bg-slate-50">
                  <a.icon size={20} className="text-brand-700" />
                  <span className="text-[11.5px] leading-tight font-medium text-ink-2">{a.label}</span>
                </button>
              );
            })}
        </div>
      </MSection>

      {unread.length > 0 && (
        <MSection title="Alerts" action={<button type="button" onClick={() => navigate('/m/notifications')} className="h-8 text-[13px] font-medium text-brand-700">See all</button>}>
          <div className="space-y-2 pb-4">
            {unread.slice(0, 3).map((n) => (
              <MCard key={n.id} onClick={() => navigate('/m/notifications')} className="p-3">
                <div className="flex gap-2.5">
                  <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.priority === 'HIGH' ? 'bg-red-500' : 'bg-brand-600')} />
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium">{n.title}</div>
                    <div className="line-clamp-2 text-[12.5px] text-ink-3">{n.body}</div>
                    <div className="mt-0.5 text-[11px] text-ink-4">{relativeTime(n.at)}</div>
                  </div>
                </div>
              </MCard>
            ))}
          </div>
        </MSection>
      )}
      <div className="h-4" />
    </MScreen>
  );
}
