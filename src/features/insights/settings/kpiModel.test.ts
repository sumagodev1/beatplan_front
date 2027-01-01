/** Phase 11 §3.4: the KPI formula in plain words, the changed-only PATCH body, restatement months and the coded issues. */
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api';
import { draftOf, formulaWords, measureNamer, restateMonths, thresholdWords, updateBodyOf, plannedChange } from './kpiModel';
import { issueText, kpiSaveProblem, type KpiNames } from './kpiErrors';
import type { KpiDefinition } from './schemas';

const name = measureNamer(null);
const kpi = (c: string) => ({ attendance_pct: 'Attendance', visit_adherence_pct: 'Visit adherence' })[c] ?? c;
const row = (over: Partial<KpiDefinition> = {}): KpiDefinition => ({
  id: '1',
  code: 'x_a',
  labels: { en: 'A' },
  unit: 'COUNT',
  aggregation: 'SUM',
  active: true,
  version: 3,
  formula: { kind: 'SUM', numerator: { completed_visits: 1 }, scale: 1 },
  needsDefinition: false,
  definitionVersion: 2,
  versionInForce: 2,
  effectiveFrom: '2026-01-01',
  direction: 'UP',
  thresholds: null,
  sortOrder: 10,
  targetTypes: [],
  standard: false,
  measures: [],
  requires: [],
  modules: [],
  frozenAtClosure: false,
  period: false,
  ...over,
});
const names: KpiNames = { measure: name, kpi, targetType: (c) => `T:${c}`, date: (d) => `D:${d}` };

describe('formula words', () => {
  it('says the gap to a target as a difference: nothing it is compared with', () => {
    const gap = { kind: 'TARGET', numerator: { target: 1, actual: -1 }, scale: 1 } as const;
    expect(formulaWords(gap, 'COUNT', name, kpi)).toBe(`${name('target')} − ${name('actual')}`);
    const share = { ...gap, numerator: { actual: 1 }, denominator: { target: 1 }, scale: 100 };
    expect(formulaWords(share, 'PERCENT', name, kpi)).toBe(`${name('actual')} compared with ${name('target')}`);
  });

  it('reads sums, shares, mixes and scales without formula language', () => {
    expect(formulaWords({ kind: 'SUM', numerator: { completed_visits: 1, missed_visits: -1, planned_visits: 2 }, scale: 1 }, 'COUNT', name, kpi)).toMatch(/^.+ − .+ \+ 2 × .+$/);
    expect(formulaWords({ kind: 'RATIO', numerator: { completed_visits: 1 }, denominator: { planned_visits: 1 }, scale: 100 }, 'PERCENT', name, kpi)).toContain('as a share of');
    expect(formulaWords({ kind: 'COMPOSITE', components: { attendance_pct: 60, visit_adherence_pct: 40 }, scale: 1 }, 'PERCENT', name, kpi)).toBe(
      'Weighted mix of Attendance: 60 %, Visit adherence: 40 %',
    );
    expect(formulaWords({ kind: 'SUM', numerator: { completed_visits: 1 }, scale: 1000 }, 'COUNT', name, kpi)).toContain('multiplied by');
    expect(formulaWords(null, 'COUNT', name, kpi)).toMatch(/Not defined/);
    expect(name('field:orderValue')).toBe('orderValue');
  });
  it('words the colour limits by direction', () => {
    expect(thresholdWords({ good: 80, warn: 60 }, 'UP', ' %')).toBe('Good from 80 %, needs attention from 60 %');
    expect(thresholdWords({ good: 2, warn: 5 }, 'DOWN', '')).toBe('Good up to 2, needs attention up to 5');
    expect(thresholdWords(null, 'UP', '')).toBe('No colours');
  });
});

