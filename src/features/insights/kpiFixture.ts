/**
 * Phase 11 W2: the numbers of the in-browser figures mock — PHASE11_CONTRACT §2.10 typed in. kpiFixture.test.ts holds
 * the mock against the server's own answers (`src/api/generated/kpi-fix.json`, §2.10a, step 1), so a number the server
 * changes fails there. The parts are kept here because the mock also needs the cases the file has no answer for (days,
 * SCOPE, PARTIAL, inactive people, other periods).
 *
 * The fixture week is Monday to Sunday. Each person has parts per node: C is in North until Wednesday (`C_N`) and in
 * South from Thursday (`C_S`). A node adds the parts placed in it; ORG adds one customer of the territory tree that has
 * no person (Coverage % only). Amounts are thousandths, so the server's rounding (half away from zero, on the unrounded
 * parts) is done once here. Only distance has days: the contract prints weeks, so its split over the days is an
 * assumption that adds up to the weeks (DECISIONS_LOG P11-W77); every other KPI has no day values (BUILDING).
 */

/** A SUM in thousandths, or a RATIO as [numerator, denominator] in thousandths. */
export type FixCell = number | readonly [number, number];
export type FixPart = 'A' | 'B' | 'C_N' | 'C_S' | 'ORG_EXTRA';
export type FixSubject = 'ORG' | 'ROOT' | 'NORTH' | 'SOUTH' | 'A' | 'B' | 'C';

const k = (n: number) => Math.round(n * 1000);
const r = (num: number, den: number) => [k(num), k(den)] as const;

/** §2.10, by part; the comments name the contract's line. */
const PARTS: Record<FixPart, Record<string, FixCell>> = {
  A: {
    attendance_pct: r(4, 5),
    planned_visits: k(9),
    completed_visits: k(8),
    missed_visits: k(2),
    pending_visits: k(1),
    carry_forward_count: k(1),
    unplanned_visits: k(2),
    visit_adherence_pct: r(6, 9),
    productive_visit_pct: r(5, 8),
    coverage_pct: r(5, 7),
    sales_value: k(2400.75),
    order_count: k(3),
    collection_value: k(2000),
    new_customers: k(2),
    activities_done: k(1),
    task_completion_pct: r(3, 5),
    approval_turnaround: r(360, 3),
    distance_travelled: k(40),
    tracking_compliance_pct: r(1800, 2000),
    expense_per_visit: r(550.5, 8),
  },
  B: {
    attendance_pct: r(3, 5),
    planned_visits: k(6),
    completed_visits: k(3),
    missed_visits: k(2),
    pending_visits: k(1),
    carry_forward_count: 0,
    unplanned_visits: 0,
    visit_adherence_pct: r(3, 6),
    productive_visit_pct: r(1, 3),
    coverage_pct: r(2, 4),
    sales_value: k(1000),
    order_count: k(1),
    collection_value: 0,
    new_customers: 0,
    activities_done: k(1),
    task_completion_pct: r(2, 2),
    approval_turnaround: r(60, 1),
    distance_travelled: k(26.5),
    tracking_compliance_pct: r(900, 1200),
    expense_per_visit: r(120, 3),
  },
  // C Monday to Wednesday, in North; Coverage % goes by the last day, so all of C's customers count in South
  C_N: {
    attendance_pct: r(3, 3),
    planned_visits: k(4),
    completed_visits: k(3),
    missed_visits: k(1),
    pending_visits: 0,
    carry_forward_count: 0,
    unplanned_visits: 0,
    visit_adherence_pct: r(3, 4),
    productive_visit_pct: r(2, 3),
    coverage_pct: r(0, 0),
    sales_value: k(500),
    order_count: k(1),
    collection_value: k(1500),
    new_customers: 0,
    activities_done: 0,
    task_completion_pct: r(0, 1),
    approval_turnaround: r(0, 0),
    distance_travelled: k(20),
    tracking_compliance_pct: r(1200, 1500),
    expense_per_visit: r(210, 3),
  },
  C_S: {
    attendance_pct: r(1, 2),
    planned_visits: k(4),
    completed_visits: k(3),
    missed_visits: 0,
    pending_visits: k(1),
    carry_forward_count: k(1),
    unplanned_visits: k(1),
    visit_adherence_pct: r(2, 4),
    productive_visit_pct: r(1, 3),
    coverage_pct: r(4, 5),
    sales_value: k(300),
    order_count: k(1),
    collection_value: 0,
    new_customers: k(1),
    activities_done: 0,
    task_completion_pct: r(1, 2),
    approval_turnaround: r(600, 1),
    distance_travelled: k(5.125),
    tracking_compliance_pct: r(150, 600),
    expense_per_visit: r(90, 3),
  },
  // the customer of T1 with the interval 7 and no person: in ORG's Coverage %, not in the reporting tree's
  ORG_EXTRA: { coverage_pct: r(0, 1) },
};

