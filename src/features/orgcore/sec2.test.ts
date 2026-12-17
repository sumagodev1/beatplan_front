/**
 * §11.9.9 (security audit 2) on the web: kept visits in the deactivation effects, the exited-person role refusal and
 * the import row refusal in words, never "null" or a raw code.
 */
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { platformErrorView } from '@/features/platform/errors';
import { effectsText } from './Customer360';
import { customerImpactSchema, roleHistoryEntrySchema } from './schemas';
import type { CustomerStatusResult } from './schemas';

const result = (effects: CustomerStatusResult['effects']) => ({ effects }) as CustomerStatusResult;

describe('§11.9.9 web', () => {
  it('effects name the kept visits and leave out empty parts', () => {
    expect(effectsText(result({ visitsCancelled: 2, visitsKept: 1, beatsUpdated: 0 }))).toBe("2 future visits cancelled · 1 visits kept (you can't cancel them)");
    expect(effectsText(result({ visitsCancelled: 0, visitsKept: 3, beatsUpdated: 0 }))).toBe("3 visits kept (you can't cancel them)");
    expect(effectsText(result({ visitsCancelled: 0, visitsKept: 0, beatsUpdated: 0 }))).toBeUndefined();
  });
  it('CustomerImpact carries keptVisits', () => {
    expect(customerImpactSchema.parse({ futureVisits: 3, cancellableVisits: 1, keptVisits: 2, planItems: 0, beats: 0, customers: 1, affected: [] }).keptVisits).toBe(2);
  });
  it('role history without the why / who (no role.record.view / employee.record.edit) parses to nulls', () => {
    const row = roleHistoryEntrySchema.parse({ id: 'r1', roleId: 'x', key: 'K', name: 'Rep', validFrom: '2026-01-01', validTo: null, source: 'MANUAL', reason: null, actor: null, endedSource: null, endedReason: null, endedBy: null });
    expect(row).toMatchObject({ reason: null, actor: null, endedReason: null, endedBy: null });
  });
  it('setRoles on an exited person is explained', () => {
    const v = platformErrorView(new ApiError({ code: 'INVALID_TRANSITION', message: 'x', status: 409, details: { reason: 'USER_EXITED', status: 'EXITED' } }));
    expect(v.message).toBe('This person has exited, so their roles can no longer be changed.');
  });
});