describe('changed-only body', () => {
  it('is null without a change and carries only the changed parts', () => {
    const r = row();
    expect(updateBodyOf(r, draftOf(r, '2026-12-24'))).toBeNull();
    expect(updateBodyOf(r, { ...draftOf(r, '2026-12-24'), active: false, reason: ' why ' })).toEqual({ version: 3, active: false, reason: 'why' });
    const later = { ...draftOf(r, '2026-12-24'), direction: 'DOWN' as const, when: 'LATER' as const, laterDay: '2027-01-05' };
    expect(updateBodyOf(r, later)).toEqual({ version: 3, direction: 'DOWN', effectiveFrom: '2027-01-05' });
    // a later day alone, without a change of the counting, is not sent
    expect(updateBodyOf(r, { ...draftOf(r, '2026-12-24'), sortOrder: 4, when: 'LATER', laterDay: '2027-01-05' })).toEqual({ version: 3, sortOrder: 4 });
    expect(updateBodyOf(r, draftOf(r, '2026-12-24'), true)).toEqual({ version: 3, replaceScheduled: true });
  });
  it('restating sends the whole definition', () => {
    const r = row({ thresholds: { good: 5, warn: 3 } });
    expect(updateBodyOf(r, { ...draftOf(r, '2026-12-24'), when: 'RESTATE', restateMonth: '2026-10-01', reason: 'fix' })).toEqual({
      version: 3,
      formula: { kind: 'SUM', numerator: { completed_visits: 1 }, scale: 1 },
      direction: 'UP',
      thresholds: { good: 5, warn: 3 },
      restateFrom: '2026-10-01',
      reason: 'fix',
    });
  });
  it('offers the first of 14 months and knows a planned change', () => {
    const m = restateMonths('2026-12-24');
    expect(m[0]).toBe('2026-12-01');
    expect(m.at(-1)).toBe('2025-11-01');
    expect(plannedChange(row({ effectiveFrom: '2027-01-01', definitionVersion: 3, versionInForce: 2 }), '2026-12-24')).toEqual({ from: '2027-01-01', version: 3 });
    expect(plannedChange(row(), '2026-12-24')).toBeNull();
  });
});

describe('answers in plain words', () => {
  const err = (code: string, status: number, details: unknown) => new ApiError({ code, message: 'x', status, details });
  it('reads the 409s', () => {
    expect(kpiSaveProblem(err('CONFLICT', 409, { reason: 'SCHEDULED_CHANGE', version: 4, effectiveFrom: '2027-01-01' }), names)).toEqual({ kind: 'SCHEDULED', version: 4, from: '2027-01-01' });
    expect(kpiSaveProblem(err('CONFLICT', 409, { reason: 'VERSION_CONFLICT', currentVersion: 4 }), names)).toEqual({ kind: 'STALE' });
    expect(kpiSaveProblem(err('CONFLICT', 409, { reason: 'IN_USE', targetTypes: ['SALES'] }), names)).toEqual({ kind: 'MESSAGE', text: expect.stringContaining('T:SALES') });
    expect(kpiSaveProblem(err('CONFLICT', 409, { reason: 'IN_USE', kpis: ['attendance_pct'] }), names)).toEqual({ kind: 'MESSAGE', text: expect.stringContaining('Attendance') });
  });
  it('words the coded issues with the part they name', () => {
    expect(issueText({ path: 'formula.components', code: 'SUM_NOT_100', params: { sum: 80 } }, names)).toContain('80 %');
    expect(issueText({ path: 'formula.numerator.field:x', code: 'UNKNOWN_MEASURE' }, names)).toMatch(/^x: /);
    expect(issueText({ path: 'formula', code: 'REQUIRED', params: { changedSince: '2026-11-01', version: 3 } }, names)).toContain('D:2026-11-01');
    expect(issueText({ path: 'restateFrom', code: 'OUT_OF_RANGE', params: { min: '2025-11-01', max: '2026-12-24' } }, names)).toContain('D:2025-11-01');
    expect(issueText({ path: 'thresholds', code: 'WRONG_ORDER', params: { direction: 'DOWN' } }, names)).toContain('lower');
  });
});

