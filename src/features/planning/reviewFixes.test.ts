/**
 * Phase 8 review fixes (PHASE8_UI_REVIEW.md, PHASE8_CODE_REVIEW_CLIENTS.md): the pure rules behind the screens —
 * live-only draft checks that warn and never block, server policy read from the impact / exception, workflow-driven
 * decisions, periods by date window, human period labels, org number formats, shared achievement bands, the
 * transactional edit body, replanning groups and loads, target splits and the daily publish readiness.
 */
import { describe, expect, it } from 'vitest';
import { achievementRule, achievementTone, CLOSED_LOCK_REASONS, countsAsLoad, isFinishedCategory } from './policy';
import { actionNeeds, allowedExceptionActions, commonExceptionActions, escalateAfterOf, exceptionActionOption, impactPolicyOf, targetAnchorOf } from './adapters';
import { latinDigits, numberLocaleOf } from '@/lib/numberLocale';
import { currentPeriod, moneyFormatter, periodText, periodWindow } from './ui';
import { checkDraft, editBodyOf, openingDay, rejectionOf, type Draft } from './PlanBuilder';
import { equalSplit, overlapsPeriod } from './Targets';
import { dayAfter, groupLines, loadAfter } from './Replanning';
import { isReady } from './DailyPublish';
import type { ExceptionRow, Period, PlanImpact, PlanRow, ReplanDetail, TargetDetail } from './schemas';

const draft = (p: Partial<Draft> & { date: string }): Draft => ({
  key: p.id ?? `new-${Math.random()}`,
  itemType: 'VISIT',
  customerId: null,
  title: null,
  sequence: 1,
  timeFrom: null,
  timeTo: null,
  purposeCode: null,
  priorityCode: null,
  expectedOutcome: null,
  beatId: null,
  customerName: null,
  customerCode: null,
  lat: null,
  lng: null,
  source: 'MANUAL' as Draft['source'],
  state: null,
  carryCount: 0,
  origin: null as Draft['origin'],
  visitStatus: null,
  hasDate: true,
  endDate: null,
  metricCode: null,
  value: null,
  targetRef: null,
  ...p,
});
const impact = (over: Partial<PlanImpact> = {}): PlanImpact =>
  ({
    planId: 'p1',
    ok: true,
    days: [
      { date: '2026-12-14', working: true, reason: null, planned: 0, capacity: 2, overCapacity: false },
      { date: '2026-12-15', working: true, reason: null, planned: 0, capacity: 2, overCapacity: false },
    ],
    capacity: [],
    duplicates: [],
    nonWorkingConflicts: [],
    inactiveCustomers: [],
    ...over,
  }) as PlanImpact;

