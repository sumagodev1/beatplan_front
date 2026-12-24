/**
 * Review of 9e7203e..2e8a431 (beatplan_back bef66f6: an operation id with other content is refused with 409
 * OPERATION_ID_REUSED / CLIENT_ID_USED, never answered with the first result):
 * - after that refusal the next press is a new send (new id) with the warning — never stuck on the refused id;
 * - after ALREADY_SAVED the next send is new;
 * - A (unclear), B, back to A: A's id again, so A is not saved twice;
 * - a 5xx that is not our envelope (a gateway's page), and a refusal after an EARLIER unclear attempt of the same
 *   request (RESULT_UNKNOWN, then SERVER_BUSY), count as unclear.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ApiError, mayHaveBeenSaved } from '@/api/errors';
import { createHttpClient } from '@/api/http';
import { useOperationId } from './operation';

const E = (status: number, code: string, reason?: string, retryable?: boolean) => new ApiError({ status, code: code as never, message: 'x', details: reason ? { reason } : undefined, retryable });
const lost = () => E(0, 'NETWORK_ERROR');

/** The server since bef66f6: append-only on the id; the same id with other content is refused. */
function server() {
  const m = new Map<string, unknown>();
  return {
    m,
    put(id: string, v: unknown, reason = 'OPERATION_ID_REUSED') {
      if (m.has(id)) {
        if (JSON.stringify(m.get(id)) !== JSON.stringify(v)) throw E(409, 'CONFLICT', reason, false);
        return;
      }
      m.set(id, v);
    },
  };
}

function sender() {
  const { result: r } = renderHook(() => useOperationId());
  const s = server();
  const send = (v: unknown, fail?: ApiError, reason?: string) =>
    act(() => {
      try {
        s.put(r.current.idFor(v), v, reason);
        if (fail) throw fail;
        r.current.succeeded('ok');
      } catch (e) {
        r.current.failed(e, v);
      }
    });
  return { r, s, send };
}

describe('operation ids against a server that refuses other content', () => {
  // IDEMPOTENCY_KEY_REUSED: the reason the server is asked to give a reused Idempotency-Key with another body (record create)
  for (const reason of ['OPERATION_ID_REUSED', 'CLIENT_ID_USED', 'IDEMPOTENCY_KEY_REUSED'])
    it(`after ${reason} the next press is a new send with the warning`, () => {
      const { r, s, send } = sender();
      // A saved, the answer looked like "busy" (the client did not know of the earlier attempt): the id stays.
      send('A', E(503, 'INTERNAL_ERROR', 'SERVER_BUSY', true), reason);
      send('B', undefined, reason); // refused: other content with A's id
      expect(r.current.overlap).toBe(true);
      send('B', undefined, reason);
      expect([...s.m.values()]).toEqual(['A', 'B']);
    });

  it('after ALREADY_SAVED the next send is new (not refused as other content)', () => {
    const { s, send } = sender();
    send('A', E(409, 'CONFLICT', 'ALREADY_SAVED', false));
    send('B');
    expect([...s.m.values()]).toEqual(['A', 'B']);
  });

  it('A unclear, then B, then back to A: A is not saved twice', () => {
    for (const second of ['unclear', 'refused'] as const) {
      const { s, send } = sender();
      send('A', lost());
      send('B', second === 'unclear' ? lost() : E(422, 'VALIDATION_FAILED'));
      send('A');
      expect([...s.m.values()].filter((v) => v === 'A')).toHaveLength(1);
    }
  });
});

describe('unclear answers from the HTTP client', () => {
  const client = (answers: [number, unknown][]) => {
    let n = 0;
    return createHttpClient({
      baseUrl: 'https://a.test',
      sleep: async () => undefined,
      maxRetries: 3,
      fetch: (async () => {
        const [status, body] = answers[Math.min(n++, answers.length - 1)];
        return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json' } });
      }) as never,
    });
  };
  const envelope = (code: string, reason: string, retryable: boolean) => ({ success: false, error: { code, message: 'x', details: { reason }, retryable }, meta: {} });

  it("a 503 that is not our envelope (a gateway's page) may have saved", async () => {
    const e = await client([[503, '<html>Service Unavailable</html>']])
      .post('/x', { a: 1 }, { retries: 0 })
      .catch((x) => x);
    expect(mayHaveBeenSaved(e)).toBe(true);
  });

  it('busy after an earlier unclear attempt of the same request may have saved', async () => {
    const e = await client([
      [503, envelope('INTERNAL_ERROR', 'RESULT_UNKNOWN', true)],
      [503, envelope('INTERNAL_ERROR', 'SERVER_BUSY', true)],
    ])
      .post('/x', { a: 1 }, { retries: 1 })
      .catch((x) => x);
    expect((e as ApiError).details).toEqual({ reason: 'SERVER_BUSY' });
    expect(mayHaveBeenSaved(e)).toBe(true);
  });

  it('busy alone saved nothing', async () => {
    const e = await client([[503, envelope('INTERNAL_ERROR', 'SERVER_BUSY', true)]])
      .post('/x', { a: 1 }, { retries: 0 })
      .catch((x) => x);
    expect(mayHaveBeenSaved(e)).toBe(false);
  });
});