describe('review of e427812: planned changes, repeated figures, signs and brackets', () => {
  const planned = row({ formula: { kind: 'SUM', numerator: { planned_visits: 1 }, scale: 1 }, definitionVersion: 3, versionInForce: 2, effectiveFrom: '2027-01-10' });
  const inForce = { formula: { kind: 'SUM' as const, numerator: { completed_visits: 1 }, scale: 1 }, direction: 'UP' as const, thresholds: { good: 80, warn: 60 } };
  it('the draft starts from today’s rule; a threshold today sends the whole rule while a change is planned', () => {
    const d = draftOf(planned, '2026-12-24', inForce);
    expect(d.numerator).toEqual([{ key: 'completed_visits', weight: 1 }]);
    const body = updateBodyOf(planned, { ...d, good: 90 }, true, { base: inForce, planned: true });
    expect(body).toEqual({ version: 3, formula: { kind: 'SUM', numerator: { completed_visits: 1 }, scale: 1 }, direction: 'UP', thresholds: { good: 90, warn: 60 }, replaceScheduled: true });
    expect(updateBodyOf(planned, d, false, { base: inForce, planned: true })).toBeNull();
    expect(updateBodyOf(planned, { ...d, labels: { ...d.labels, en: 'B' } }, false, { base: inForce, planned: true })).toEqual({ version: 3, labels: { en: 'B' } });
  });
  it('rulesOf: the version in force and every planned change, oldest first', async () => {
    const { rulesOf } = await import('./kpiModel');
    const v = (version: number, effectiveFrom: string, inForce: boolean, key: string) => ({
      version,
      effectiveFrom,
      inForce,
      formula: { kind: 'SUM' as const, numerator: { [key]: 1 }, scale: 1 },
      direction: 'UP' as const,
      thresholds: null,
      changeNote: null,
      release: null,
      actor: null,
      createdAt: '',
    });
    const r = rulesOf(planned, [v(4, '2027-02-01', false, 'missed_visits'), v(3, '2027-01-10', false, 'planned_visits'), v(2, '2026-01-01', true, 'completed_visits')], '2026-12-24');
    expect(r.inForce.formula?.numerator).toEqual({ completed_visits: 1 });
    expect(r.planned.map((p) => [p.from, p.version])).toEqual([
      ['2027-01-10', 3],
      ['2027-02-01', 4],
    ]);
  });
  it('rulesOf / versionState: a planned change replaced by a newer one, or taken back, is no longer planned (review of 1287b86)', async () => {
    const { rulesOf, versionState } = await import('./kpiModel');
    const v = (version: number, effectiveFrom: string, inForce: boolean, key: string | null) => ({
      version,
      effectiveFrom,
      inForce,
      formula: key ? { kind: 'SUM' as const, numerator: { [key]: 1 }, scale: 1 } : null,
      direction: 'UP' as const,
      thresholds: null,
      changeNote: null,
      release: null,
      actor: null,
      createdAt: '',
    });
    const today = '2026-12-24';
    // replaced: version 4 is planned for the same day as version 3
    const replaced = [v(4, '2027-01-10', false, 'missed_visits'), v(3, '2027-01-10', false, 'planned_visits'), v(2, '2026-01-01', true, 'completed_visits')];
    expect(rulesOf(planned, replaced, today).planned.map((p) => p.version)).toEqual([4]);
    expect(replaced.map((x) => versionState(x, replaced, today))).toEqual(['planned', 'replaced', 'inForce']);
    // taken back (version 4 from today with the old formula), then planned anew (version 5)
    const takenBack = [
      v(5, '2027-02-01', false, 'missed_visits'),
      v(4, '2026-12-24', true, 'completed_visits'),
      v(3, '2027-01-10', false, 'planned_visits'),
      v(2, '2026-01-01', false, 'completed_visits'),
    ];
    const r = rulesOf(planned, takenBack, today);
    expect(r.planned.map((p) => [p.from, p.version])).toEqual([['2027-02-01', 5]]);
    expect(r.inForce.formula?.numerator).toEqual({ completed_visits: 1 });
    expect(takenBack.map((x) => versionState(x, takenBack, today))).toEqual(['planned', 'inForce', 'replaced', 'replaced']);
    // a newer version without a formula (labels / thresholds only) does not end a planned change
    const labelsOnly = [v(4, '2026-12-20', true, null), v(3, '2027-01-10', false, 'planned_visits')];
    expect(rulesOf(planned, labelsOnly, today).planned.map((p) => p.version)).toEqual([3]);
  });
  it('rulesForRow: versions loaded for an older row version are never used (review of 1287b86)', async () => {
    const { rulesForRow, versionsKeyOf } = await import('./kpiModel');
    const v = (version: number, effectiveFrom: string, inForce: boolean, key: string) => ({
      version,
      effectiveFrom,
      inForce,
      formula: { kind: 'SUM' as const, numerator: { [key]: 1 }, scale: 1 },
      direction: 'UP' as const,
      thresholds: null,
      changeNote: null,
      release: null,
      actor: null,
      createdAt: '',
    });
    const before = [v(3, '2027-01-10', false, 'planned_visits'), v(2, '2026-01-01', true, 'completed_visits')];
    const loaded = new Map([[versionsKeyOf({ code: planned.code, version: planned.version - 1 }), before]]);
    expect(rulesForRow(planned, loaded, '2026-12-24')).toBeNull();
    loaded.set(versionsKeyOf(planned), before);
    expect(rulesForRow(planned, loaded, '2026-12-24')?.planned.map((p) => p.version)).toEqual([3]);
  });
  it('the same figure on two lines is a message with its name', async () => {
    const { draftProblems } = await import('./kpiModel');
    const d = {
      ...draftOf(row(), '2026-12-24'),
      numerator: [
        { key: 'completed_visits', weight: 1 },
        { key: 'completed_visits', weight: 2 },
      ],
    };
    expect(draftProblems(d, false, names).some((p) => p.includes(name('completed_visits')) && p.includes('twice'))).toBe(true);
  });
  it('limits keep their minus sign; sums inside a ratio are in brackets', () => {
    expect(thresholdWords({ good: -2, warn: -5 }, 'UP', '')).toBe('Good from -2, needs attention from -5');
    const w = formulaWords({ kind: 'RATIO', numerator: { completed_visits: 1, missed_visits: -0.5 }, denominator: { planned_visits: 1, missed_visits: 1 }, scale: 1 }, 'COUNT', name, kpi);
    expect(w).toMatch(/^\(.+ − 0\.5 × .+\) divided by \(.+ \+ .+\)$/);
    expect(formulaWords({ kind: 'RATIO', numerator: { completed_visits: 1 }, denominator: { planned_visits: 1 }, scale: 100 }, 'PERCENT', name, kpi)).not.toContain('(');
  });
  describe('a part with weight 0, and the half-day correction of attended days (§2.3)', () => {
    const named = (k: string) => ({ half_days: 'Half days', attended_days: 'Days attended', working_days: 'Working days', missed_visits: 'Missed visits' })[k] ?? k;
    const attendance = (half: number) => formulaWords({ kind: 'RATIO', numerator: { attended_days: 1, half_days: half }, denominator: { working_days: 1 }, scale: 100 }, 'PERCENT', named, kpi);
    it.each([
      [0, 'Days attended as a share of Working days; a half day counts as a full day'],
      [-0.5, 'Days attended as a share of Working days; a half day counts as half'],
      [-1, 'Days attended as a share of Working days; a half day doesn’t count'],
      [-0.25, 'Days attended as a share of Working days; a half day counts as 0.75 of a day'],
    ])('half days with weight %s', (w, text) => {
      expect(attendance(w)).toBe(text);
      expect(attendance(w)).not.toMatch(/×|not taken into account/);
    });
    it('another measure with weight 0: said after the formula', () => {
      expect(formulaWords({ kind: 'RATIO', numerator: { completed_visits: 1, missed_visits: 0 }, denominator: { planned_visits: 1 }, scale: 100 }, 'PERCENT', named, kpi)).toBe(
        'completed_visits as a share of planned_visits; Missed visits not taken into account',
      );
    });
    it('half days without attended days are an ordinary part', () => {
      expect(formulaWords({ kind: 'SUM', numerator: { half_days: 1 }, scale: 1 }, 'COUNT', named, kpi)).toBe('Half days');
    });
  });
  it('replaceScheduled with nothing waiting is worded', () => {
    expect(issueText({ path: 'replaceScheduled', code: 'NOTHING_TO_CHANGE' }, names)).toMatch(/No planned change is waiting/);
  });
});
