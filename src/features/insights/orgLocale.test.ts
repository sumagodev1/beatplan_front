/** Figures of the insights screens are grouped as the organization writes numbers (as on the planning pages), not always as in India. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tenantAuth } from '@/auth';
import { formatBase, formatFull, formatTile } from './kpiFormat';

const organization = (locale: string | null, language = 'en') =>
  vi.spyOn(tenantAuth, 'getState').mockReturnValue({ status: 'authenticated', signedOutReason: null, user: { tenant: { formats: { locale, language } } } } as unknown as ReturnType<typeof tenantAuth.getState>);
afterEach(() => void vi.restoreAllMocks());

describe('number locale of the organization', () => {
  it('its own locale', () => {
    organization('en-US');
    expect([formatTile('1234567.00', 'COUNT'), formatFull('1234567.05', 'CURRENCY', 'USD'), formatBase('100000.00', '200000.00')]).toEqual(['1,234,567', '$1,234,567.05', '100,000 of 200,000']);
    organization('de-DE');
    expect(formatTile('1234.56', 'DISTANCE')).toBe('1.234,6 km');
  });
  it('a language without a region is India’s, always with the digits 0–9', () => {
    organization('en');
    expect(formatTile('1234567.00', 'COUNT')).toBe('12,34,567');
    organization(null, 'mr');
    expect(formatTile('1234567.05', 'CURRENCY', 'INR')).toBe('₹12,34,567.05');
  });
  it('none, or one that does not exist: as before', () => {
    expect(formatTile('1234567.00', 'COUNT')).toBe('12,34,567');
    organization('not a locale');
    expect(formatTile('1234567.00', 'COUNT')).toBe('12,34,567');
  });
});
