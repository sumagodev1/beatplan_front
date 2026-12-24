/** Map lasso helpers of the plan builder: a drawn ring ([lng, lat] like GeoJSON) and point-in-polygon (ray casting). */
export type LatLng = { lat: number; lng: number };

/** Closes the drawn points into a ring of [lng, lat] pairs (first point repeated at the end). */
export function lassoRing(points: LatLng[]): [number, number][] {
  const ring = points.map((p) => [Math.round(p.lng * 1e6) / 1e6, Math.round(p.lat * 1e6) / 1e6] as [number, number]);
  if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push([...ring[0]] as [number, number]);
  return ring;
}

/** True when the point lies inside the ring ([lng, lat] pairs). */
export function inPolygon(p: LatLng, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
