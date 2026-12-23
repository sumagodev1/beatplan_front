import { Suspense, useEffect, type ComponentType } from 'react';
import { Spinner } from '@/components/ui';
import { useTerm } from '@/hooks';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { ChunkErrorBoundary } from './ChunkErrorBoundary';

export function ScreenLoader() {
  return (
    <div className="flex h-48 items-center justify-center">
      <Spinner />
    </div>
  );
}

/** Page-shaped placeholder shown while a lazily loaded screen chunk downloads. */
export function ScreenSkeleton() {
  return (
    <div className="animate-pulse" role="status" aria-busy="true" aria-label="Loading screen" data-screen-skeleton="">
      <div className="mb-5 space-y-2">
        <div className="h-6 w-56 rounded bg-slate-200" />
        <div className="h-4 w-96 max-w-full rounded bg-slate-100" />
      </div>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-20 rounded-xl border border-line bg-surface" />
        ))}
      </div>
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-4 rounded bg-slate-100" />
        ))}
      </div>
    </div>
  );
}

/**
 * Wraps a lazily loaded screen: sets the document title, shows a loader while the chunk loads and, when the chunk
 * cannot be downloaded, a message with "Try again" (ChunkErrorBoundary) instead of a blank page.
 */
export function Screen({ Component, title, suffix }: { Component: ComponentType; title: string; suffix: string }) {
  // `{{term.customers}}` placeholders in route titles follow the organization's terminology (UI review H1).
  // Code review L11: titles are message keys (`route.<portal>.<path>`); a terminology-only title stays as written.
  const shown = useTerm().t(hasMessage(title) ? t(title as MessageKey) : title);
  useEffect(() => {
    document.title = `${shown} · ${suffix}`;
  }, [shown, suffix]);
  return (
    <ChunkErrorBoundary resetKey={Component}>
      <Suspense fallback={<ScreenSkeleton />}>
        <Component />
      </Suspense>
    </ChunkErrorBoundary>
  );
}
