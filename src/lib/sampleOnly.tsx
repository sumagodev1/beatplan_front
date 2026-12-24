/**
 * A part of a screen that exists only for the browser's sample data (mock mode). It is loaded with a dynamic import
 * when first rendered in mock mode; in live mode it renders nothing and its module — with the sample store it reads —
 * is never loaded. `npm run check:release` follows static imports only, so a live page may hold such a part.
 */
import { lazy, Suspense, type ComponentType } from 'react';
import { apiConfig } from '@/api';

export function sampleOnly<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  const Part = lazy(load);
  function SampleOnly(props: P) {
    if (apiConfig.mode !== 'mock') return null;
    return (
      <Suspense fallback={null}>
        <Part {...props} />
      </Suspense>
    );
  }
  return SampleOnly;
}
