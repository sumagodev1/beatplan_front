/**
 * The organization's day at a fixed 00:30 IST clock (24 Dec; the UTC date is still the 23rd). Every "today" the
 * screens use comes from the organization's time zone — never the UTC date (yesterday until 05:30 IST) nor the
 * browser's own zone. A second zone (Los Angeles, still the 23rd) tells the organization's day from the browser's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setOrgTimeZone, setServerTimeZone } from '@/lib/time';
import { formatOrgDateTime } from '@/lib/orgFormat';
import { evaluate } from '@/lib/jsonlogic';
import { fmtDateTimeIn } from '@/i18n';
import { todayIso as orgcoreToday } from '@/features/orgcore/ui';
import { todayIso as hierarchyToday } from '@/features/hierarchy/engine';
import { platformToday, tenantToday } from '@/features/platform/schemas';
import { engineContextOf } from '@/features/forms/FormRenderer';

const NIGHT = new Date('2026-12-23T19:00:00Z'); // 24 Dec 2026, 00:30 IST

describe('the organization day at 00:30 IST', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NIGHT);
    setServerTimeZone(null);
  });
  afterEach(() => {
    vi.useRealTimers();
    setOrgTimeZone(null);
    setServerTimeZone(null);
  });

  it('effective dates and as-of limits (employees, beats, hierarchy) use the organization day', () => {
    setOrgTimeZone('Asia/Kolkata');
    expect([orgcoreToday(), hierarchyToday()]).toEqual(['2026-12-24', '2026-12-24']);
    setServerTimeZone('America/Los_Angeles'); // the signed-in organization's zone wins over the workspace's
    expect([orgcoreToday(), hierarchyToday()]).toEqual(['2026-12-23', '2026-12-23']);
  });
  it('form rules and sample rules evaluate `today` as the organization day', () => {
    setOrgTimeZone('Asia/Kolkata');
    expect(engineContextOf(null).today).toBe('2026-12-24');
    expect(evaluate({ today: [] }, {})).toBe('2026-12-24');
  });
  it('platform screens: the platform day (JOBS_TIMEZONE) and a tenant day (its payments)', () => {
    expect(platformToday()).toBe('2026-12-24');
    expect(tenantToday('Asia/Kolkata')).toBe('2026-12-24');
    expect(tenantToday('America/Los_Angeles')).toBe('2026-12-23');
  });
  it('times on screen are in the organization zone (published versions, records, inbox, sessions)', () => {
    setOrgTimeZone('Asia/Kolkata');
    expect(formatOrgDateTime(NIGHT.toISOString())).toMatch(/24 Dec 2026/);
    expect(fmtDateTimeIn(NIGHT.toISOString())).toMatch(/24/);
    setServerTimeZone('America/Los_Angeles');
    expect(formatOrgDateTime(NIGHT.toISOString())).toMatch(/23 Dec 2026/);
    expect(fmtDateTimeIn(NIGHT.toISOString())).toMatch(/23/);
  });
});
