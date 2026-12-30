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

  it('an error belongs to its question: not shown under another one; Retry asks the present question', async () => {
    let fail = true;
    const asked: string[] = [];
    function ErrProbe() {
      const [q, setQ] = useState('a');
      const res = useAnswer(() => (asked.push(q), fail ? Promise.reject(new Error(`no ${q}`)) : Promise.resolve(`answer ${q}`)), q);
      return (
        <>
          <button onClick={() => setQ('b')}>change</button>
          <button onClick={res.reload}>retry</button>
          <span data-testid="error">{res.error instanceof Error ? res.error.message : 'none'}</span>
          <span data-testid="current">{res.current ?? 'none'}</span>
        </>
      );
    }
    render(<ErrProbe />);
    await screen.findByText('no a');
    fail = true;
    await act(async () => screen.getByText('change').click());
    // the error of "a" is not shown under "b"; "b" fails on its own
    expect(await screen.findByText('no b')).toBeTruthy();
    fail = false;
    await act(async () => screen.getByText('retry').click());
    expect(await screen.findByText('answer b')).toBeTruthy();
    expect(screen.getByTestId('error').textContent).toBe('none');
    expect(asked.at(-1)).toBe('b');
  });
  it('an old error is gone at once when the question changes', async () => {
    function ErrProbe() {
      const [q, setQ] = useState('a');
      const res = useAnswer(q === 'a' ? () => Promise.reject(new Error('no a')) : null, q);
      return (
        <>
          <button onClick={() => setQ('b')}>change</button>
          <span data-testid="error">{res.error instanceof Error ? res.error.message : 'none'}</span>
        </>
      );
    }
    render(<ErrProbe />);
    await screen.findByText('no a');
    await act(async () => screen.getByText('change').click());
    expect(screen.getByTestId('error').textContent).toBe('none');
  });

  it('Retry: the old error goes while the same question is asked again', async () => {
    const asks: ReturnType<typeof deferred<string>>[] = [];
    function RetryProbe() {
      const res = useAnswer(() => {
        const d = deferred<string>();
        asks.push(d);
        return asks.length === 1 ? Promise.reject(new Error('no a')) : d.promise;
      }, 'a');
      return (
        <>
          <button onClick={res.reload}>retry</button>
          <span data-testid="error">{res.error instanceof Error ? res.error.message : 'none'}</span>
          <span data-testid="loading">{String(res.loading)}</span>
        </>
      );
    }
    render(<RetryProbe />);
    await screen.findByText('no a');
    await act(async () => screen.getByText('retry').click());
    expect(screen.getByTestId('error').textContent).toBe('none');
    expect(screen.getByTestId('loading').textContent).toBe('true');
    await act(async () => asks[1].resolve('answer a'));
    expect(screen.getByTestId('error').textContent).toBe('none');
  });
});
