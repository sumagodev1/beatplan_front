/**
 * Release-check fixture (src/features/insights/notAvailableYet.test.tsx): routes that hide sample reads or the
 * placeholder from a check that only read their own file or folder. Not used by the app.
 */
import { lazyRetry } from '@/lib/lazyRetry';

export const FIXTURE_ROUTES = [
  { path: 'relative', Component: lazyRetry(() => import('./RelativeRead')), live: true },
  { path: 'reexport', Component: lazyRetry(() => import('./ReexportRead')), live: true },
  { path: 'wrapped', Component: lazyRetry(() => import('./WrappedPlaceholder')), live: true },
  { path: 'clean', Component: lazyRetry(() => import('./Clean')), live: true },
  { path: 'sample-only', Component: lazyRetry(() => import('./SampleOnlyPart')), live: true },
  { path: 'lazy-sample', Component: lazyRetry(() => import('./LazyPart')), live: true },
];
