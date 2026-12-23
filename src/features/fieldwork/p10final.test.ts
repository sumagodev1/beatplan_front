/** Phase 10 §11.8 final backend shapes — web words for a check-in without a position (simulator H8). */
import { describe, expect, it } from 'vitest';
import { noFixText } from './Visits';
import { codeWord } from './ui';
import { visitRowSchema } from './schemas';

describe('§11.8 visits without a position', () => {
  it('flag, radius result and reasons read as words; an older build without a reason says so', () => {
    expect(codeWord('flag', 'NO_FIX')).toBe('No position at check-in');
    expect(codeWord('radius', 'NO_FIX')).toBe('No position at check-in');
    expect(noFixText('PERMISSION_DENIED')).toBe('No position at check-in · location permission off');
    expect(noFixText('UNAVAILABLE')).toBe('No position at check-in · location not available');
    expect(noFixText('SKIPPED')).toBe('No position at check-in · checked in without waiting for the location');
    expect(noFixText(null)).toBe('No position at check-in · no reason sent (older app version)');
  });
  it('rows parse with or without noFixReason (optional on the wire)', () => {
    const row = { id: 'v', date: '2026-12-16', sequence: 1, userId: 'u', userName: 'A', customerId: 'c', customerCode: null, customerName: 'X', purposeCode: null, status: 'COMPLETED', statusLabels: { en: 'Done' }, statusCategory: 'DONE', source: 'PLANNED', checkInAt: null, checkOutAt: null, completedAt: null, durationMin: null, outcomeCodes: [], productive: false, radiusResult: 'NO_FIX', checkInDistanceM: null, flags: ['NO_FIX'], participantCount: 1, planItemId: null, carryForwardCount: 0, exceptionId: null, version: 1 };
    expect(visitRowSchema.parse(row).noFixReason).toBeUndefined();
    expect(visitRowSchema.parse({ ...row, noFixReason: 'SKIPPED' }).noFixReason).toBe('SKIPPED');
  });
});
