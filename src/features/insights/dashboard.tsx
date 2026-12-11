/** Shared dashboard widgets (org + manager): alerts, live mini-map, ranking, recent activity. */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, BadgeAlert, ChevronRight, Clock, MapPinOff, ShieldAlert, Smartphone, UserX, type LucideIcon } from 'lucide-react';
import type { AppVersionPolicy, Workspace } from '@/types';
import { liveView } from '@/lib/gps';
import { currentStep, isStepOverdue } from '@/lib/approvals';
import { isTaskOverdue, type Scorecard } from '@/lib/kpi';
import { fmtNumber } from '@/lib/format';
import { addDays, nowISO, relativeTime, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { versionState } from '@/features/org-admin/deviceActions';
import { LIVE_COLOR, LIVE_LABEL } from '@/features/ops/helpers';
import { Legend } from '@/components/charts';
import { Avatar, EmptyState } from '@/components/ui';
import { SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';

export type DashPortal = 'ORG' | 'MANAGER';

export interface DashAlert {
  key: string;
  tone: 'critical' | 'warning' | 'info';
  icon: LucideIcon;
  title: string;
  detail: string;
  count: number;
  to: string;
}

const LINKS: Record<DashPortal, Record<string, string>> = {
  ORG: { tasks: '/org/tasks', approvals: '/org/approvals', devices: '/org/devices', tracking: '/org/tracking', attendance: '/org/attendance', customers: '/org/customers', visits: '/org/visits', expenses: '/org/expenses' },
  MANAGER: { tasks: '/mgr/tasks', approvals: '/mgr/approvals', devices: '/mgr/team', tracking: '/mgr/location', attendance: '/mgr/attendance', customers: '/mgr/visits', visits: '/mgr/visits', expenses: '/mgr/approvals' },
};

/** Operational alerts for the employees in scope (null = whole organization). */
export function computeAlerts(ws: Workspace, ids: Set<string> | null, versions: AppVersionPolicy[], portal: DashPortal, term: { tasks: string; visits: string; customers: string }): DashAlert[] {
  const inScope = (id: string | null | undefined) => !!id && (!ids || ids.has(id));
  const L = LINKS[portal];
  const today = todayISO();
  const out: DashAlert[] = [];

  const overdue = ws.tasks.filter((t) => inScope(t.assigneeId) && isTaskOverdue(t.status, t.dueDate)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (overdue.length)
    out.push({ key: 'tasks', tone: 'critical', icon: Clock, title: `${fmtNumber(overdue.length)} overdue ${term.tasks.toLowerCase()}`, detail: `Oldest: ${overdue[0].code} · ${overdue[0].title}`, count: overdue.length, to: `${L.tasks}?id=${overdue[0].id}` });

  const breached = ws.approvals.filter((r) => r.status === 'PENDING' && inScope(r.requesterId) && isStepOverdue(currentStep(r)));
  if (breached.length) out.push({ key: 'sla', tone: 'critical', icon: AlertTriangle, title: `${fmtNumber(breached.length)} approvals past SLA`, detail: `${breached[0].code} · ${breached[0].title}`, count: breached.length, to: L.approvals });

  const checkedIn = new Set(ws.attendance.filter((a) => a.date === today && a.checkIn && !a.checkOut && inScope(a.employeeId)).map((a) => a.employeeId));
  const silent = ws.live.filter((l) => checkedIn.has(l.employeeId)).map((l) => liveView(l)).filter((l) => l.displayStatus === 'STALE' || l.displayStatus === 'OFFLINE');
  if (silent.length)
    out.push({ key: 'silent', tone: 'warning', icon: MapPinOff, title: `${fmtNumber(silent.length)} checked-in, location not fresh`, detail: `${silent.filter((s) => s.displayStatus === 'STALE').length} stale · ${silent.filter((s) => s.displayStatus === 'OFFLINE').length} offline`, count: silent.length, to: L.tracking });

  const devs = ws.devices.filter((d) => d.status === 'ACTIVE' && inScope(d.employeeId));
  const dayAgo = addDays(today, -1);
  const badDevs = devs.filter((d) => d.lastSeenAt.slice(0, 10) < dayAgo || d.rooted || d.mockLocationDetected || versionState(d, versions) === 'BELOW_MIN');
  if (badDevs.length) {
    const parts = [
      [devs.filter((d) => d.lastSeenAt.slice(0, 10) < dayAgo).length, 'not seen 24h+'],
      [devs.filter((d) => d.rooted || d.mockLocationDetected).length, 'rooted / mock GPS'],
      [devs.filter((d) => versionState(d, versions) === 'BELOW_MIN').length, 'below min. app version'],
    ].filter(([n]) => (n as number) > 0);
    out.push({ key: 'devices', tone: 'warning', icon: Smartphone, title: `${fmtNumber(badDevs.length)} devices need attention`, detail: parts.map(([n, l]) => `${n} ${l}`).join(' · '), count: badDevs.length, to: L.devices });
  }

  const late = ws.attendance.filter((a) => a.date === today && a.status === 'LATE' && inScope(a.employeeId));
  if (late.length) out.push({ key: 'late', tone: 'warning', icon: UserX, title: `${fmtNumber(late.length)} late check-ins today`, detail: `Avg ${Math.round(late.reduce((s, a) => s + (a.lateMinutes ?? 0), 0) / late.length)} min late`, count: late.length, to: L.attendance });

  const missed = ws.visits.filter((v) => v.status === 'MISSED' && v.date >= addDays(today, -1) && inScope(v.employeeId));
  if (missed.length) out.push({ key: 'missed', tone: 'warning', icon: BadgeAlert, title: `${fmtNumber(missed.length)} missed ${term.visits.toLowerCase()} (today & yesterday)`, detail: missed.filter((v) => !v.missedReason).length ? `${missed.filter((v) => !v.missedReason).length} without a reason` : 'All have a reason recorded', count: missed.length, to: L.visits });

  if (portal === 'ORG') {
    const flagged = ws.visits.filter((v) => v.flagged && v.date >= addDays(today, -6) && inScope(v.employeeId));
    if (flagged.length) out.push({ key: 'flagged', tone: 'info', icon: ShieldAlert, title: `${fmtNumber(flagged.length)} flagged ${term.visits.toLowerCase()} (7 days)`, detail: 'Out of radius, mock location or other geo flags', count: flagged.length, to: L.visits });
    const pendingCust = ws.customers.filter((c) => c.status === 'PENDING_VERIFICATION' && (!ids || (c.ownerUserId && ids.has(c.ownerUserId))));
    if (pendingCust.length) out.push({ key: 'cust', tone: 'info', icon: BadgeAlert, title: `${fmtNumber(pendingCust.length)} ${term.customers.toLowerCase()} awaiting verification`, detail: 'Created from the field app', count: pendingCust.length, to: L.customers });
  }
  return out;
}

const TONE_CLS: Record<DashAlert['tone'], string> = { critical: 'bg-red-50 text-red-600', warning: 'bg-amber-50 text-amber-600', info: 'bg-sky-50 text-sky-600' };

export function AlertList({ alerts }: { alerts: DashAlert[] }) {
  if (!alerts.length) return <EmptyState title="All clear" description="No overdue work, SLA breaches or device issues right now." compact />;
  return (
    <ul className="divide-y divide-line">
      {alerts.map((a) => (
        <li key={a.key}>
          <Link to={a.to} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50">
            <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', TONE_CLS[a.tone])}>
              <a.icon size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-ink">{a.title}</span>
              <span className="block truncate text-xs text-ink-3">{a.detail}</span>
            </span>
            <ChevronRight size={15} className="shrink-0 text-ink-4" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Small map of live positions coloured by location freshness. */
export function LiveMiniMap({ ws, ids, height = 240, onMarker }: { ws: Workspace; ids: Set<string> | null; height?: number; onMarker?: (employeeId: string) => void }) {
  const views = ws.live.filter((l) => !ids || ids.has(l.employeeId)).map((l) => liveView(l)).filter((l) => l.displayStatus !== 'NOT_TRACKING');
  const name = (id: string) => ws.employees.find((e) => e.id === id)?.fullName ?? 'Employee';
  const markers: MapMarker[] = views.map((l) => ({
    id: l.employeeId,
    pos: { lat: l.lat, lng: l.lng },
    color: LIVE_COLOR[l.displayStatus],
    kind: 'person',
    text: name(l.employeeId)
      .split(' ')
      .map((p) => p[0])
      .join('')
      .slice(0, 2),
    title: `${name(l.employeeId)} · ${LIVE_LABEL[l.displayStatus]} · ${relativeTime(l.lastPingAt)}`,
    faded: l.displayStatus === 'OFFLINE',
    onClick: onMarker ? () => onMarker(l.employeeId) : undefined,
  }));
  const counts = (['LIVE', 'STALE', 'OFFLINE'] as const).map((s) => ({ label: LIVE_LABEL[s], color: LIVE_COLOR[s], value: views.filter((v) => v.displayStatus === s).length }));
  if (!views.length) return <EmptyState icon={MapPinOff} title="No live locations" description="Nobody in scope is sharing location right now." compact />;
  return (
    <div>
      <SimulatedMap markers={markers} height={height} compact seed="dash" />
      <Legend className="px-4 py-2" items={counts} />
    </div>
  );
}

/** Compact ranking (top / bottom) of KPI-engine scorecards. */
export function RankingList({ cards, title, to }: { cards: Scorecard[]; title: string; to?: (c: Scorecard) => string }) {
  return (
    <div>
      <div className="px-4 pt-2 pb-1 text-[11px] font-medium tracking-wide text-ink-3 uppercase">{title}</div>
      <ul>
        {cards.map((c) => {
          const body: ReactNode = (
            <>
              <Avatar name={c.employee.fullName} size="xs" />
              <span className="min-w-0 flex-1 truncate text-[13px]">{c.employee.fullName}</span>
              <span className="hidden w-24 sm:block">
                <span className="block h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full bg-brand-600" style={{ width: `${c.score}%` }} />
                </span>
              </span>
              <span className="tabular w-8 text-right text-[13px] font-semibold">{c.score}</span>
            </>
          );
          return (
            <li key={c.employee.id}>
              {to ? (
                <Link to={to(c)} className="flex items-center gap-2.5 px-4 py-1.5 hover:bg-slate-50">
                  {body}
                </Link>
              ) : (
                <div className="flex items-center gap-2.5 px-4 py-1.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Latest audit entries (actor, action, target). */
export function RecentActivity({ ws, limit = 8, ids }: { ws: Workspace; limit?: number; ids?: Set<string> | null }) {
  const cutoff = nowISO();
  const rows = [...ws.audit]
    .filter((a) => a.at <= cutoff && (!ids || ids.has(a.actorId)))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
  if (!rows.length) return <EmptyState title="No activity yet" compact />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((a) => (
        <li key={a.id} className="flex items-start gap-2.5 px-4 py-2">
          <Avatar name={a.actorName} size="xs" className="mt-0.5" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px]">
              <span className="font-medium">{a.actorName}</span> <span className="text-ink-3">{a.action.replace(/[._]/g, ' ')}</span>
            </span>
            <span className="block truncate text-xs text-ink-3">
              {a.module} · {a.target}
            </span>
          </span>
          <span className="shrink-0 text-[11px] text-ink-4">{relativeTime(a.at)}</span>
        </li>
      ))}
    </ul>
  );
}
