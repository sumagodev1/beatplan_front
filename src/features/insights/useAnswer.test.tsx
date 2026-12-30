/** The shared rule of the insights pages: an answer belongs to its question; a new question outdates it at once. */
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Outdated, useAnswer } from './useAnswer';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function Probe({ ask }: { ask: (q: string) => Promise<string> }) {
  const [q, setQ] = useState('a');
  const res = useAnswer(() => ask(q), q);
  return (
    <>
      <button onClick={() => setQ('b')}>change</button>
      <button onClick={res.reload}>refresh</button>
      <Outdated stale={res.stale} testId="box">
        <button data-testid="drill">{res.data ?? 'none'}</button>
      </Outdated>
      <span data-testid="current">{res.current ?? 'none'}</span>
    </>
  );
}

describe('useAnswer and Outdated', () => {
  it('a new question outdates the old answer at once: dimmed, inert, announced; a refresh of the same question does not', async () => {
    const asks: Record<string, ReturnType<typeof deferred<string>>[]> = { a: [], b: [] };
    const ask = (q: string) => {
      const d = deferred<string>();
      asks[q].push(d);
      return d.promise;
    };
    render(<Probe ask={ask} />);
    await act(async () => asks.a[0].resolve('answer A'));
    expect(screen.getByTestId('drill').textContent).toBe('answer A');
    expect(screen.queryByTestId('answer-outdated')).toBeNull();

    // the same question again: kept as it is
    await act(async () => screen.getByText('refresh').click());
    expect(screen.queryByTestId('answer-outdated')).toBeNull();
    expect(screen.getByTestId('current').textContent).toBe('answer A');
    await act(async () => asks.a[1].resolve('answer A'));

    // another question: outdated at once
    await act(async () => screen.getByText('change').click());
    const box = screen.getByTestId('box');
    expect(box.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toMatch(/^Loading the figures for your new choice/);
    expect(screen.getByTestId('drill').closest('[inert]')).not.toBeNull();
    expect(screen.getByTestId('current').textContent).toBe('none');
    await act(async () => asks.b[0].resolve('answer B'));
    expect(screen.getByTestId('drill').textContent).toBe('answer B');
    expect(screen.getByTestId('drill').closest('[inert]')).toBeNull();
    expect(box.getAttribute('aria-busy')).toBeNull();
  });
});
