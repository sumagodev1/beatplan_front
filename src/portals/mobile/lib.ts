import { useEffect, useMemo, useState } from 'react';
import type { BeatPlan, BeatStop, Device, Employee, FormDef, LatLng, PolicySettings, Workspace } from '@/types';
import type { SelectOption } from '@/components/ui';
import { scopedCustomerIds } from '@/lib/rbac';
import { offsetM } from '@/lib/geo';
import { resolvePolicy } from '@/lib/policy';
import { hashString } from '@/lib/utils';
import { now, todayISO } from '@/lib/time';
import { permissionView, personasOf, useTerm, type PermissionView, type Persona } from '@/hooks';
import { useMobile } from './store';
import { useMobileWs } from './actions';

export interface MobileCtx {
  ws: Workspace;
  me: Employee;
  perms: PermissionView;
  policy: PolicySettings;
  term: ReturnType<typeof useTerm>;
  isManager: boolean;
}

/** The signed-in mobile user with the device's (optimistic) view of the workspace. */
export function useMobileCtx(): MobileCtx {
  const ws = useMobileWs();
  const userId = useMobile((s) => s.userId);
  const term = useTerm();
  return useMemo(() => {
    const me = ws.employees.find((e) => e.id === userId) ?? ws.employees[0];
    const perms = permissionView(ws, me.id);
    const policy = resolvePolicy(ws, me.id).effective;
    const isManager = perms.has('gps.live.view') || perms.has('approval.request.act') || perms.has('portal.manager.access');
    return { ws, me, perms, policy, term, isManager };
  }, [ws, userId, term]);
}

/** People who can use the mobile app in this tenant (one per role, field users first). */
export function mobilePersonas(ws: Workspace): Persona[] {
  const list = personasOf(ws).filter((p) => permissionView(ws, p.userId).has('portal.mobile.access'));
  const rank = (p: Persona) => (p.suggestedPortal === 'EMPLOYEE' ? 0 : p.suggestedPortal === 'MANAGER' ? 1 : 2);
  return list.sort((a, b) => rank(a) - rank(b));
}

export function defaultMobileUser(ws: Workspace): string | null {
  return mobilePersonas(ws)[0]?.userId ?? null;
}

export function deviceOf(ws: Workspace, userId: string): Device | undefined {
  return ws.devices.find((d) => d.employeeId === userId && d.status === 'ACTIVE' && d.isPrimary) ?? ws.devices.find((d) => d.employeeId === userId && d.status === 'ACTIVE');
}

/** Today's active plan for the user (approved / in progress, or submitted awaiting approval). */
export function todaysPlan(ws: Workspace, userId: string, date = todayISO()): { plan?: BeatPlan; stops: BeatStop[] } {
  const plans = ws.beatPlans.filter((p) => p.employeeId === userId && !p.isTemplate && p.startDate <= date && p.endDate >= date);
  const rank = (s: BeatPlan['status']) => ({ IN_PROGRESS: 0, APPROVED: 1, SUBMITTED: 2, DRAFT: 3, COMPLETED: 4, REJECTED: 5 })[s];
  const plan = plans.sort((a, b) => rank(a.status) - rank(b.status))[0];
  const stops = plan ? plan.stops.filter((s) => s.date === date).sort((a, b) => a.sequence - b.sequence) : [];
  return { plan, stops };
}

/** Last known position of the user (live fix → today's punch → territory/office). */
export function lastKnownPosition(ws: Workspace, userId: string): LatLng {
  const live = ws.live.find((l) => l.employeeId === userId);
  if (live && live.status !== 'NOT_TRACKING') return { lat: live.lat, lng: live.lng };
  const att = ws.attendance.find((a) => a.employeeId === userId && a.date === todayISO());
  if (att?.checkIn?.location) return att.checkIn.location;
  const me = ws.employees.find((e) => e.id === userId);
  const terr = ws.nodes.find((n) => n.id === me?.territoryNodeIds[0]);
  if (terr?.center) return terr.center;
  if (live) return { lat: live.lat, lng: live.lng };
  return ws.officeLocations[0]?.location ?? { lat: 18.5204, lng: 73.8567 };
}

/**
 * Simulated GPS fix. When a target is given the demo "position" switch decides whether the phone is
 * near it (≈30–60 m) or far from it (≈ radius + 250 m); otherwise the last known position is used.
 */
export function simulatedFix(ws: Workspace, userId: string, sim: 'NEAR' | 'FAR', target?: LatLng, radiusM = 200, salt = ''): { pos: LatLng; accuracyM: number } {
  const h = hashString(userId + salt);
  const accuracyM = 6 + (h % 14);
  if (!target) return { pos: lastKnownPosition(ws, userId), accuracyM };
  const angle = (h % 360) * (Math.PI / 180);
  const dist = sim === 'NEAR' ? 25 + (h % 35) : radiusM + 220 + (h % 180);
  return { pos: offsetM(target, Math.sin(angle) * dist, Math.cos(angle) * dist), accuracyM };
}

export function useNow(intervalMs = 1000): Date {
  const [t, setT] = useState(() => now());
  useEffect(() => {
    const id = setInterval(() => setT(now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return t;
}

/** Semantic-version compare: negative when a < b. */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export const EXPENSE_TYPE_LABEL: Record<string, string> = {
  TA: 'Travel (TA)',
  DA: 'Daily allowance (DA)',
  FUEL: 'Fuel',
  LODGING: 'Lodging',
  CLIENT_MEAL: 'Client meal',
  MISC: 'Miscellaneous',
};

export function elapsed(fromISO: string, ref: Date): string {
  const s = Math.max(0, Math.floor((ref.getTime() - new Date(fromISO).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h > 0 ? `${h}:` : ''}${String(m).padStart(h > 0 ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`;
}

/** Options for 'reference' fields in dynamic forms (customers in scope, or records of a dynamic entity). */
export function referenceOptions(ws: Workspace, userId: string): (entityKey: string) => SelectOption[] {
  return (entityKey: string) => {
    if (entityKey === 'customer') {
      const ids = scopedCustomerIds(ws, userId);
      return ws.customers.filter((c) => ids.has(c.id) && c.status !== 'REJECTED').map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }));
    }
    const ent = ws.entities.find((e) => e.key === entityKey);
    const titleKey = ent?.fields.find((f) => f.type === 'text')?.key;
    return ws.records
      .filter((r) => r.entityKey === entityKey)
      .slice(0, 200)
      .map((r) => ({ value: r.id, label: String((titleKey && r.data[titleKey]) || r.id) }));
  };
}

/** Published forms this user may fill on the app (assignedRoleIds empty = everyone). */
export function formsFor(ws: Workspace, me: Employee, purpose?: FormDef['purpose']): FormDef[] {
  return ws.forms.filter((f) => f.status === 'PUBLISHED' && (!purpose || f.purpose === purpose) && (f.assignedRoleIds.length === 0 || f.assignedRoleIds.some((r) => me.roleIds.includes(r))));
}
