/**
 * Client-side geometry for the Phase 7 screens (PHASE7_CONTRACT §3, §4): GeoJSON / KML parsing for a preview,
 * shape checks that mirror the server's (closed rings, no self-intersection, vertex limit), point in polygon,
 * distances and the duplicate-name similarity. The server validates every shape again (`/territories/boundary/validate`
 * and on save); these only give early feedback and drive the mock.
 */
import type { LatLng } from '@/types';
import type { Geometry } from './schemas';

/** A shape issue (§11.4 codes: NOT_A_POLYGON, EMPTY_POLYGON, INVALID_RING, INVALID_POSITION, OUT_OF_RANGE, TOO_FEW_POINTS,
 * SELF_INTERSECTION, HOLE_OUTSIDE, TOO_MANY_VERTICES, ONE_FEATURE_EXPECTED; PARSE_ERROR is the browser's own). */
export type Issue = { code: string; path?: string | null; params?: Record<string, unknown> };
export const DEFAULT_MAX_VERTICES = 2000;

type Pos = number[];
type Ring = Pos[];

/** Rings of a Polygon / MultiPolygon as [lng, lat] positions. */
export function polygonsOf(g: Geometry | null | undefined): Ring[][] {
  if (!g) return [];
  return g.type === 'Polygon' ? [g.coordinates as Ring[]] : (g.coordinates as Ring[][]);
}

/** The outer rings as map points ({ lat, lng }). */
export function outerRings(g: Geometry | null | undefined): LatLng[][] {
  return polygonsOf(g).map((p) => (p[0] ?? []).map(([lng, lat]) => ({ lat, lng })));
}

export function vertexCount(g: Geometry | null | undefined): number {
  return polygonsOf(g).reduce((sum, p) => sum + p.reduce((s, r) => s + Math.max(0, r.length - 1), 0), 0);
}

const samePos = (a: Pos, b: Pos) => a[0] === b[0] && a[1] === b[1];

/** A polygon from drawn points (closes the ring). */
export function polygonFromPoints(points: LatLng[]): Geometry {
  const ring = points.map((p) => [round6(p.lng), round6(p.lat)]);
  if (ring.length && !samePos(ring[0], ring[ring.length - 1])) ring.push([...ring[0]]);
  return { type: 'Polygon', coordinates: [ring] };
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

function segmentsIntersect(p1: Pos, p2: Pos, p3: Pos, p4: Pos): boolean {
  const d = (a: Pos, b: Pos, c: Pos) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** The first crossing of two non-adjacent edges of a closed ring (the start of the first edge), or null. */
export function selfIntersection(ring: Ring): Pos | null {
  const n = ring.length - 1; // closed: last == first
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return ring[i];
    }
  }
  return null;
}
export const selfIntersects = (ring: Ring): boolean => selfIntersection(ring) !== null;

/** As the server stores a shape: open rings closed, repeated consecutive points dropped. */
export function normalizeGeometry(g: Geometry): Geometry {
  const ring = (r: Ring): Ring => {
    if (!Array.isArray(r)) return r;
    const out: Ring = [];
    for (const p of r) if (!out.length || !Array.isArray(p) || !samePos(out[out.length - 1], p)) out.push(p);
    if (out.length > 1 && Array.isArray(out[0]) && !samePos(out[0], out[out.length - 1])) out.push([...out[0]]);
    return out;
  };
  return g.type === 'Polygon' ? { type: 'Polygon', coordinates: (g.coordinates as Ring[]).map(ring) } : { type: 'MultiPolygon', coordinates: (g.coordinates as Ring[][]).map((p) => p.map(ring)) };
}