describe('policy (code review H1 / M9)', () => {
  const tones = (pcts: number[], rule?: Parameters<typeof achievementTone>[1]) => pcts.map((p) => achievementTone(p, rule));
  it('colours of an achievement: the limits of the KPI as the organization set them; 100 / 75 only while they are not known', () => {
    expect(tones([100, 99.99, 75, 74.9])).toEqual(['green', 'amber', 'amber', 'red']);
    const kpis = [{ code: 'target_achievement_pct', direction: 'UP' as const, thresholds: { good: 90, warn: 50 } }];
    expect(tones([90, 89, 50, 49], achievementRule(kpis, 'sales_value'))).toEqual(['green', 'amber', 'amber', 'red']);
    expect(achievementRule(undefined, 'sales_value')).toEqual(achievementRule([], null));
  });
  it('no colour where the organization switched the colours off', () => {
    expect(tones([100, 10], achievementRule([{ code: 'target_achievement_pct', direction: 'UP', thresholds: null }], null))).toEqual(['neutral', 'neutral']);
  });
  it('a target whose KPI is better when lower: as far above 100 as the limits are below', () => {
    const kpis = [
      { code: 'target_achievement_pct', direction: 'UP' as const, thresholds: { good: 100, warn: 75 } },
      { code: 'missed_visits', direction: 'DOWN' as const, thresholds: null },
    ];
    expect(tones([40, 100, 100.01, 125, 126], achievementRule(kpis, 'missed_visits'))).toEqual(['green', 'green', 'amber', 'amber', 'red']);
  });
  it('the same numbers as the server (P11-B220, judgeOf): an allowed maximum is green up to 100 whatever the limit, never above', () => {
    const rule = (direction: 'UP' | 'DOWN' | 'NONE', good: number, warn: number, type: 'DOWN' | 'UP' = 'DOWN') =>
      achievementRule([{ code: 'target_achievement_pct', direction, thresholds: { good, warn } }, { code: 'x', direction: type, thresholds: null }], 'x');
    const at = [100, 100.01, 120, 140, 140.01];
    expect(tones(at, rule('UP', 80, 60))).toEqual(['green', 'amber', 'amber', 'amber', 'red']);
    expect(tones([90, 90.01, 130, 130.01], rule('UP', 110, 70))).toEqual(['green', 'amber', 'amber', 'red']);
    // limits the organization saved for "lower is better" are taken as they are, also never green above 100
    expect(tones(at, rule('DOWN', 120, 140))).toEqual(['green', 'amber', 'amber', 'amber', 'red']);
    expect(tones([80, 80.01, 101], rule('DOWN', 80, 100))).toEqual(['green', 'amber', 'red']);
    // a limit with decimals, as exact as the server's: 200 - 66.67 is 133.33
    expect(tones([133.33, 133.34], rule('UP', 80, 66.67))).toEqual(['amber', 'red']);
    // nobody is judged
    expect(tones(at, rule('NONE', 80, 60))).toEqual(Array(5).fill('neutral'));
    // a target to be reached: as before
    expect(tones([80, 79.99, 60, 59.99], rule('UP', 80, 60, 'UP'))).toEqual(['green', 'amber', 'amber', 'red']);
  });
  it('only new and live item states are load; DONE / CANCELLED categories are finished', () => {
    expect(countsAsLoad(null)).toBe(true);
    expect(['PLANNED', 'EXECUTED', 'MISSED', 'PENDING'].every(countsAsLoad)).toBe(true);
    expect(['CARRIED_FORWARD', 'RESCHEDULED', 'REASSIGNED', 'CANCELLED'].some(countsAsLoad)).toBe(false);
    expect(isFinishedCategory('DONE')).toBe(true);
    expect(isFinishedCategory('CANCELLED')).toBe(true);
    expect(isFinishedCategory('OPEN')).toBe(false);
    expect(CLOSED_LOCK_REASONS).toEqual(['COMPLETED', 'CANCELLED', 'PERIOD_ENDED']);
  });
});

describe('builder draft check (code review H1 / H2)', () => {
  it('counts only live lines: moved-away work never makes a false capacity or duplicate problem', () => {
    const original = [
      draft({ id: 'a', date: '2026-12-14', customerId: 'c1', state: 'CARRIED_FORWARD' }),
      draft({ id: 'b', date: '2026-12-14', customerId: 'c2', state: 'RESCHEDULED' }),
      draft({ id: 'c', date: '2026-12-14', customerId: 'c3', state: 'PLANNED' }),
    ];
    const items = [...original, draft({ date: '2026-12-14', customerId: 'c1' }), draft({ date: '2026-12-14', customerId: 'c4' })];
    const days = impact().days.map((d) => ({ ...d, capacity: 3 }));
    // 3 live lines (c3 planned, c1 and c4 new) on a limit of 3; the carried-forward c1 is history, not a duplicate.
    const check = checkDraft(impact({ days }), original, items, false);
    expect(check.capacity).toEqual([]);
    expect(check.duplicates).toEqual([]);
    expect(check.serious).toBe(false);
  });
  it('flags capacity and duplicates as a warning (serious), never as blocking', () => {
    const items = [
      draft({ date: '2026-12-14', customerId: 'c1', customerName: 'One' }),
      draft({ date: '2026-12-14', customerId: 'c1', customerName: 'One' }),
      draft({ date: '2026-12-14', customerId: 'c2' }),
    ];
    const check = checkDraft(impact(), [], items, false);
    expect(check.capacity).toEqual([{ date: '2026-12-14', planned: 3, max: 2 }]);
    expect(check.duplicates).toEqual([{ date: '2026-12-14', name: 'One', n: 2 }]);
    expect(check.serious).toBe(true);
    expect('blocking' in check).toBe(false);
  });
  it('the server policy allowing duplicates removes the duplicate warning', () => {
    const items = [draft({ date: '2026-12-15', customerId: 'c1' }), draft({ date: '2026-12-15', customerId: 'c1' })];
    expect(checkDraft(impact(), [], items, true).duplicates).toEqual([]);
    expect(checkDraft(impact(), [], items, null).duplicates).toHaveLength(1); // unknown policy: warn
  });
});

