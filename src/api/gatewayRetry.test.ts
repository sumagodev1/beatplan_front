/**
 * Review of 7a045ee: a gateway's 502 / 503 / 504 page (not our envelope) may follow a saved write. The client repeats
 * a write by itself only when the repeat cannot save twice: the caller gave the Idempotency-Key of a route that
 * honours it, or the body carries an operation id / client id, or our server marked the answer retryable after
 * saving nothing (SERVER_BUSY, maintenance, rate limit, RESULT_UNKNOWN retryable).
 */
import { describe, expect, it } from 'vitest';
import { createHttpClient } from './http';

function client(answer: () => Response) {
  let n = 0;
  const c = createHttpClient({
    baseUrl: 'https://a.test',
    sleep: async () => undefined,
    maxRetries: 2,
    fetch: (async () => {
      n++;
      return answer();
    }) as never,
  });
  return { c, calls: () => n };
}
const page = (status: number) => () => new Response('<html>Bad gateway</html>', { status, headers: { 'Content-Type': 'text/html' } });
const ours = (code: string, reason?: string) => () =>
  new Response(JSON.stringify({ success: false, error: { code, message: 'x', details: reason ? { reason } : undefined, retryable: true }, meta: {} }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  });

describe('repeating a write by itself', () => {
  for (const status of [502, 503, 504])
    it(`a gateway's ${status} page: not repeated without a key the route honours or an operation id`, async () => {
      const { c, calls } = client(page(status));
      await c.post('/things', { a: 1 }).catch(() => undefined);
      expect(calls()).toBe(1);
    });

  it("a gateway's 503 page with the caller's Idempotency-Key: repeated (the server answers from the first attempt)", async () => {
    const { c, calls } = client(page(503));
    await c.post('/things', { a: 1 }, { idempotencyKey: '6f9619ff-8b86-4011-b42d-00cf4fc964ff' }).catch(() => undefined);
    expect(calls()).toBe(3);
  });

  it("a gateway's 503 page with an operation id in the body: repeated", async () => {
    const { c, calls } = client(page(503));
    await c.post('/forms/x/submissions', { operationId: '6f9619ff-8b86-4011-b42d-00cf4fc964ff', values: {} }).catch(() => undefined);
    expect(calls()).toBe(3);
  });

  it('our maintenance and busy answers saved nothing: repeated', async () => {
    for (const answer of [ours('MAINTENANCE_BLOCKED'), ours('INTERNAL_ERROR', 'SERVER_BUSY')]) {
      const { c, calls } = client(answer);
      await c.post('/things', { a: 1 }).catch(() => undefined);
      expect(calls()).toBe(3);
    }
  });

  it('reads are repeated after a gateway page as before', async () => {
    const { c, calls } = client(page(503));
    await c.get('/things').catch(() => undefined);
    expect(calls()).toBe(3);
  });
});
