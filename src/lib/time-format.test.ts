import { afterEach, describe, expect, it, vi } from 'vitest';
import * as time from './time';
import { fmtBytesKb, fmtCompact, fmtMoney, fmtMoneyCompact, fmtNumber, fmtPct, humanize, maskMobile, pct, plural } from './format';

describe('time helpers', () => {
  afterEach(() => vi.useRealTimers());

  it('does date arithmetic on local ISO dates', () => {
    expect(time.addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(time.addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(time.addMonths('2026-01-31', 1)).toBe('2026-03-03');
    expect(time.daysBetween('2026-03-01', '2026-03-31')).toBe(30);
    expect(time.startOfWeek('2026-12-13')).toBe('2026-12-07'); // Sunday → Monday before
    expect(time.startOfWeek('2026-12-14')).toBe('2026-12-14');
    expect(time.startOfMonth('2026-12-14')).toBe('2026-12-01');
    expect(time.endOfMonth('2026-02-10')).toBe('2026-02-28');
    expect(time.endOfMonth('2028-02-10')).toBe('2028-02-29');
    expect(time.dateRange('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(time.dateRange('2026-01-02', '2026-01-01')).toEqual([]);
    expect(time.dayOfWeek('2026-12-14')).toBe(1);
    expect(time.toISODate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(time.parseDate('2026-01-05T10:00:00Z').getDate()).toBe(5);
  });

  it('works with times and minutes', () => {
    const iso = time.atTime('2026-12-14', '09:30');
    expect(time.hhmm(iso)).toBe('09:30');
    expect(time.localDateOf(iso)).toBe('2026-12-14');
    expect(time.addMinutes(iso, 90)).toBe(time.atTime('2026-12-14', '11:00'));
    expect(time.minutesBetween(iso, time.atTime('2026-12-14', '17:45'))).toBe(495);
  });

  it('keeps the demo date while using the real time of day', () => {
    const demo = time.getDemoDate();
    expect(time.todayISO()).toBe(demo);
    expect(time.toISODate(time.now())).toBe(demo);
    // The clock stands still: it is read more than once, and a millisecond may pass in between.
    vi.useFakeTimers({ now: Date.now() });
    expect(time.nowISO()).toBe(time.now().toISOString().slice(0, 19) + time.nowISO().slice(19));
    vi.setSystemTime(new Date(2030, 5, 15, 8, 0, 0));
    time.resetDemoDate();
    expect(time.getDemoDate()).toBe('2030-06-15');
    expect(localStorage.getItem('beatplan.v2.demoDate')).toBe('2030-06-15');
  });

  it('formats dates, times and durations', () => {
    expect(time.fmtDate(null)).toBe('—');
    expect(time.fmtDate('2026-12-14')).toBe('14 Dec 2026');
    expect(time.fmtShortDate('2026-12-14')).toBe('14 Dec');
    expect(time.fmtShortDate(undefined)).toBe('—');
    expect(time.fmtWeekday('2026-12-14')).toMatch(/Mon/);
    expect(time.fmtTime(null)).toBe('—');
    expect(time.fmtTime(time.atTime('2026-12-14', '15:05')).toLowerCase()).toMatch(/03:05\s?pm/);
    expect(time.fmtDateTime(time.atTime('2026-12-14', '15:05'))).toMatch(/^14 Dec, /);
    expect(time.fmtDateTime(undefined)).toBe('—');
    expect(time.fmtMonth('2026-12')).toBe('Dec 2026');
    expect(time.fmtDuration(null)).toBe('—');
    expect(time.fmtDuration(45)).toBe('45m');
    expect(time.fmtDuration(120)).toBe('2h');
    expect(time.fmtDuration(135)).toBe('2h 15m');
  });

  it('formats relative time in both directions', () => {
    const ref = new Date('2026-12-14T12:00:00Z');
    const ago = (sec: number) => new Date(ref.getTime() - sec * 1000).toISOString();
    expect(time.relativeTime(null, ref)).toBe('—');
    expect(time.relativeTime(ago(10), ref)).toBe('just now');
    expect(time.relativeTime(ago(-10), ref)).toBe('in a moment');
    expect(time.relativeTime(ago(600), ref)).toBe('10 min ago');
    expect(time.relativeTime(ago(-7200), ref)).toBe('in 2 h');
    expect(time.relativeTime(ago(3 * 86400), ref)).toBe('3 d ago');
    expect(time.relativeTime('2026-01-01', ref)).toBe('01 Jan 2026');
  });
});

describe('format helpers', () => {
  it('formats numbers in Indian grouping and handles missing values', () => {
    expect(fmtNumber(1234567)).toBe('12,34,567');
    expect(fmtNumber(undefined)).toBe('—');
    expect(fmtNumber(NaN)).toBe('—');
    expect(fmtCompact(1500)).toBe('1.5K');
    expect(fmtCompact(null)).toBe('—');
  });

  it('formats money and compact money (lakh / crore)', () => {
    expect(fmtMoney(125000)).toBe('₹1,25,000');
    expect(fmtMoney(12.5, 'INR', 2)).toBe('₹12.50');
    expect(fmtMoney(10, 'USD')).toMatch(/\$10/);
    expect(fmtMoney(null)).toBe('—');
    expect(fmtMoneyCompact(25_000_000)).toBe('₹2.50 Cr');
    expect(fmtMoneyCompact(250_000)).toBe('₹2.50 L');
    expect(fmtMoneyCompact(2500)).toBe('₹2.5K');
    expect(fmtMoneyCompact(2500, 'USD')).toBe('$2.5K');
    expect(fmtMoneyCompact(2500, 'EUR')).toBe('€2.5K');
    expect(fmtMoneyCompact(2500, 'GBP')).toBe('GBP 2.5K');
    expect(fmtMoneyCompact(undefined)).toBe('—');
  });

  it('formats percentages and computes pct with one decimal', () => {
    expect(fmtPct(12.345, 1)).toBe('12.3%');
    expect(fmtPct(Infinity)).toBe('—');
    expect(fmtPct(undefined)).toBe('—');
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(5, 0)).toBe(0);
  });

  it('humanizes enums, pluralizes, masks and sizes', () => {
    expect(humanize('IN_PROGRESS')).toBe('In progress');
    expect(humanize('approval.sla_breached')).toBe('Approval sla breached');
    expect(humanize(null)).toBe('—');
    expect(plural(1, 'visit')).toBe('1 visit');
    expect(plural(1200, 'visit')).toBe('1,200 visits');
    expect(plural(2, 'person', 'people')).toBe('2 people');
    expect(maskMobile('9876543210')).toBe('98••••3210');
    expect(maskMobile('123')).toBe('123');
    expect(fmtBytesKb(512)).toBe('512 KB');
    expect(fmtBytesKb(2048)).toBe('2.0 MB');
  });
});