describe('server policy and actions from the API (§11.9)', () => {
  const opt = (action: string, needs: Partial<Record<'reasonRequired' | 'dateRequired' | 'userRequired', boolean>> = {}) => ({
    action,
    labels: { en: action },
    reasonRequired: false,
    dateRequired: false,
    userRequired: false,
    ...needs,
  });
  it('reads PlanImpact.policy; all null while the impact is not loaded', () => {
    expect(impactPolicyOf(null)).toEqual({ allowDuplicateVisits: null, maxVisitsPerDay: null, carryForwardEscalateAfter: null });
    const withPolicy = { ...impact(), policy: { allowDuplicateVisits: true, maxVisitsPerDay: 12, carryForwardEscalateAfter: 0, reapproveOnEdit: true } } as PlanImpact;
    expect(impactPolicyOf(withPolicy)).toEqual({ allowDuplicateVisits: true, maxVisitsPerDay: 12, carryForwardEscalateAfter: 0 });
  });
  it("exception actions are the server's availableActions (unknown codes ignored), with labels and needs", () => {
    const row = { availableActions: [opt('RESCHEDULE', { dateRequired: true }), opt('NOPE'), opt('CANCEL', { reasonRequired: true })] };
    expect(allowedExceptionActions(row)).toEqual(['RESCHEDULE', 'CANCEL']);
    expect(allowedExceptionActions(null)).toEqual([]);
    expect(allowedExceptionActions({ availableActions: [] })).toEqual([]);
    expect(exceptionActionOption(row, 'RESCHEDULE')).toMatchObject({ labels: { en: 'RESCHEDULE' }, dateRequired: true });
    expect(exceptionActionOption(row, 'CLOSE')).toBeNull();
    expect(exceptionActionOption(null, 'CLOSE')).toBeNull();
  });
  it("bulk: only the actions every selected row allows; needs are the union of the rows' options", () => {
    const a = { availableActions: [opt('RESCHEDULE', { dateRequired: true }), opt('CANCEL', { reasonRequired: true }), opt('CLOSE')] };
    const b = { availableActions: [opt('CLOSE', { reasonRequired: true }), opt('CANCEL')] };
    expect(commonExceptionActions([a, b])).toEqual(['CANCEL', 'CLOSE']);
    expect(commonExceptionActions([])).toEqual([]);
    expect(actionNeeds([exceptionActionOption(a, 'CLOSE'), exceptionActionOption(b, 'CLOSE')])).toEqual({ date: false, user: false, reason: true });
    expect(actionNeeds([exceptionActionOption(a, 'RESCHEDULE')])).toEqual({ date: true, user: false, reason: false });
    expect(actionNeeds([null])).toEqual({ date: false, user: false, reason: false });
  });
  it('escalation limit from the first source with a policy (0 = never)', () => {
    expect(escalateAfterOf({}, { policy: { carryForwardEscalateAfter: 4 } })).toBe(4);
    expect(escalateAfterOf({ policy: { carryForwardEscalateAfter: 0 } }, { policy: { carryForwardEscalateAfter: 4 } })).toBe(0);
    expect(escalateAfterOf(null, {})).toBeNull();
  });
  it("a target opens at the caller's share (myShare), else the whole target", () => {
    const target = { allocations: [{ id: 'al1' }, { id: 'al2' }], myShare: null } as unknown as TargetDetail;
    expect(targetAnchorOf(target)).toBeNull();
    const share = { allocationId: 'al2', nodeId: 'pune', nodeName: 'Pune', value: 80, allocated: 0, remaining: 80 };
    expect(targetAnchorOf({ ...target, myShare: share })).toBe('al2');
    // A share without an allocation yet: nothing to open below.
    expect(targetAnchorOf({ ...target, myShare: { ...share, allocationId: null } })).toBeNull();
  });
});

