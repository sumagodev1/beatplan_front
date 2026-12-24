/**
 * Review of ffa2797..e427812, MUST 3: useAttemptKey keeps a key only while the action's outcome is open. After a
 * success the same payload ("Publish all" again later, a second equal payment, the same comment) is a new action.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createHttpClient } from '@/api';
import { fail, ok } from '@/api/envelope';
import { clearOpenKeys } from '@/api/keyMemory';
import { useAttemptKey } from './ui';

type KeyFn = (action: string, recordId: string | null, payload: unknown) => string;
function Probe({ got }: { got: { k?: KeyFn } }) {
  const k = useAttemptKey();
  useEffect(() => {
    got.k = k;
  });
  return null;
}
function mount() {
  const got: { k?: KeyFn } = {};
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe got={got} />));
  return { key: (p: unknown) => got.k!('daily.publishAll', null, p), raw: (a: string, id: string | null, p: unknown) => got.k!(a, id, p), unmount: () => act(() => root.unmount()) };
}
const answers: (() => Response)[] = [];
const J = (status: number, b: unknown) => () => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const client = createHttpClient({ baseUrl: 'https://a.test', maxRetries: 0, fetch: (async () => answers.shift()!()) as unknown as typeof fetch });
const send = (key: string) => client.post('/admin/planning/daily/publish', { date: '2026-12-24' }, { idempotencyKey: key }).catch(() => null);
const payload = { all: true, date: '2026-12-24' };

beforeEach(() => {
  clearOpenKeys();
  answers.length = 0;
});

describe('useAttemptKey', () => {
  it('the action and the record are part of the key (second review of eeab479)', () => {
    const h = mount();
    const note = { note: 'ok' };
    expect(h.raw('changeRequest.decide', 'cr1', note)).toBe(h.raw('changeRequest.decide', 'cr1', note));
    expect(h.raw('changeRequest.decide', 'cr1', note)).not.toBe(h.raw('changeRequest.cancel', 'cr1', note));
    expect(h.raw('changeRequest.decide', 'cr1', note)).not.toBe(h.raw('changeRequest.decide', 'cr2', note));
    h.unmount();
  });

  it('after a success the same payload gets a new key', async () => {
    const h = mount();
    const first = h.key(payload);
    answers.push(J(200, ok({ published: 3 })));
    await send(first);
    expect(h.key(payload)).not.toBe(first);
    h.unmount();
  });

  it('while the outcome is open the key stays — also in a reopened dialog', async () => {
    const h = mount();
    const first = h.key(payload);
    answers.push(() => {
      throw new TypeError('Failed to fetch');
    });
    await send(first);
    expect(h.key(payload)).toBe(first);
    h.unmount();
    const again = mount();
    expect(again.key(payload)).toBe(first);
    again.unmount();
  });

  it('a definite refusal ends the key too; a changed payload has its own', async () => {
    const h = mount();
    const first = h.key(payload);
    expect(h.key({ ...payload, all: false })).not.toBe(first);
    answers.push(J(400, fail('VALIDATION_FAILED', 'x')));
    await send(first);
    expect(h.key(payload)).not.toBe(first);
    h.unmount();
  });
});
