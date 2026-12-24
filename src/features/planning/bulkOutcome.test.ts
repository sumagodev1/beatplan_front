/** Second review of eeab479: a bulk call answered ALREADY_SAVED may have saved only part of it; it is no failure. */
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { bulkAlreadyProcessed, linesOfFailedGroup } from './bulkOutcome';

const err = (status: number, code: string, extra: Record<string, unknown> = {}) => new ApiError({ status, code, message: code, ...extra } as never);
const already = err(409, 'CONFLICT', { details: { reason: 'ALREADY_SAVED' }, retryable: false });

describe('bulk outcome', () => {
  it('Replanning: ALREADY_SAVED counts as done, "still being saved" and an unknown result wait, other errors fail', () => {
    expect(linesOfFailedGroup(['a', 'b'], already).map((l) => [l.id, l.state, l.ok])).toEqual([
      ['a', 'done', true],
      ['b', 'done', true],
    ]);
    expect(linesOfFailedGroup(['a'], err(409, 'CONFLICT', { retryable: true }))[0]).toMatchObject({ state: 'waiting', ok: false, message: expect.stringMatching(/Still being saved/) });
    expect(linesOfFailedGroup(['a'], err(503, 'INTERNAL_ERROR', { details: { reason: 'RESULT_UNKNOWN' } }))[0]).toMatchObject({ state: 'waiting', ok: false });
    expect(linesOfFailedGroup(['a'], err(409, 'VERSION_CONFLICT'))[0]).toMatchObject({ state: 'failed', ok: false });
  });
  it('Exceptions bulk: ALREADY_SAVED says "Already processed, check the list" instead of "Already saved"', () => {
    expect(bulkAlreadyProcessed(already)).toMatch(/Already processed.*check the list/i);
    expect(bulkAlreadyProcessed(err(409, 'CONFLICT', { retryable: true }))).toBeNull();
  });
});
