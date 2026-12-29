/** Phase 11 §8.2a (v2.3): what a screen may ask for, so it never offers a choice the server refuses. */
import { describe, expect, it } from 'vitest';
import { allowedBreakdowns, allowedBuckets, breakdownRequestIssues, valuesRequestIssues } from './requestRules';

const daily = { code: 'completed_visits', period: false };
const coverage = { code: 'coverage_pct', period: true };
const score = { code: 'productivity_score', period: true };

describe('allowedBuckets', () => {
  it('no daily split for a KPI with period measures (coverage, and a score that contains it)', () => {
    expect(allowedBuckets([daily], 31)).toEqual(['DAY', 'WEEK', 'MONTH']);
    expect(allowedBuckets([coverage], 31)).toEqual(['WEEK', 'MONTH']);
    expect(allowedBuckets([daily, score], 7)).toEqual(['WEEK', 'MONTH']);
  });

  it('by day at most 92 days, by week or month at most 366', () => {
    expect(allowedBuckets([daily], 92)).toContain('DAY');
    expect(allowedBuckets([daily], 93)).toEqual(['WEEK', 'MONTH']);
    expect(allowedBuckets([daily], 366)).toEqual(['WEEK', 'MONTH']);
    expect(allowedBuckets([daily], 367)).toEqual([]);
  });
});

describe('allowedBreakdowns', () => {
  it('child nodes only for ORG or NODE; by day only without period measures', () => {
    expect(allowedBreakdowns([daily], 'ORG')).toEqual(['CHILD_NODES', 'PEOPLE', 'DAY']);
    expect(allowedBreakdowns([daily], 'ME')).toEqual(['DAY']);
    expect(allowedBreakdowns([daily], 'USER')).toEqual(['DAY']);
    expect(allowedBreakdowns([coverage], 'ME')).toEqual([]);
    expect(allowedBreakdowns([coverage], 'NODE')).toEqual(['CHILD_NODES', 'PEOPLE']);
  });
});

describe('valuesRequestIssues', () => {
  const period = { preset: 'THIS_WEEK' as const };
  it('1 to 30 codes, none twice, at most 10 with a trend', () => {
    expect(valuesRequestIssues({ codes: [], period })).toEqual([{ path: 'codes', code: 'OUT_OF_RANGE' }]);
    expect(valuesRequestIssues({ codes: ['a', 'a'], period })).toEqual([{ path: 'codes', code: 'NOT_ALLOWED' }]);
    expect(valuesRequestIssues({ codes: Array.from({ length: 30 }, (_, i) => `k${i}`), period })).toEqual([]);
    expect(valuesRequestIssues({ codes: Array.from({ length: 11 }, (_, i) => `k${i}`), period, bucket: 'WEEK' })).toEqual([{ path: 'codes', code: 'OUT_OF_RANGE' }]);
  });

  it('filters not with a USER or ME subject (one issue per key, as the server)', () => {
    expect(valuesRequestIssues({ codes: ['a'], period, subject: { kind: 'ME' }, filters: { teamId: 't' } })).toEqual([{ path: 'filters.teamId', code: 'NOT_ALLOWED' }]);
    expect(valuesRequestIssues({ codes: ['a'], period, subject: { kind: 'ORG' }, filters: { teamId: 't' } })).toEqual([]);
  });

  it('free dates in order', () => {
    expect(valuesRequestIssues({ codes: ['a'], period: { from: '2027-01-10', to: '2027-01-04' } })).toEqual([{ path: 'period.to', code: 'WRONG_ORDER' }]);
  });
});

describe('breakdownRequestIssues', () => {
  it('1 to 10 codes; sort by value names one of them; search not by day', () => {
    const base = { by: 'PEOPLE' as const, period: { preset: 'LAST_WEEK' as const } };
    expect(breakdownRequestIssues({ ...base, codes: Array.from({ length: 11 }, (_, i) => `k${i}`) })).toEqual([{ path: 'codes', code: 'OUT_OF_RANGE' }]);
    expect(breakdownRequestIssues({ ...base, codes: ['a'], sort: { by: 'VALUE', dir: 'DESC' } })).toEqual([{ path: 'sort.code', code: 'REQUIRED' }]);
    expect(breakdownRequestIssues({ ...base, codes: ['a'], sort: { by: 'VALUE', code: 'b', dir: 'DESC' } })).toEqual([{ path: 'sort.code', code: 'NOT_ALLOWED' }]);
    expect(breakdownRequestIssues({ ...base, by: 'DAY', codes: ['a'], q: 'x' })).toEqual([{ path: 'q', code: 'NOT_ALLOWED' }]);
    expect(breakdownRequestIssues({ ...base, codes: ['a'], q: 'x'.repeat(81) })).toEqual([{ path: 'q', code: 'OUT_OF_RANGE' }]);
    expect(breakdownRequestIssues({ ...base, codes: ['a'], sort: { by: 'VALUE', code: 'a', dir: 'ASC' }, q: 'Ravi' })).toEqual([]);
  });
});