describe('workflow-driven plan decisions (code review H3)', () => {
  it('rejection reason only for the REJECT that put the plan in its current CANCELLED-category state', () => {
    const v = (version: number, action: string, status: string, reason: string | null = null) => ({ version, action, status, reason, at: `2026-12-1${version}T00:00:00Z`, itemCount: 1 });
    const rejected = { status: 'SENT_BACK', statusCategory: 'CANCELLED', versions: [v(1, 'CREATED', 'DRAFT'), v(2, 'SUBMIT', 'SUBMITTED'), v(3, 'REJECT', 'SENT_BACK', 'Too few visits')] };
    expect(rejectionOf(rejected as never)).toBe('Too few visits');
    const cancelled = { status: 'CANCELLED', statusCategory: 'CANCELLED', versions: [v(3, 'REJECT', 'REJECTED', 'old'), v(4, 'REOPEN', 'DRAFT'), v(5, 'CANCEL', 'CANCELLED')] };
    expect(rejectionOf(cancelled as never)).toBeNull();
    expect(rejectionOf({ ...rejected, statusCategory: 'OPEN' } as never)).toBeNull();
  });
  it('daily publish readiness uses engine categories and the publish move, never state names', () => {
    const row = (p: Partial<PlanRow>) => ({ publishedAt: null, pendingApproval: false, statusCategory: 'OPEN', ...p }) as PlanRow;
    expect(isReady(row({}))).toBe(true);
    expect(isReady(row({ statusCategory: 'IN_PROGRESS' }))).toBe(false);
    expect(isReady(row({ statusCategory: 'DONE' }))).toBe(false);
    expect(isReady(row({ publishedAt: '2026-12-16T03:00:00Z' }))).toBe(false);
    expect(isReady(row({ pendingApproval: true }))).toBe(false);
    expect(isReady({ ...row({}), actions: [{ action: 'cancel' }] } as unknown as PlanRow)).toBe(false);
    expect(isReady({ ...row({}), actions: [{ action: 'publish' }] } as unknown as PlanRow)).toBe(true);
  });
});

describe('transactional save body and opening day (code review H4, UI review M6)', () => {
  it("one body: removals, patches with the new day, additions and each changed day's full order, with the reason", () => {
    const original = [
      draft({ id: 'a', date: '2026-12-14', sequence: 1, customerId: 'c1' }),
      draft({ id: 'b', date: '2026-12-14', sequence: 2, customerId: 'c2' }),
      draft({ id: 'x', date: '2026-12-15', sequence: 1, customerId: 'c9' }),
    ];
    const items = [
      draft({ id: 'b', date: '2026-12-14', sequence: 1, customerId: 'c2' }),
      draft({ id: 'a', date: '2026-12-14', sequence: 2, customerId: 'c1' }),
      draft({ date: '2026-12-14', sequence: 3, customerId: 'c3' }),
    ];
    const body = editBodyOf(7, original, items, 'Swap two shops');
    expect(body.version).toBe(7);
    expect(body.reason).toBe('Swap two shops');
    expect(body.remove).toEqual(['x']);
    expect(body.add).toHaveLength(1);
    expect(body.add[0]).toMatchObject({ customerId: 'c3', date: '2026-12-14' });
    expect('sequence' in body.add[0]).toBe(false);
    expect(body.update).toEqual([]); // only the order changed: it travels in `sequences`
    expect(body.sequences).toEqual(
      [
        { date: '2026-12-14', itemIds: ['b', 'a', 'add:0'] },
        { date: '2026-12-15', itemIds: [] },
      ].filter((d) => d.itemIds.length),
    );
  });
  it('opens on today inside the period, else the first later day with work, else the first day with work', () => {
    const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
    expect(openingDay(days, [], '2026-12-16')).toBe('2026-12-16');
    expect(openingDay(days, [{ date: '2026-12-15' }, { date: '2026-12-17' }], '2026-12-13')).toBe('2026-12-15');
    expect(openingDay(days, [{ date: '2026-12-14' }], '2026-12-20')).toBe('2026-12-14');
    expect(openingDay(days, [], '2026-12-20')).toBe('2026-12-14');
  });
});

