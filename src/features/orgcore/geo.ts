/**
 * Client-side geometry for the Phase 7 screens (PHASE7_CONTRACT §3, §4): GeoJSON / KML parsing for a preview,
 * shape checks that mirror the server's (closed rings, no self-intersection, vertex limit), point in polygon,
 * distances and the duplicate-name similarity. The server validates every shape again (`/territories/boundary/validate`
 * and on save); these only give early feedback and drive the mock.
 */
import type { LatLng } from '@/types';
import type { Geometry } from './schemas';

export type Issue = { code: string; message: string; path?: string | null };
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

/** True when two non-adjacent edges of the ring cross. */
export function selfIntersects(ring: Ring): boolean {
  const n = ring.length - 1; // closed: last == first
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

/** Server-parity checks of a boundary (§3). */
export function checkGeometry(g: Geometry, maxVertices = DEFAULT_MAX_VERTICES): Issue[] {
  const issues: Issue[] = [];
  const polys = polygonsOf(g);
  if (!polys.length) issues.push({ code: 'EMPTY', message: 'The shape has no polygon.' });
  polys.forEach((rings, pi) =>
    rings.forEach((ring, ri) => {
      const path = g.type === 'Polygon' ? `coordinates[${ri}]` : `coordinates[${pi}][${ri}]`;
      if (!Array.isArray(ring) || ring.some((p) => !Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
        issues.push({ code: 'INVALID_POSITION', message: 'A point is not a number pair.', path });
        return;
      }
      if (ring.some(([lng, lat]) => Math.abs(lat) > 90 || Math.abs(lng) > 180)) issues.push({ code: 'OUT_OF_RANGE', message: 'A point is outside latitude −90…90 / longitude −180…180.', path });
      if (ring.length < 4) issues.push({ code: 'TOO_FEW_POINTS', message: 'A ring needs at least 3 different points.', path });
      else if (!samePos(ring[0], ring[ring.length - 1])) issues.push({ code: 'RING_NOT_CLOSED', message: 'The ring does not end where it starts.', path });
      else if (selfIntersects(ring)) issues.push({ code: 'SELF_INTERSECTION', message: 'The edges of the shape cross each other.', path });
    }),
  );
  const count = vertexCount(g);
  if (count > maxVertices) issues.push({ code: 'TOO_MANY_VERTICES', message: `The shape has ${count} points; at most ${maxVertices} are allowed.` });
  return issues;
}

/** Reads a GeoJSON Geometry / Feature / FeatureCollection; polygons are merged into one MultiPolygon when several. */
export function parseGeoJson(text: string): { geometry: Geometry | null; issues: Issue[] } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { geometry: null, issues: [{ code: 'PARSE_ERROR', message: 'The file is not valid JSON.' }] };
  }
  const polys: Ring[][] = [];
  const visit = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    const x = o as { type?: string; coordinates?: unknown; geometry?: unknown; features?: unknown[]; geometries?: unknown[] };
    if (x.type === 'FeatureCollection' && Array.isArray(x.features)) x.features.forEach(visit);
    else if (x.type === 'Feature') visit(x.geometry);
    else if (x.type === 'GeometryCollection' && Array.isArray(x.geometries)) x.geometries.forEach(visit);
    else if (x.type === 'Polygon' && Array.isArray(x.coordinates)) polys.push(x.coordinates as Ring[]);
    else if (x.type === 'MultiPolygon' && Array.isArray(x.coordinates)) polys.push(...(x.coordinates as Ring[][]));
  };
  visit(json);
  if (!polys.length) return { geometry: null, issues: [{ code: 'NO_POLYGON', message: 'No Polygon or MultiPolygon was found in the file.' }] };
  const geometry: Geometry = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
  return { geometry, issues: [] };
}

/** Reads KML <Polygon> elements (outer + inner boundaries; `lng,lat[,alt]` tuples). */
export function parseKml(text: string): { geometry: Geometry | null; issues: Issue[] } {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(text, 'application/xml');
  } catch {
    return { geometry: null, issues: [{ code: 'PARSE_ERROR', message: 'The file is not valid KML.' }] };
  }
  if (doc.getElementsByTagName('parsererror').length) return { geometry: null, issues: [{ code: 'PARSE_ERROR', message: 'The file is not valid KML.' }] };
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
  if (!polys.length) return { geometry: null, issues: [{ code: 'NO_POLYGON', message: 'No Polygon was found in the KML file.' }] };
  return { geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }, issues: [] };
}

export function parseBoundaryFile(fileName: string, text: string): { format: 'GEOJSON' | 'KML'; geometry: Geometry | null; issues: Issue[] } {
  const kml = /\.kml$/i.test(fileName) || /^\s*<\?xml|<kml[\s>]/i.test(text);
  const r = kml ? parseKml(text) : parseGeoJson(text);
  return { format: kml ? 'KML' : 'GEOJSON', geometry: r.geometry, issues: r.geometry ? [...r.issues, ...checkGeometry(r.geometry)] : r.issues };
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
  const R = 6371008.8;
  const toR = (d: number) => (d * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ---------------- duplicate detection helpers (§4) ---------------- */
export const normPhone = (v: string | null | undefined) => {
  const d = (v ?? '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
};
export const normCode = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const normName = (v: string | null | undefined) =>
  (v ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Trigram similarity (0…1) of two names, as pg_trgm `similarity()` computes it. */
export function nameSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const set = new Set<string>();
    for (const w of normName(s).split(' ').filter(Boolean)) {
      const p = `  ${w} `;
      for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
    }
    return set;
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const g of A) if (B.has(g)) common++;
  return common / (A.size + B.size - common);
}

export const FUZZY_RADIUS_M = 200;
export const DEFAULT_NAME_THRESHOLD = 0.6;