/** Distance per day of the week (index 0 = first day), thousandths; adds up to the parts above. */
const DISTANCE_DAYS: Partial<Record<FixPart, readonly number[]>> = {
  A: [k(12.345), 0, k(15.25), 0, k(8.1), k(4.305), 0],
  B: [k(10.5), 0, k(6.25), k(9.75), 0, 0, 0],
  C_N: [k(6), k(8), k(6), 0, 0, 0, 0],
  C_S: [0, 0, 0, k(5.125), 0, 0, 0],
};
const FIX_DAY_CODES = new Set(['distance_travelled']);

/** The parts of a subject, as the server adds them (a node: the facts placed in it on each day). */
export const FIX_SUBJECT_PARTS: Record<FixSubject, readonly FixPart[]> = {
  ORG: ['A', 'B', 'C_N', 'C_S', 'ORG_EXTRA'],
  ROOT: ['A', 'B', 'C_N', 'C_S'],
  NORTH: ['A', 'B', 'C_N'],
  SOUTH: ['C_S'],
  A: ['A'],
  B: ['B'],
  C: ['C_N', 'C_S'],
};

/** §2.10 targets, per subject and target type: thousandths. C's sales target 0 answers NO_BASE. */
const TARGETS: Partial<Record<FixSubject, Record<string, number>>> = {
  A: { SALES: k(3200), VISIT: k(8), NEW_CUSTOMER: k(1) },
  B: { VISIT: k(5) },
  C: { SALES: 0 },
  NORTH: { SALES: k(6000) },
};
/** §2.8b example (P11-C55): a node target of 100 km, for an organization that measures a target type by distance. */
const GPS_NODE_TARGET = k(100);

export function fixTarget(subject: FixSubject, type: { code: string; gps: boolean }): number | null {
  if (type.gps) return subject === 'NORTH' || subject === 'ROOT' || subject === 'ORG' ? GPS_NODE_TARGET : null;
  return TARGETS[subject]?.[type.code] ?? null;
}

/** The sum of the parts of one KPI, or null when the fixture has no number for it (BUILDING). */
export function fixSum(code: string, parts: readonly FixPart[], day?: number): FixCell | null {
  if (day !== undefined) {
    if (!FIX_DAY_CODES.has(code)) return null;
    return parts.reduce((s, p) => s + (DISTANCE_DAYS[p]?.[day] ?? 0), 0);
  }
  let sum: number | null = null;
  let num = 0;
  let den = 0;
  let ratio = false;
  for (const p of parts) {
    const c = PARTS[p][code];
    if (c === undefined) continue;
    if (typeof c === 'number') sum = (sum ?? 0) + c;
    else {
      ratio = true;
      num += c[0];
      den += c[1];
    }
  }
  if (ratio) return [num, den];
  return sum;
}

/** Is any part not 0 for this KPI (the `hiddenPeople` test of §2.8a/§2.8b)? */
export function fixHasValue(code: string, parts: readonly FixPart[], day?: number): boolean {
  const c = fixSum(code, parts, day);
  if (c === null) return false;
  return typeof c === 'number' ? c !== 0 : c[0] !== 0 || c[1] !== 0;
}

/** Thousandths → the server's decimal string with 2 places, rounded half away from zero. */
export function milsToDecimal(mils: number): string {
  const hundredths = Math.sign(mils) * Math.round(Math.abs(mils) / 10);
  return hundredthsToDecimal(hundredths);
}
function hundredthsToDecimal(h: number): string {
  const neg = h < 0;
  const a = Math.abs(h);
  const whole = Math.floor(a / 100);
  const frac = String(a % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}
/** A ratio's value: ×100 for a percentage, from the unrounded parts; null for a denominator of 0 or below (NO_BASE). */
export function ratioToDecimal(num: number, den: number, percent: boolean): string | null {
  if (den <= 0) return null;
  const q = (num / den) * (percent ? 100 : 1) * 100;
  return hundredthsToDecimal(Math.sign(q) * Math.round(Math.abs(q)));
}