/** Server-parity checks of a (normalized) boundary (§11.4). */
export function checkGeometry(g: Geometry, maxVertices = DEFAULT_MAX_VERTICES): Issue[] {
  const issues: Issue[] = [];
  const polys = polygonsOf(g);
  if (!polys.length || polys.some((p) => !Array.isArray(p) || !p.length)) issues.push({ code: 'EMPTY_POLYGON', path: 'geometry' });
  polys.forEach((rings, pi) =>
    (Array.isArray(rings) ? rings : []).forEach((ring, ri) => {
      const path = 'geometry';
      if (!Array.isArray(ring)) {
        issues.push({ code: 'INVALID_RING', path, params: { polygon: pi, ring: ri } });
        return;
      }
      const bad = ring.findIndex((p) => !Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]));
      if (bad >= 0) {
        issues.push({ code: 'INVALID_POSITION', path, params: { polygon: pi, ring: ri, index: bad } });
        return;
      }
      const out = ring.find(([lng, lat]) => Math.abs(lat) > 90 || Math.abs(lng) > 180);
      if (out) issues.push({ code: 'OUT_OF_RANGE', path, params: { position: out } });
      if (ring.length < 4) issues.push({ code: 'TOO_FEW_POINTS', path, params: { min: 4 } });
      else {
        const at = selfIntersection(ring);
        if (at) issues.push({ code: 'SELF_INTERSECTION', path, params: { polygon: pi, ring: ri, at } });
      }
      if (ri > 0 && rings[0]?.length && ring.length && !inRing({ lng: ring[0][0], lat: ring[0][1] }, rings[0])) issues.push({ code: 'HOLE_OUTSIDE', path, params: { polygon: pi, ring: ri } });
    }),
  );
  const count = vertexCount(g);
  if (count > maxVertices) issues.push({ code: 'TOO_MANY_VERTICES', path: 'geometry', params: { vertices: count, max: maxVertices } });
  return issues;
}

/** Reads a GeoJSON Geometry / Feature / FeatureCollection; polygons are merged into one MultiPolygon when several. */
export function parseGeoJson(text: string): { geometry: Geometry | null; issues: Issue[] } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { geometry: null, issues: [{ code: 'PARSE_ERROR' }] };
  }
  const polys: Ring[][] = [];
  let features = 0;
  const visit = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    const x = o as { type?: string; coordinates?: unknown; geometry?: unknown; features?: unknown[]; geometries?: unknown[] };
    if (x.type === 'FeatureCollection' && Array.isArray(x.features)) {
      features = x.features.length;
      x.features.forEach(visit);
    } else if (x.type === 'Feature') visit(x.geometry);
    else if (x.type === 'GeometryCollection' && Array.isArray(x.geometries)) x.geometries.forEach(visit);
    else if (x.type === 'Polygon' && Array.isArray(x.coordinates)) polys.push(x.coordinates as Ring[]);
    else if (x.type === 'MultiPolygon' && Array.isArray(x.coordinates)) polys.push(...(x.coordinates as Ring[][]));
  };
  visit(json);
  if (features > 1) return { geometry: null, issues: [{ code: 'ONE_FEATURE_EXPECTED', path: 'geometry', params: { features } }] };
  if (!polys.length) return { geometry: null, issues: [{ code: 'NOT_A_POLYGON', path: 'geometry' }] };
  const geometry: Geometry = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
  return { geometry: normalizeGeometry(geometry), issues: [] };
}

/** Reads KML <Polygon> elements (outer + inner boundaries; `lng,lat[,alt]` tuples). */
export function parseKml(text: string): { geometry: Geometry | null; issues: Issue[] } {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(text, 'application/xml');
  } catch {
    return { geometry: null, issues: [{ code: 'PARSE_ERROR', path: 'kml' }] };
  }
  if (doc.getElementsByTagName('parsererror').length) return { geometry: null, issues: [{ code: 'PARSE_ERROR', path: 'kml' }] };
  const placemarks = doc.getElementsByTagName('Placemark').length;
  if (placemarks > 1) return { geometry: null, issues: [{ code: 'ONE_FEATURE_EXPECTED', path: 'kml', params: { features: placemarks } }] };
  const ringOf = (el: Element | null): Ring | null => {
    const c = el?.getElementsByTagName('coordinates')[0]?.textContent ?? '';
    const pts = c
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => t.split(',').slice(0, 2).map(Number));
    return pts.length ? pts : null;
  };
  const polys: Ring[][] = [];
  for (const p of Array.from(doc.getElementsByTagName('Polygon'))) {
    const outer = ringOf(p.getElementsByTagName('outerBoundaryIs')[0] ?? null);
    if (!outer) continue;
    const inner = Array.from(p.getElementsByTagName('innerBoundaryIs'))
      .map((e) => ringOf(e))
      .filter((r): r is Ring => r !== null);
    polys.push([outer, ...inner]);
  }
  if (!polys.length) return { geometry: null, issues: [{ code: 'NOT_A_POLYGON', path: 'kml' }] };
  return { geometry: normalizeGeometry(polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }), issues: [] };
}

export function parseBoundaryFile(fileName: string, text: string, maxVertices = DEFAULT_MAX_VERTICES): { format: 'GEOJSON' | 'KML'; geometry: Geometry | null; issues: Issue[] } {
  const kml = /\.kml$/i.test(fileName) || /^\s*<\?xml|<kml[\s>]/i.test(text);
  const r = kml ? parseKml(text) : parseGeoJson(text);
  return { format: kml ? 'KML' : 'GEOJSON', geometry: r.geometry, issues: r.geometry ? [...r.issues, ...checkGeometry(r.geometry, maxVertices)] : r.issues };
}

