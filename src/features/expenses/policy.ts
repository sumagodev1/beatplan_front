/**
 * Expense policy checks (PRD M13): per-grade limits, per-km rates, receipt thresholds and
 * GPS-distance verification of claimed kilometres. Used live in the claim builder and in review.
 */
import type { Employee, ExpenseClaim, ExpenseItem, ExpensePolicy, ExpenseType, Workspace } from '@/types';
import { buildDayTimeline } from '@/lib/gps';

export const EXPENSE_TYPES: ExpenseType[] = ['TA', 'DA', 'FUEL', 'LODGING', 'CLIENT_MEAL', 'MISC'];

export const EXPENSE_TYPE_META: Record<ExpenseType, { label: string; short: string; color: string; hint: string }> = {
  TA: { label: 'Travel allowance (TA)', short: 'TA', color: '#257de0', hint: 'Local conveyance paid per km, verified against GPS distance' },
  DA: { label: 'Daily allowance (DA)', short: 'DA', color: '#f47230', hint: 'Fixed per working day by grade' },
  FUEL: { label: 'Fuel', short: 'Fuel', color: '#00b894', hint: 'Fuel bills for outstation / company vehicle' },
  LODGING: { label: 'Lodging', short: 'Lodging', color: '#f2a600', hint: 'Hotel stay, capped per night by grade' },
  CLIENT_MEAL: { label: 'Client meals', short: 'Meals', color: '#ee7fac', hint: 'Client entertainment, capped per occasion' },
  MISC: { label: 'Miscellaneous', short: 'Misc', color: '#6a4ce2', hint: 'Parking, printouts, courier…' },
};

export const TRAVEL_MODE_LABEL: Record<NonNullable<ExpenseItem['travelMode']>, string> = {
  BIKE: 'Two-wheeler',
  CAR: 'Car',
  PUBLIC: 'Public transport',
};

/** Allowed tolerance between claimed and GPS-filtered kilometres. */
export const KM_TOLERANCE = { pct: 0.1, absKm: 2 };

export function policyForGrade(ws: Workspace, grade: string | undefined): ExpensePolicy {
  return ws.expensePolicies.find((p) => p.grade === grade) ?? ws.expensePolicies[0] ?? { grade: 'G1', daPerDay: 350, ratePerKmBike: 3.5, ratePerKmCar: 7, lodgingPerNight: 1500, clientMealCap: 400, miscCap: 300, receiptAbove: 250 };
}

export function policyForEmployee(ws: Workspace, employeeId: string): ExpensePolicy {
  const e = ws.employees.find((x) => x.id === employeeId);
  return policyForGrade(ws, e?.grade);
}

export function ratePerKm(policy: ExpensePolicy, mode: ExpenseItem['travelMode']): number | null {
  if (mode === 'CAR') return policy.ratePerKmCar;
  if (mode === 'BIKE') return policy.ratePerKmBike;
  return null; // public transport: actuals against receipt
}

export function defaultTravelMode(e: Employee | undefined): NonNullable<ExpenseItem['travelMode']> {
  return e?.customData?.vehicle === 'Car' ? 'CAR' : 'BIKE';
}

/** GPS-filtered distance for a day (simulated location stream → accuracy/jump filtered). */
export function gpsKmFor(ws: Workspace, employeeId: string, date: string): number {
  const t = buildDayTimeline(ws, employeeId, date);
  return Math.round(t.filteredKm * 10) / 10;
}

export function kmVariance(item: Pick<ExpenseItem, 'claimedKm' | 'gpsKm'>): { diffKm: number; pct: number; flagged: boolean } | null {
  if (item.claimedKm === undefined || item.gpsKm === undefined) return null;
  const diffKm = Math.round((item.claimedKm - item.gpsKm) * 10) / 10;
  const pct = item.gpsKm > 0 ? Math.round((diffKm / item.gpsKm) * 100) : item.claimedKm > 0 ? 100 : 0;
  const flagged = diffKm > Math.max(KM_TOLERANCE.absKm, item.gpsKm * KM_TOLERANCE.pct);
  return { diffKm, pct, flagged };
}