describe('periods and formats (code review M4 / M9, UI review M7 / M8)', () => {
  it('periods are fetched by a date window around today; no fallback to the oldest one', () => {
    expect(periodWindow('DAY', '2026-12-16')).toEqual({ from: '2026-10-15', to: '2027-02-16' });
    expect(periodWindow('WEEK', '2026-12-16').from < '2026-01-01').toBe(true);
    const list = [{ id: 'old', startDate: '2025-01-01', endDate: '2025-01-07' }] as Period[];
    expect(currentPeriod(list, '2026-12-16')).toBeNull();
  });
  it('human period labels: month name, day, range — never a raw code', () => {
    const fmt = { date: (v: string) => v.split('-').reverse().join('/') };
    expect(periodText('MONTH', '2026-12-01', '2026-12-31', fmt, 'en-IN')).toBe('December 2026');
    expect(periodText('DAY', '2026-12-16', '2026-12-16', fmt)).toBe('16/12/2026');
    expect(periodText('WEEK', '2026-12-14', '2026-12-20', fmt)).toBe('14/12/2026 – 20/12/2026');
  });
  it('number locale from the org locale / language; unknown currency → plain number (no invented INR)', () => {
    expect(numberLocaleOf('de-DE', 'en')).toBe('de-DE');
    expect(numberLocaleOf(null, 'mr')).toBe('mr-IN');
    // the real server's organizations have `locale: 'en'`: the same grouping as in reports and notices
    expect(numberLocaleOf('en', 'en')).toBe('en-IN');
    expect(moneyFormatter(numberLocaleOf('en', 'en'), 'INR').format(800000)).toBe('₹8,00,000');
    expect(numberLocaleOf(null, null)).toBeUndefined();
    // the same digits as in reports and cards: Marathi alone would write १.५
    expect(new Intl.NumberFormat('mr-IN').format(1.5)).toBe('१.५');
    expect(new Intl.NumberFormat(latinDigits('mr-IN')).format(1.5)).toBe('1.5');
    expect([latinDigits(undefined), latinDigits('en-IN-u-nu-latn')]).toEqual([undefined, 'en-IN-u-nu-latn']);
    expect(moneyFormatter('en-US', 'USD').format(1200)).toBe('$1,200');
    expect(moneyFormatter('en-US', null).format(1200.5)).toBe('1,200.5');
    expect(moneyFormatter('en-US', 'not-a-code').format(7)).toBe('7');
  });
});

describe('targets (code review M6, UI review L7)', () => {
  it('equal split gives whole numbers for counts and exact totals', () => {
    expect(equalSplit(10, 3, true)).toEqual([4, 3, 3]);
    expect(equalSplit(100, 3, false)).toEqual([33.33, 33.33, 33.34]);
    expect(equalSplit(5, 0, true)).toEqual([]);
  });
  it('people placed at any time in the period can hold a share', () => {
    expect(overlapsPeriod({ effectiveFrom: '2026-11-01', effectiveTo: '2026-12-05' }, '2026-12-01', '2026-12-31')).toBe(true);
    expect(overlapsPeriod({ effectiveFrom: '2027-01-02', effectiveTo: null }, '2026-12-01', '2026-12-31')).toBe(false);
    expect(overlapsPeriod({ effectiveFrom: '2026-01-01', effectiveTo: '2026-11-30' }, '2026-12-01', '2026-12-31')).toBe(false);
  });
});

describe('replanning (UI review M2 / M3, code review M3)', () => {
  const ex = (id: string) => ({ id, version: 1 }) as ExceptionRow;
  it('groups lines by action, person and day; each group keeps its rows', () => {
    const plan = {
      a: { pick: true, action: 'REASSIGN' as const, userId: 'u2', date: '2026-12-17' },
      b: { pick: true, action: 'REASSIGN' as const, userId: 'u2', date: '2026-12-17' },
      c: { pick: true, action: 'CANCEL' as const, userId: null, date: '2026-12-17' },
    };
    const groups = groupLines([ex('a'), ex('b'), ex('c')], plan, 'Sick');
    expect(groups).toHaveLength(2);
    expect(groups[0].rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(groups[1].input).toEqual({ action: 'CANCEL', date: undefined, userId: undefined, reason: 'Sick' });
  });
  it('free capacity per person and day goes down as lines are assigned', () => {
    const availability = [{ userId: 'u2', userName: 'Neha', days: [{ date: '2026-12-17', planned: 8, capacity: 10, free: 2, available: true }] }] as ReplanDetail['availability'];
    const lines = [0, 1, 2].map(() => ({ action: 'REASSIGN' as const, userId: 'u2', date: '2026-12-17' }));
    expect(loadAfter(availability, lines)).toEqual([{ userId: 'u2', userName: 'Neha', date: '2026-12-17', planned: 11, capacity: 10, free: -1 }]);
  });
  it('lines without a suggestion default to the day after the absence', () => {
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
  });
});