/** Area in km² (spherical excess on the outer rings minus the holes; the server's `areaKm2` rounds the same way). */
export function areaKm2(g: Geometry | null | undefined): number {
  const R = 6371000;
  const ringArea = (r: Ring) => {
    let sum = 0;
    for (let i = 0; i < r.length - 1; i++) {
      const [l1, p1] = r[i];
      const [l2, p2] = r[i + 1];
      sum += ((l2 - l1) * Math.PI) / 180 * (2 + Math.sin((p1 * Math.PI) / 180) + Math.sin((p2 * Math.PI) / 180));
    }
    return Math.abs((sum * R * R) / 2);
  };
  const m2 = polygonsOf(g).reduce((t, [outer, ...holes]) => t + (outer ? ringArea(outer) : 0) - holes.reduce((h, r) => h + ringArea(r), 0), 0);
  return Math.round((m2 / 1e6) * 100) / 100;
}

/** Bounding box of a shape. */
export function bboxOf(g: Geometry | null | undefined): { minLat: number; minLng: number; maxLat: number; maxLng: number } {
  const pts = polygonsOf(g).flatMap((p) => p.flat());
  const lats = pts.map((p) => p[1]);
  const lngs = pts.map((p) => p[0]);
  return pts.length ? { minLat: Math.min(...lats), minLng: Math.min(...lngs), maxLat: Math.max(...lats), maxLng: Math.max(...lngs) } : { minLat: 0, minLng: 0, maxLat: 0, maxLng: 0 };
}

/** Parses "lat, lng" lines (keyboard alternative to drawing). */
export function parseCoordinateLines(text: string): { points: LatLng[]; errorLine: number | null } {
  const points: LatLng[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue;
    const m = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(lines[i]);
    if (!m) return { points, errorLine: i + 1 };
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return { points, errorLine: i + 1 };
    points.push({ lat, lng });
  }
  return { points, errorLine: null };
}

/** Ray casting on [lng, lat] rings (holes excluded). */
function inRing(p: LatLng, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function pointInGeometry(p: LatLng, g: Geometry | null | undefined): boolean {
  return polygonsOf(g).some(([outer, ...holes]) => outer && inRing(p, outer) && !holes.some((h) => inRing(p, h)));
}

export function haversineM(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toR = (d: number) => (d * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ---------------- duplicate detection helpers (§11.5, same rules as the server) ---------------- */
/** Phone: digits only, the last 10; fewer than 6 digits never match. */
export const normPhone = (v: string | null | undefined) => {
  const d = (v ?? '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
};
/** Tax ID: alphanumerics, upper case. */
export const normTaxId = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Customer code: trimmed, upper case. */
export const normCode = (v: string | null | undefined) => (v ?? '').trim().toUpperCase();
/** Name: lower case, letters and digits only (spaces removed). */
export const normName = (v: string | null | undefined) =>
  (v ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]/gu, '');

/** Sørensen–Dice coefficient (0…1) on the bigrams of the normalized names. */
export function nameSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const n = normName(s);
    const out = new Map<string, number>();
    for (let i = 0; i < n.length - 1; i++) out.set(n.slice(i, i + 2), (out.get(n.slice(i, i + 2)) ?? 0) + 1);
    return out;
  };
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const A = grams(a);
  const B = grams(b);
  const size = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
  if (!size(A) || !size(B)) return 0;
  let common = 0;
  for (const [g, k] of A) common += Math.min(k, B.get(g) ?? 0);
  return (2 * common) / (size(A) + size(B));
}

/** Policy defaults (`customer.duplicateRadiusM`, `customer.duplicateNameThreshold`). */
export const FUZZY_RADIUS_M = 200;
export const DEFAULT_NAME_THRESHOLD = 0.8;

/** The first outer ring of a shape as "lat, lng" lines (the closing point left out) — pre-fills "Type coordinates". */
export function ringText(g: Geometry | null | undefined): string {
  return openRing(g)
    .map((p) => `${p.lat}, ${p.lng}`)
    .join('\n');
}
/** The first outer ring without its closing point (the points the drawing tools edit). */
export function openRing(g: Geometry | null | undefined): LatLng[] {
  const ring = outerRings(g)[0] ?? [];
  const last = ring[ring.length - 1];
  return ring.length > 1 && last && last.lat === ring[0].lat && last.lng === ring[0].lng ? ring.slice(0, -1) : ring;
}
