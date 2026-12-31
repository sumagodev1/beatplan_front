/** `useAsyncFor`: an answer counts only for the question it was asked with (nothing a button acts on is left over). */
import { expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useAsync, useAsyncFor } from './hooks';

const later = () => {
  const open: Record<string, { ok: (v: string) => void; no: (e: Error) => void }> = {};
  return { open, ask: (q: string) => new Promise<string>((ok, no) => (open[q] = { ok, no })) };
};

it('the answer of before is gone at once, also when the next one fails; useAsync keeps it', async () => {
  const { open, ask } = later();
  const h = renderHook(({ q }) => ({ strict: useAsyncFor(q, () => ask(q)), kept: useAsync(() => ask(`k${q}`), [q]) }), { initialProps: { q: 'A' } });
  await act(async () => (open.A!.ok('a'), open.kA!.ok('a')));
  expect([h.result.current.strict.data, h.result.current.kept.data]).toEqual(['a', 'a']);
  h.rerender({ q: 'B' });
  expect([h.result.current.strict.data, h.result.current.kept.data]).toEqual([undefined, 'a']);
  await act(async () => open.B!.no(new Error('no')));
  await waitFor(() => expect(h.result.current.strict.error).toBeTruthy());
  expect(h.result.current.strict.data).toBeUndefined();
});

it('loading the same question again keeps the answer meanwhile', async () => {
  const { open, ask } = later();
  const h = renderHook(() => useAsyncFor('A', () => ask('A')));
  await act(async () => open.A!.ok('a'));
  act(() => h.result.current.reload());
  expect(h.result.current.data).toBe('a');
});

it('a choice with nothing to ask has no error of before, and an answer still on its way changes nothing', async () => {
  const { open, ask } = later();
  const h = renderHook(({ q }: { q: string | null }) => useAsync(q ? () => ask(q) : null, [q]), { initialProps: { q: 'A' as string | null } });
  await act(async () => open.A!.no(new Error('no')));
  expect(h.result.current.error).toBeTruthy();
  h.rerender({ q: null });
  await waitFor(() => expect(h.result.current.error).toBeNull());
  h.rerender({ q: 'B' });
  h.rerender({ q: null });
  await act(async () => open.B!.ok('b'));
  expect(h.result.current).toMatchObject({ data: undefined, error: null, loading: false });
});
