/**
 * Review of e427812 (same round): a figure the server should never send must not break the page — the tile shows
 * "—" and the figure is logged; "-0.00" is written without a minus.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeView, formatFull, formatTile } from './kpiFormat';

const UNITS = ['PERCENT', 'COUNT', 'CURRENCY', 'DURATION', 'DISTANCE'] as const;
afterEach(() => vi.restoreAllMocks());

describe('unexpected figures', () => {
  it.each(['', 'abc', '1e3', '12,5', 'NaN', '--1', '1.2.3'])('%j: "—" on the tile and in full, logged, never thrown', (v) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const u of UNITS) {
      expect(formatTile(v, u, 'INR')).toBe('—');
      expect(formatFull(v, u, 'INR')).toBe('—');
    }
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0][0])).toContain('unexpected figure');
  });
  it('spaces around a figure are not a reason to fail; a huge figure stays exact', () => {
    expect(formatTile(' 5.00 ', 'COUNT')).toBe('5');
    expect(formatFull('12345678901234567890.55', 'COUNT')).toBe('1,23,45,67,89,01,23,45,67,890.55');
  });
  it('"-0.00" has no minus anywhere', () => {
    for (const u of UNITS) {
      expect(formatTile('-0.00', u, 'INR')).not.toContain('-');
      expect(formatFull('-0.00', u, 'INR')).not.toContain('-');
    }
  });
  it('an odd change is left out instead of breaking the tile', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(changeView({ unit: 'COUNT', direction: 'UP', previous: 'x', changePct: 'oops', changePoints: null }).text).toBeNull();
  });
});
