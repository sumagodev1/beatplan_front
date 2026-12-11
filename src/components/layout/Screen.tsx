import { Suspense, useEffect, type ComponentType } from 'react';
import { Spinner } from '@/components/ui';

export function ScreenLoader() {
  return (
    <div className="flex h-48 items-center justify-center">
      <Spinner />
    </div>
  );
}

/** Wraps a lazily loaded screen: sets the document title and shows a loader while the chunk loads. */
export function Screen({ Component, title, suffix }: { Component: ComponentType; title: string; suffix: string }) {
  useEffect(() => {
    document.title = `${title} · ${suffix}`;
  }, [title, suffix]);
  return (
    <Suspense fallback={<ScreenLoader />}>
      <Component />
    </Suspense>
  );
}
