/** Fixture: a sample part loaded lazily WITHOUT sampleOnly() renders in live mode too — a live sample read. */
import { lazy, Suspense } from 'react';

const Part = lazy(() => import('./RelativeRead'));

export default function LazyPart() {
  return (
    <Suspense fallback={null}>
      <Part />
    </Suspense>
  );
}
