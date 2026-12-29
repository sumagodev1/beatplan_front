import { useCallback, useEffect, useRef } from 'react';
import type { MapBounds } from './types';

const PAUSE_MS = 150;
const same = (a: MapBounds, b: MapBounds) => (['north', 'south', 'east', 'west'] as const).every((k) => Math.abs(a[k] - b[k]) < 1e-6);

/** Tells the screen which area is shown: after a short pause, and only when the area really changed. */
export function useBoundsReport(onBounds?: (b: MapBounds) => void): (b: MapBounds) => void {
  const latest = useRef(onBounds);
  const last = useRef<MapBounds | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    latest.current = onBounds;
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return useCallback((b: MapBounds) => {
    window.clearTimeout(timer.current);
    if (!latest.current || !Object.values(b).every(Number.isFinite) || (last.current && same(last.current, b))) return;
    timer.current = window.setTimeout(() => {
      last.current = b;
      latest.current?.(b);
    }, PAUSE_MS);
  }, []);
}
