import { afterEach, describe, expect, it } from 'vitest';
import { orgDateTimeLocalToInstant, orgHHmm, orgLocalToInstant, setServerTimeZone } from './time';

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
    expect(orgDateTimeLocalToInstant('2026-12-22T17:00')).toBe('2026-12-22T11:30:00.000Z');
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
