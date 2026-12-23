import { Component, Suspense, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChunkErrorBoundary } from '@/components/layout/ChunkErrorBoundary';
import { ChunkLoadError, chunkTimeoutMs, isChunkFetchFailure, lazyRetry } from './lazyRetry';

const fetchFailure = () => new TypeError('Failed to fetch dynamically imported module: http://x/assets/Screen-abc.js');
const Screen = () => <h1>Loaded screen</h1>;

class Outer extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? <p>outer caught: {String((this.state.error as Error).message)}</p> : this.props.children;
  }
}

function mount(C: React.ComponentType) {
  return render(
    <Outer>
      <ChunkErrorBoundary>
        <Suspense fallback={<p>loading</p>}>
          <C />
        </Suspense>
      </ChunkErrorBoundary>
    </Outer>,
  );
}

describe('lazyRetry + ChunkErrorBoundary', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a failed download shows the message; Try again calls import() again and shows the screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi.fn().mockRejectedValueOnce(fetchFailure()).mockResolvedValue({ default: Screen });
    mount(lazyRetry(load));
    expect(await screen.findByRole('heading', { name: 'This page could not be loaded' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reload page' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Loaded screen' })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('failing again after Try again offers a reload (a new version may have removed the file)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi.fn().mockRejectedValue(fetchFailure());
    mount(lazyRetry(load));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Reload page' })).toBeTruthy();
    expect(screen.getByText(/If Beatplan was just updated, reload the page/)).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('an error that is not a download failure is not turned into "could not load"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi.fn().mockRejectedValue(new ReferenceError('boom in the module'));
    mount(lazyRetry(load));
    expect(await screen.findByText('outer caught: boom in the module')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('a download that never finishes ends in the timeout message, not an endless loader', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mount(lazyRetry(() => new Promise(() => {}), 1000));
    expect(screen.getByText('loading')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByText('The page is taking too long to load. Check your connection and try again.')).toBeTruthy();
  });

  it('knows the download-failure messages of Chromium, Safari, Firefox and Vite', () => {
    for (const m of ['Failed to fetch dynamically imported module: http://x/a.js', 'Importing a module script failed.', 'error loading dynamically imported module: http://x/a.js', 'Unable to preload CSS for /assets/a.css']) expect(isChunkFetchFailure(new TypeError(m))).toBe(true);
    expect(isChunkFetchFailure(new ChunkLoadError('timeout'))).toBe(true);
    expect(isChunkFetchFailure(new Error('x is not a function'))).toBe(false);
  });

  it('keeps the file the browser names, for the message (data-chunk-url)', () => {
    expect(new ChunkLoadError('network', fetchFailure()).url).toBe('http://x/assets/Screen-abc.js');
    expect(new ChunkLoadError('network', new TypeError('Unable to preload CSS for /assets/a.css')).url).toBe('/assets/a.css');
    expect(new ChunkLoadError('network', new TypeError('Importing a module script failed.')).url).toBeUndefined();
    expect(new ChunkLoadError('timeout').url).toBeUndefined();
  });

  it('time limit: VITE_CHUNK_TIMEOUT_MS, else 30 s', () => {
    expect(chunkTimeoutMs({})).toBe(30_000);
    expect(chunkTimeoutMs({ VITE_CHUNK_TIMEOUT_MS: '5000' })).toBe(5000);
    expect(chunkTimeoutMs({ VITE_CHUNK_TIMEOUT_MS: 'abc' })).toBe(30_000);
  });
});
