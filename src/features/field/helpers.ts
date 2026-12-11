/**
 * Shared read helpers for territory / customer / beat plan / visit screens (F5).
 */
import type { ApprovalRequest, ApprovalRequestType, BeatPlan, BeatStop, Customer, EntityDef, FieldDef, Priority, Tone, Visit, Workspace } from '@/types';
import { addDays, daysBetween, fmtDateTime, nowISO, relativeTime, startOfWeek, todayISO } from '@/lib/time';

export const CUSTOMER_SYSTEM_KEYS = ['name', 'code', 'type', 'category', 'contactPerson', 'phone', 'address', 'city', 'pincode', 'location'] as const;

export function customerEntity(ws: Workspace): EntityDef | undefined {
  return ws.entities.find((e) => e.isSystem) ?? ws.entities.find((e) => e.key === 'customer');
}

export function customerFields(ws: Workspace): FieldDef[] {
  return customerEntity(ws)?.fields ?? [];
}

/** Flatten a customer (system props + dynamic data) into the value bag the form engine uses. */
export function customerValues(c: Customer): Record<string, unknown> {
  return {
    ...c.data,
    name: c.name,
    code: c.code,
    type: c.type,
    category: c.category,
    contactPerson: c.contactPerson,
    phone: c.phone,
    address: c.address,
    city: c.city,
    pincode: c.pincode,
    location: c.location ? { ...c.location, accuracy: 10 } : undefined,
  };
}

/** Write a value bag back onto a customer (draft). */
export function applyCustomerValues(c: Customer, values: Record<string, unknown>) {
  const str = (k: string) => (values[k] === undefined || values[k] === null ? '' : String(values[k]));
  c.name = str('name').trim();
  c.code = str('code').trim();
  c.type = str('type');
  c.category = (str('category') || 'C') as Customer['category'];
  c.contactPerson = str('contactPerson');
  c.phone = str('phone');
  c.address = str('address');
  c.city = str('city');
  c.pincode = str('pincode');
  const loc = values.location as { lat: number; lng: number } | undefined;
  if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) c.location = { lat: loc.lat, lng: loc.lng };
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) if (!(CUSTOMER_SYSTEM_KEYS as readonly string[]).includes(k)) data[k] = v;
  c.data = data;
}

/** Newest approval request for a source record (approvals are unshifted, so the first match is newest). */
export function approvalFor(ws: Workspace, type: ApprovalRequestType, refId: string): ApprovalRequest | undefined {
  return ws.approvals.find((a) => a.type === type && a.refId === refId);
}

export function pendingApprovalFor(ws: Workspace, type: ApprovalRequestType, refId: string): ApprovalRequest | undefined {
  return ws.approvals.find((a) => a.type === type && a.refId === refId && a.status === 'PENDING');
}

export interface PlanStats {
  total: number;
  visited: number;
  missed: number;
  skipped: number;
  planned: number;
  due: number;
  days: number;
  adherencePct: number;
}

export function planStats(plan: BeatPlan, today = todayISO()): PlanStats {
  const total = plan.stops.length;
  const visited = plan.stops.filter((s) => s.status === 'VISITED').length;
  const missed = plan.stops.filter((s) => s.status === 'MISSED').length;
  const skipped = plan.stops.filter((s) => s.status === 'SKIPPED').length;
  const planned = plan.stops.filter((s) => s.status === 'PLANNED').length;
  const due = plan.stops.filter((s) => s.date < today || s.status !== 'PLANNED').length;
  const days = new Set(plan.stops.map((s) => s.date)).size;
  return { total, visited, missed, skipped, planned, due, days, adherencePct: due ? Math.round((visited / due) * 100) : 0 };
}

export function stopsByDay(plan: BeatPlan): [string, BeatStop[]][] {
  const map = new Map<string, BeatStop[]>();
  for (const s of plan.stops) map.set(s.date, [...(map.get(s.date) ?? []), s]);
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, list]) => [d, list.slice().sort((a, b) => a.sequence - b.sequence)]);
}

export function daysSince(iso?: string | null): number | null {
  if (!iso) return null;
  return daysBetween(iso.slice(0, 10), todayISO());
}

/** Visit-frequency norm: A/B/C → visits per month → interval in days. */
export function normIntervalDays(ws: Workspace, c: Customer): number {
  const perMonth = ws.visitNorms[c.category] ?? 1;
  return Math.max(1, Math.round(30 / Math.max(1, perMonth)));
}

export function isDueForVisit(ws: Workspace, c: Customer): boolean {
  const d = daysSince(c.lastVisitAt);
  return d === null || d >= normIntervalDays(ws, c);
}

export function completedVisitsOf(ws: Workspace, customerId: string, days: number): Visit[] {
  const from = addDays(todayISO(), -days + 1);
  return ws.visits.filter((v) => v.customerId === customerId && v.status === 'COMPLETED' && v.date >= from);
}

export const PRIORITY_TONE: Record<Priority, Tone> = { HIGH: 'red', MEDIUM: 'amber', LOW: 'neutral' };
export const CLASS_COLOR: Record<Customer['category'], string> = { A: '#257de0', B: '#f47230', C: '#00b894' };
export const CLASS_TONE: Record<Customer['category'], Tone> = { A: 'blue', B: 'amber', C: 'teal' };

export function weekOptions(span = 4): { value: string; label: string }[] {
  const cur = startOfWeek(todayISO());
  const out: { value: string; label: string }[] = [];
  for (let i = -span; i <= span; i++) {
    const w = addDays(cur, i * 7);
    out.push({ value: w, label: `${i === 0 ? 'This week' : i === 1 ? 'Next week' : i === -1 ? 'Last week' : `Week of`} · ${w.slice(8, 10)}/${w.slice(5, 7)}` });
  }
  return out;
}

export const PERIOD_LABEL: Record<BeatPlan['period'], string> = { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly' };
export const RECURRENCE_LABEL: Record<BeatPlan['recurrence'], string> = { NONE: 'One-off', WEEKLY: 'Repeats weekly', FORTNIGHTLY: 'Repeats fortnightly', MONTHLY: 'Repeats monthly' };

/** Is the plan in a state that its owner may still edit? */
export function isPlanEditable(plan: BeatPlan): boolean {
  return plan.status === 'DRAFT' || plan.status === 'REJECTED';
}

/** Lock instant per policy: N days before start at the lock time. */
export function lockInstant(plan: BeatPlan, lockTime: string, lockDaysBefore: number): string {
  const d = addDays(plan.startDate, -lockDaysBefore);
  const [h, m] = lockTime.split(':').map(Number);
  const [y, mo, da] = d.split('-').map(Number);
  return new Date(y, mo - 1, da, h, m).toISOString();
}

/** Nearest customer in scope to a point (used for map selections). */
export function customersOf(ws: Workspace, ids: Set<string>): Customer[] {
  return ws.customers.filter((c) => ids.has(c.id));
}

export function fmtINR(n?: number | null): string {
  if (!n) return '—';
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

/** Relative time for past instants; seed data can carry future timestamps (e.g. next week's submissions), shown as a date instead. */
export function pastRelative(iso?: string | null): string {
  if (!iso) return '—';
  return iso > nowISO() ? fmtDateTime(iso) : relativeTime(iso);
}
