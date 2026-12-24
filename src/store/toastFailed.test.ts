/** Second review of eeab479: a failed action's toast says "Already saved" as a success, never as an error. */
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { toast, useToasts } from './toast';

const err = (status: number, code: string, extra: Record<string, unknown> = {}) => new ApiError({ status, code, message: code, ...extra } as never);

describe('toast.failed', () => {
  beforeEach(() => useToasts.setState({ items: [] }));
  it('ALREADY_SAVED is no error: the app-wide success note says it (no second toast here)', () => {
    toast.failed(err(409, 'CONFLICT', { details: { reason: 'ALREADY_SAVED' }, retryable: false }), 'Could not save', 'Already processed');
    expect(useToasts.getState().items.filter((i) => i.tone === 'error')).toEqual([]);
  });
  it('still being saved and an unknown result are warnings in their own words', () => {
    toast.failed(err(409, 'CONFLICT', { retryable: true }), 'Could not save');
    toast.failed(err(503, 'INTERNAL_ERROR', { details: { reason: 'RESULT_UNKNOWN' } }), 'Could not save');
    const items = useToasts.getState().items;
    expect(items.map((i) => i.tone)).toEqual(['warning', 'warning']);
    expect(items[0].description).toMatch(/Still being saved/);
    expect(items[1].title).toMatch(/not known|check/i);
  });
  it('any other failure stays an error with the caller words', () => {
    toast.failed(err(400, 'VALIDATION_FAILED'), 'Could not save', 'Name is required');
    expect(useToasts.getState().items).toMatchObject([{ tone: 'error', title: 'Could not save', description: 'Name is required' }]);
  });
});
