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
