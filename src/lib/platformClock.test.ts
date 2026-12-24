/**
 * Phase 11 (GAPS "Other points from the date-time fix review" (a)): Super Admin screens show instants on the platform's
 * clock, also when an organization session (another zone) is open in the same tab; organization screens keep the
 * organization's clock.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { fmtDateTime, fmtTime, getDisplayTimeZone, PLATFORM_TIME_ZONE, setServerTimeZone } from './time';

const AT = '2026-12-24T04:30:00.000Z'; // 10:00 in Kolkata, 23:30 the day before in New York

afterEach(() => {
  setServerTimeZone(null);
  window.history.replaceState(null, '', '/');
});

describe('the display clock follows the portal', () => {
  it('on /sa screens: the platform clock, whatever organization session is open', () => {
    setServerTimeZone('America/New_York');
    for (const path of ['/sa', '/sa/banners', '/sa/tenants/x?tab=payments']) {
      window.history.replaceState(null, '', path);
      expect(getDisplayTimeZone()).toBe(PLATFORM_TIME_ZONE);
      expect(fmtTime(AT)).toMatch(/10:00/);
      expect(fmtDateTime(AT)).toBe('24 Dec, 10:00 am');
    }
  });
  it('on organization screens: the organization clock', () => {
    setServerTimeZone('America/New_York');
    for (const path of ['/org/audit', '/mgr', '/me', '/sales']) {
      window.history.replaceState(null, '', path);
      expect(getDisplayTimeZone()).toBe('America/New_York');
      expect(fmtDateTime(AT)).toBe('23 Dec, 11:30 pm');
    }
  });
});
