/**
 * Phase 11 §8.2a (v2.1): presets on the organization's calendar, with the clock of §2.10a — now = Monday
 * 11 January 2027, 10:00 in Asia/Kolkata (04:30 UTC), week start Monday, fixture week 4 to 10 January 2027.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orgDayOf } from '@/lib/time';
import { OLD_RANGE_WORDS, isoWeekday, orderedRange, periodFromSearch, periodToSearch, presetDays, weekStartOf } from './period';

const NOW = '2027-01-11T04:30:00.000Z';
const TZ = 'Asia/Kolkata';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

describe('the organization day of the fixture clock', () => {
  it('is Monday 11 January 2027 in Kolkata', () => {
    const today = orgDayOf(new Date(), TZ);
    expect(today).toBe('2027-01-11');
    expect(isoWeekday(today)).toBe(1);
  });

  it('is the organization day, not the UTC day, just after midnight in Kolkata', () => {
    vi.setSystemTime(new Date('2027-01-10T19:00:00.000Z')); // 00:30 on 11 January in Kolkata
    expect(orgDayOf(new Date(), TZ)).toBe('2027-01-11');
    expect(orgDayOf(new Date(), 'America/New_York')).toBe('2027-01-10');
  });
});

describe('presetDays (§8.2a)', () => {
  const today = '2027-01-11';
  it.each([
    ['TODAY', '2027-01-11', '2027-01-11'],
    ['YESTERDAY', '2027-01-10', '2027-01-10'],
    ['THIS_WEEK', '2027-01-11', '2027-01-17'],
    ['LAST_WEEK', '2027-01-04', '2027-01-10'],
    ['THIS_MONTH', '2027-01-01', '2027-01-31'],
    ['LAST_MONTH', '2026-12-01', '2026-12-31'],
    ['LAST_7_DAYS', '2027-01-05', '2027-01-11'],
    ['LAST_30_DAYS', '2026-12-13', '2027-01-11'],
  ] as const)('%s with week start Monday → %s … %s', (preset, from, to) => {
    expect(presetDays(preset, today, 1)).toEqual({ from, to });
  });

  it('LAST_WEEK is the fixture week 4 to 10 January', () => {
    expect(presetDays('LAST_WEEK', today, 1)).toEqual({ from: '2027-01-04', to: '2027-01-10' });
  });

  it('follows the organization week start', () => {
    expect(weekStartOf(today, 7)).toBe('2027-01-10'); // Sunday
    expect(presetDays('THIS_WEEK', today, 7)).toEqual({ from: '2027-01-10', to: '2027-01-16' });
    expect(presetDays('LAST_WEEK', today, 6)).toEqual({ from: '2027-01-02', to: '2027-01-08' }); // Saturday
    expect(weekStartOf('2027-01-17', 1)).toBe('2027-01-11');
  });

  it('handles month ends and leap years', () => {
    expect(presetDays('LAST_MONTH', '2028-03-01', 1)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(presetDays('THIS_MONTH', '2027-02-14', 1)).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });
});

describe('the period in the address', () => {
  const fallback = { preset: 'THIS_WEEK' } as const;
  it('reads presets, the old range words, free dates and a period id', () => {
    expect(periodFromSearch(new URLSearchParams('period=LAST_MONTH'), fallback)).toEqual({ preset: 'LAST_MONTH' });
    for (const [word, preset] of Object.entries(OLD_RANGE_WORDS)) expect(periodFromSearch(new URLSearchParams(`period=${word}`), fallback)).toEqual({ preset });
    expect(OLD_RANGE_WORDS).toEqual({ today: 'TODAY', week: 'THIS_WEEK', '7d': 'LAST_7_DAYS', '30d': 'LAST_30_DAYS', mtd: 'THIS_MONTH' });
    expect(periodFromSearch(new URLSearchParams('from=2027-01-04&to=2027-01-10'), fallback)).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    expect(periodFromSearch(new URLSearchParams('periodId=p1&period=TODAY'), fallback)).toEqual({ periodId: 'p1' });
  });

  it('a half-typed or unknown value is the fallback, never a guess', () => {
    expect(periodFromSearch(new URLSearchParams('from=2027-01-0&to=2027-01-10'), fallback)).toBe(fallback);
    expect(periodFromSearch(new URLSearchParams('from=2027-01-04'), fallback)).toBe(fallback);
    expect(periodFromSearch(new URLSearchParams('period=custom'), fallback)).toBe(fallback);
    expect(periodFromSearch(new URLSearchParams('period=NEXT_WEEK'), fallback)).toBe(fallback);
  });

  it('writes one shape and keeps the other filters', () => {
    const s = new URLSearchParams('nodeId=n1&period=TODAY');
    expect(periodToSearch({ from: '2027-01-04', to: '2027-01-10' }, s).toString()).toBe('nodeId=n1&from=2027-01-04&to=2027-01-10');
    expect(periodToSearch({ preset: 'LAST_7_DAYS' }, new URLSearchParams('from=a&to=b&userId=u')).toString()).toBe('userId=u&period=LAST_7_DAYS');
    expect(periodToSearch({ periodId: 'w2' }, s).toString()).toBe('nodeId=n1&periodId=w2');
  });

  it('sends a free range in order', () => {
    expect(orderedRange('2027-01-10', '2027-01-04')).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    expect(orderedRange('2027-01-04', '2027-01-04')).toEqual({ from: '2027-01-04', to: '2027-01-04' });
  });
});