export interface ItemCheck {
  limit?: number;
  violation: boolean;
  notes: string[];
}

/** Evaluate one line item against the grade policy. */
export function checkItem(item: ExpenseItem, policy: ExpensePolicy): ItemCheck {
  const notes: string[] = [];
  let limit: number | undefined;
  switch (item.type) {
    case 'TA': {
      const rate = ratePerKm(policy, item.travelMode);
      if (rate !== null && item.claimedKm !== undefined) {
        limit = Math.round(item.claimedKm * rate);
        if (item.amount > limit + 1) notes.push(`Above per-km rate (₹${rate}/km × ${item.claimedKm} km = ₹${limit})`);
      }
      const v = kmVariance(item);
      if (v?.flagged) notes.push(`Claimed ${item.claimedKm} km vs GPS ${item.gpsKm} km (+${v.diffKm} km)`);
      break;
    }
    case 'DA':
      limit = policy.daPerDay;
      break;
    case 'LODGING':
      limit = policy.lodgingPerNight;
      break;
    case 'CLIENT_MEAL':
      limit = policy.clientMealCap;
      break;
    case 'MISC':
      limit = policy.miscCap;
      break;
    case 'FUEL':
      break;
  }
  if (limit !== undefined && item.type !== 'TA' && item.amount > limit) notes.push(`Above ${item.type === 'LODGING' ? 'per-night ' : ''}cap ₹${limit.toLocaleString('en-IN')}`);
  if (!item.receipt && item.amount > policy.receiptAbove && item.type !== 'DA' && !(item.type === 'TA' && item.travelMode !== 'PUBLIC')) notes.push(`Receipt missing above ₹${policy.receiptAbove}`);
  return { limit, violation: notes.length > 0, notes };
}

/** Returns items with limit / violation / violationNote recomputed. */
export function applyPolicy(items: ExpenseItem[], policy: ExpensePolicy): ExpenseItem[] {
  return items.map((it) => {
    const c = checkItem(it, policy);
    return { ...it, limit: c.limit, violation: c.violation, violationNote: c.notes.length ? c.notes.join(' · ') : undefined };
  });
}

export function claimTotals(claim: Pick<ExpenseClaim, 'items'>) {
  const byType = Object.fromEntries(EXPENSE_TYPES.map((t) => [t, 0])) as Record<ExpenseType, number>;
  for (const i of claim.items) byType[i.type] += i.amount;
  const total = claim.items.reduce((s, i) => s + i.amount, 0);
  const violations = claim.items.filter((i) => i.violation).length;
  const flaggedAmount = claim.items.filter((i) => i.violation).reduce((s, i) => s + i.amount, 0);
  const claimedKm = claim.items.reduce((s, i) => s + (i.claimedKm ?? 0), 0);
  const gpsKm = claim.items.reduce((s, i) => s + (i.gpsKm ?? 0), 0);
  return { byType, total, violations, flaggedAmount, claimedKm: Math.round(claimedKm * 10) / 10, gpsKm: Math.round(gpsKm * 10) / 10 };
}

/** Classify a violation note for analytics. */
export function violationKind(note?: string): 'KM' | 'CAP' | 'RECEIPT' | 'RATE' | 'OTHER' {
  if (!note) return 'OTHER';
  if (/GPS/i.test(note)) return 'KM';
  if (/receipt/i.test(note)) return 'RECEIPT';
  if (/per-km/i.test(note)) return 'RATE';
  if (/cap/i.test(note)) return 'CAP';
  return 'OTHER';
}

export const VIOLATION_KIND_LABEL: Record<ReturnType<typeof violationKind>, string> = {
  KM: 'Claimed km above GPS distance',
  CAP: 'Above grade cap',
  RECEIPT: 'Receipt missing',
  RATE: 'Above per-km rate',
  OTHER: 'Other',
};

export const CLAIM_OPEN_STATUSES = ['SUBMITTED'] as const;
