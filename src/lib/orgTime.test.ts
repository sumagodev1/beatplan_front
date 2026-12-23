import { afterEach, describe, expect, it } from 'vitest';
import { orgInputToInstant, orgHHmm, orgLocalToInstant, setServerTimeZone } from './time';

describe('orgLocalToInstant (Phase 9 review H1)', () => {
  afterEach(() => setServerTimeZone(null));
  it('uses the organization time zone, not the browser one', () => {
    // The test runner's zone is whatever the machine has; Asia/Kolkata is +05:30 all year.
    expect(orgLocalToInstant('2026-12-21', '09:30', 'Asia/Kolkata')).toBe('2026-12-21T04:00:00.000Z');
    expect(orgLocalToInstant('2026-12-21', '18:30', 'America/New_York')).toBe('2026-12-21T23:30:00.000Z');
  });
  it('takes the server time zone by default', () => {
    setServerTimeZone('Asia/Kolkata');
    expect(orgLocalToInstant('2026-12-21', '00:15')).toBe('2026-12-20T18:45:00.000Z');
    expect(orgInputToInstant('2026-12-22T17:00')).toBe('2026-12-22T11:30:00.000Z');
  });
  it('handles daylight saving changes', () => {
    expect(orgLocalToInstant('2026-07-01', '12:00', 'Europe/London')).toBe('2026-07-01T11:00:00.000Z');
    expect(orgLocalToInstant('2026-01-15', '12:00', 'Europe/London')).toBe('2026-01-15T12:00:00.000Z');
  });
});

describe('orgHHmm (Phase 10 UI review H4)', () => {
  it('keeps wall-clock times and converts instants to the organization time zone', () => {
    expect(orgHHmm('09:30')).toBe('09:30');
    expect(orgHHmm('18:30:00')).toBe('18:30');
    expect(orgHHmm('2026-12-22T04:00:00.000Z', 'Asia/Kolkata')).toBe('09:30');
    expect(orgHHmm('2026-12-22T13:00:00.000Z', 'Asia/Kolkata')).toBe('18:30');
    expect(orgHHmm('2026-12-22T18:30:00.000Z', 'Asia/Kolkata')).toBe('00:00');
    expect(orgHHmm('2026-')).toBe('');
    expect(orgHHmm(null)).toBe('');
  });
});

describe('screen dates and times (Phase 10 review: live screens on the organization clock)', () => {
  const tz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = tz;
  });
  it.each(['Asia/Kolkata', 'America/New_York', 'Asia/Dubai'])('browser %s: instants on the organization clock, days as written', async (browser) => {
    process.env.TZ = browser;
    setServerTimeZone('Asia/Kolkata');
    const { fmtDate, fmtDateTime, fmtShortDate, fmtTime, fmtWeekday, fmtMonth } = await import('./time');
    expect(fmtDateTime('2026-12-24T04:30:00.000Z')).toMatch(/^24 Dec, 10:00 am$/i);
    expect(fmtTime('2026-12-24T19:00:00.000Z')).toMatch(/^12:30 am$/i);
    expect(fmtDate('2026-12-24T19:00:00.000Z')).toBe('25 Dec 2026');
    expect(fmtShortDate('2026-12-24T19:00:00.000Z')).toBe('25 Dec');
    expect(fmtDate('2026-12-24')).toBe('24 Dec 2026');
    expect(fmtWeekday('2026-12-27')).toMatch(/^Sun, 27 Dec$/);
    expect(fmtMonth('2026-12')).toBe('Dec 2026');
    expect(fmtDate('nonsense')).toBe('—');
  });
});
