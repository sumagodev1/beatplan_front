/** The shared operation id (review of 9e7203e): which answers leave a send open, and what a changed payload does. */
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ApiError, mayHaveBeenSaved } from '@/api/errors';
import { useOperationId } from './operation';

const err = (status: number, code: string, details?: unknown, retryable?: boolean) => new ApiError({ status, code: code as never, message: 'x', details, retryable });

describe('mayHaveBeenSaved', () => {
  it('unclear answers count, definite ones do not', () => {
    expect(mayHaveBeenSaved(err(0, 'NETWORK_ERROR'))).toBe(true);
    expect(mayHaveBeenSaved(err(0, 'TIMEOUT'))).toBe(true);
    expect(mayHaveBeenSaved(err(503, 'INTERNAL_ERROR', { reason: 'RESULT_UNKNOWN' }))).toBe(true);
    expect(mayHaveBeenSaved(err(409, 'CONFLICT', undefined, true))).toBe(true);
    expect(mayHaveBeenSaved(err(500, 'INTERNAL_ERROR'))).toBe(true);
    expect(mayHaveBeenSaved(new Error('boom'))).toBe(true);
    expect(mayHaveBeenSaved(err(503, 'INTERNAL_ERROR', { reason: 'SERVER_BUSY' }))).toBe(false);
    expect(mayHaveBeenSaved(err(409, 'CONFLICT', { reason: 'ALREADY_SAVED' }))).toBe(false);
    expect(mayHaveBeenSaved(err(422, 'VALIDATION_FAILED'))).toBe(false);
    expect(mayHaveBeenSaved(err(403, 'FORBIDDEN'))).toBe(false);
  });
});

describe('useOperationId', () => {
  it('keeps the id after a definite refusal even when the payload changes (nothing was saved)', () => {
    const { result } = renderHook(() => useOperationId());
    const a = result.current.idFor({ v: 10 });
    act(() => result.current.failed(err(422, 'VALIDATION_FAILED'), { v: 10 }));
    expect(result.current.idFor({ v: 100 })).toBe(a);
    expect(result.current.overlap).toBe(false);
  });

  it('after an unclear answer: same payload, same id; changed payload, new id and overlap', () => {
    const { result } = renderHook(() => useOperationId());
    const a = result.current.idFor({ v: 10 });
    act(() => result.current.failed(err(0, 'NETWORK_ERROR'), { v: 10 }));
    expect(result.current.idFor({ v: 10 })).toBe(a);
    let b = '';
    act(() => {
      b = result.current.idFor({ v: 100 });
    });
    expect(b).not.toBe(a);
    expect(result.current.overlap).toBe(true);
    act(() => result.current.succeeded('Saved'));
    expect(result.current.overlap).toBe(false);
    expect(result.current.idFor({ v: 100 })).not.toBe(b);
  });
});
