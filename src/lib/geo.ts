import type { LatLng } from '@/types';

const R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function pathDistanceKm(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distanceM(points[i - 1], points[i]);
  return Math.round((total / 1000) * 10) / 10;
}

/** Offset a point by metres north/east. */
export function offsetM(p: LatLng, northM: number, eastM: number): LatLng {
  const dLat = northM / 111320;
  const dLng = eastM / (111320 * Math.cos(toRad(p.lat)));
  return { lat: round6(p.lat + dLat), lng: round6(p.lng + dLng) };
}

export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Irregular polygon around a centre (used for generated territory boundaries). */
export function polygonAround(center: LatLng, radiusM: number, sides: number, jitter: () => number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const r = radiusM * (0.78 + jitter() * 0.38);
    const p = offsetM(center, Math.sin(angle) * r, Math.cos(angle) * r);
    pts.push([p.lat, p.lng]);
  }
  return pts;
}

export function pointInPolygon(p: LatLng, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersect = yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface Bounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export function boundsOf(points: LatLng[], padRatio = 0.12): Bounds | null {
  if (points.length === 0) return null;
  let minLat = Infinity,
    maxLat = -Infinity,
    minLng = Infinity,
    maxLng = -Infinity;
  for (const p of points) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }
  const latPad = Math.max((maxLat - minLat) * padRatio, 0.004);
  const lngPad = Math.max((maxLng - minLng) * padRatio, 0.004);
  return { minLat: minLat - latPad, maxLat: maxLat + latPad, minLng: minLng - lngPad, maxLng: maxLng + lngPad };
}

export function centroid(points: LatLng[]): LatLng {
  if (points.length === 0) return { lat: 20.5937, lng: 78.9629 };
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lng = points.reduce((s, p) => s + p.lng, 0) / points.length;
  return { lat: round6(lat), lng: round6(lng) };
}

export function fmtDistance(m?: number | null, unit: 'KM' | 'MI' = 'KM'): string {
  if (m === undefined || m === null) return '—';
  if (unit === 'MI') {
    const mi = m / 1609.34;
    return mi < 0.2 ? `${Math.round(m * 3.281)} ft` : `${mi.toFixed(1)} mi`;
  }
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
