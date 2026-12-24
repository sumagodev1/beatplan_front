import { createElement, lazy, type ComponentType, type LazyExoticComponent } from 'react';

/**
 * Lazily loaded code that can be loaded again after a failure.
 *
 * `React.lazy` keeps a rejected import for good: once a screen chunk failed to download (the network dropped or
 * changed, or a new deployment removed the old file) every later render throws the same error, so a "Try again"
 * button could never work. A component made by `lazyRetry` remembers that its load failed; `retryFailedChunks()`
 * (the "Try again" button of `ChunkErrorBoundary`) swaps in a fresh `lazy()` so the next render calls `import()`
 * again. Nothing reloads the page by itself: unsaved input elsewhere on the page stays, and there is no reload loop.
 */

/** A screen chunk could not be downloaded (network or missing file), or it did not arrive in time. */
export class ChunkLoadError extends Error {
  readonly reason: 'network' | 'timeout';
  /** The file the browser names in its message (the imported chunk), when it names one. */
  readonly url?: string;
  constructor(reason: 'network' | 'timeout', cause?: unknown) {
    const detail = cause instanceof Error ? cause.message : cause === undefined ? '' : String(cause);
    super(reason === 'timeout' ? 'Loading a screen chunk timed out' : `Loading a screen chunk failed: ${detail}`, { cause });
    this.name = 'ChunkLoadError';
    this.reason = reason;
    this.url = /(?:https?:\/\/|\/)\S+/.exec(detail)?.[0];
  }
}

/**
 * The messages browsers and Vite use when a dynamic import or its preloaded files cannot be fetched
 * (Chromium, Safari, Firefox, Vite's CSS preload). Anything else (a module that throws while it runs) is a bug
 * in the screen and is not turned into a "could not load" message.
 */
const FETCH_FAILURE = [/Failed to fetch dynamically imported module/i, /Importing a module script failed/i, /error loading dynamically imported module/i, /Unable to preload CSS/i];

export function isChunkFetchFailure(err: unknown): boolean {
  if (err instanceof ChunkLoadError) return true;
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return FETCH_FAILURE.some((re) => re.test(message));
}

export function isChunkLoadError(err: unknown): err is ChunkLoadError {
  return err instanceof ChunkLoadError;
}

/** How long a chunk may take before the screen says it could not be loaded (VITE_CHUNK_TIMEOUT_MS, default 30 s). */
export function chunkTimeoutMs(env: Record<string, unknown> = import.meta.env as unknown as Record<string, unknown>): number {
  const n = Number(env.VITE_CHUNK_TIMEOUT_MS);
  return Number.isInteger(n) && n > 0 ? n : 30_000;
}

const failed = new Set<() => void>();

/** Loads every chunk whose last load failed again on its next render. Returns how many were reset. */
export function retryFailedChunks(): number {
  const resets = [...failed];
  resets.forEach((reset) => reset());
  return resets.length;
}

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

function withTimeout<P>(load: Loader<P>, ms: number): Promise<{ default: ComponentType<P> }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ChunkLoadError('timeout')), ms);
    load().then(
      (mod) => {
        clearTimeout(timer);
        resolve(mod);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(isChunkFetchFailure(err) ? new ChunkLoadError('network', err) : err);
      },
    );
  });
}

/** A lazily loaded screen; `load()` gives its module (the release check looks at the component it really loads). */
export type LazyScreen<P extends object = object> = ComponentType<P> & { load: Loader<P> };

export function lazyRetry<P extends object = object>(load: Loader<P>, timeoutMs = chunkTimeoutMs()): LazyScreen<P> {
  let current: LazyExoticComponent<ComponentType<P>>;
  const reset = () => {
    failed.delete(reset);
    current = make();
  };
  const make = () =>
    lazy(() =>
      withTimeout(load, timeoutMs).catch((err: unknown) => {
        if (isChunkLoadError(err)) failed.add(reset);
        throw err;
      }),
    );
  current = make();
  function Retryable(props: P) {
    return createElement(current, props);
  }
  return Object.assign(Retryable, { load });
}
