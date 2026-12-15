import { describe, expect, it, vi } from 'vitest';
import { AUTHZ_POLL_MS, createAuthzWatch } from './authzWatch';

const envelope = (status: number, code: string) => new Response(JSON.stringify({ success: false, error: { code, message: code } }), { status, headers: { 'content-type': 'application/json' } });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('authorization freshness (audit P4-S10)', () => {
  it('a 403 FORBIDDEN or CHANNEL_NOT_ALLOWED re-reads /auth/me; other errors and /auth/me itself do not', async () => {
    let t = 100_000;
    const reload = vi.fn(() => Promise.resolve());
    const w = createAuthzWatch(reload, () => t);
    const f = w.wrapFetch(async (input) => (String(input).includes('denied') ? envelope(403, 'FORBIDDEN') : String(input).includes('me') ? envelope(403, 'FORBIDDEN') : envelope(409, 'CONFLICT')));
    await f('/api/v1/admin/roles/denied');
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    t += 10_000;
    await f('/api/v1/auth/me');
    await f('/api/v1/admin/roles/x');
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('focus and the visible-page interval refresh; a burst is throttled', async () => {
    vi.useFakeTimers();
    let t = 100_000;
    const reload = vi.fn(() => Promise.resolve());
    const w = createAuthzWatch(reload, () => t);
    const stop = w.start(window, document);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
    t += AUTHZ_POLL_MS;
    await vi.advanceTimersByTimeAsync(AUTHZ_POLL_MS);
    expect(reload).toHaveBeenCalledTimes(2);
    stop();
    t += AUTHZ_POLL_MS;
    await vi.advanceTimersByTimeAsync(AUTHZ_POLL_MS);
    expect(reload).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
