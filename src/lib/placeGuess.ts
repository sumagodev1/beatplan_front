/**
 * Map position for territory nodes an admin types by hand (no real geocoder in this frontend demo).
 * Known Indian states, cities and localities get their approximate real centre; anything else is
 * spread deterministically around its parent so siblings never share one point.
 */
import type { HierarchyNode, LatLng, Workspace } from '@/types';
import { GEO_PRESETS, type CityDef } from '@/data/seed/geography';
import { hashString } from './utils';

const STATES: Record<string, LatLng> = {
  maharashtra: { lat: 19.7515, lng: 75.7139 },
  karnataka: { lat: 15.3173, lng: 75.7139 },
  telangana: { lat: 18.1124, lng: 79.0193 },
  'andhra pradesh': { lat: 15.9129, lng: 79.74 },
  'tamil nadu': { lat: 11.1271, lng: 78.6569 },
  kerala: { lat: 10.8505, lng: 76.2711 },
  goa: { lat: 15.2993, lng: 74.124 },
  gujarat: { lat: 22.2587, lng: 71.1924 },
  rajasthan: { lat: 27.0238, lng: 74.2179 },
  'madhya pradesh': { lat: 22.9734, lng: 78.6569 },
  chhattisgarh: { lat: 21.2787, lng: 81.8661 },
  'uttar pradesh': { lat: 26.8467, lng: 80.9462 },
  uttarakhand: { lat: 30.0668, lng: 79.0193 },
  delhi: { lat: 28.7041, lng: 77.1025 },
  haryana: { lat: 29.0588, lng: 76.0856 },
  punjab: { lat: 31.1471, lng: 75.3412 },
  'himachal pradesh': { lat: 31.1048, lng: 77.1734 },
  bihar: { lat: 25.0961, lng: 85.3131 },
  jharkhand: { lat: 23.6102, lng: 85.2799 },
  odisha: { lat: 20.9517, lng: 85.0985 },
  'west bengal': { lat: 22.9868, lng: 87.855 },
  assam: { lat: 26.2006, lng: 92.9376 },
};

/** Extra cities (centre only) on top of the localities known from the sample geography. */
const EXTRA_CITIES: Record<string, LatLng> = {
  nagpur: { lat: 21.1458, lng: 79.0882 },
  aurangabad: { lat: 19.8762, lng: 75.3433 },
  'chhatrapati sambhajinagar': { lat: 19.8762, lng: 75.3433 },
  kolhapur: { lat: 16.705, lng: 74.2433 },
  solapur: { lat: 17.6599, lng: 75.9064 },
  thane: { lat: 19.2183, lng: 72.9781 },
  'navi mumbai': { lat: 19.033, lng: 73.0297 },
  satara: { lat: 17.6805, lng: 74.0183 },
  sangli: { lat: 16.8524, lng: 74.5815 },
  jalgaon: { lat: 21.0077, lng: 75.5626 },
  ahmednagar: { lat: 19.0952, lng: 74.7496 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  surat: { lat: 21.1702, lng: 72.8311 },
  vadodara: { lat: 22.3072, lng: 73.1812 },
  indore: { lat: 22.7196, lng: 75.8577 },
  bhopal: { lat: 23.2599, lng: 77.4126 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  coimbatore: { lat: 11.0168, lng: 76.9558 },
  kochi: { lat: 9.9312, lng: 76.2673 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  lucknow: { lat: 26.8467, lng: 80.9462 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  panaji: { lat: 15.4909, lng: 73.8278 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  delhi: { lat: 28.6139, lng: 77.209 },
};

/** Extra localities (km north / east of the city centre). */
const EXTRA_LOCALITIES: Record<string, { name: string; dN: number; dE: number }[]> = {
  nashik: [
    { name: 'Panchavati', dN: 0.9, dE: 0.2 },
    { name: 'Satpur', dN: 1.6, dE: -5.4 },
    { name: 'CIDCO', dN: 0.6, dE: 3.6 },
    { name: 'Gangapur Road', dN: 1.9, dE: -2.7 },
    { name: 'Indira Nagar', dN: -1.2, dE: 3.1 },
    { name: 'Dwarka', dN: -1.6, dE: 1.4 },
  ],
  pune: [
    { name: 'Shivajinagar', dN: 1.0, dE: -0.6 },
    { name: 'Aundh', dN: 4.2, dE: -4.6 },
    { name: 'Wakad', dN: 7.2, dE: -10.1 },
    { name: 'Viman Nagar', dN: 3.4, dE: 5.3 },
    { name: 'Kharadi', dN: 3.2, dE: 8.6 },
    { name: 'Katraj', dN: -7.6, dE: 0.8 },
    { name: 'Swargate', dN: -1.7, dE: 0.1 },
  ],
  mumbai: [
    { name: 'Borivali', dN: 15.1, dE: -2.7 },
    { name: 'Powai', dN: 6.0, dE: 2.0 },
    { name: 'Kurla', dN: -0.6, dE: 1.0 },
    { name: 'Colaba', dN: -16.4, dE: -5.6 },
  ],
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\b(city|district|dist|region|state|town|urban|rural)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

interface CityEntry {
  center: LatLng;
  localities: { name: string; dN: number; dE: number }[];
}

let cityIndex: Map<string, CityEntry> | null = null;
function cities(): Map<string, CityEntry> {
  if (cityIndex) return cityIndex;
  const m = new Map<string, CityEntry>();
  const add = (c: CityDef) => {
    const k = norm(c.city);
    const cur = m.get(k) ?? { center: c.center, localities: [] };
    for (const l of c.localities) if (!cur.localities.some((x) => norm(x.name) === norm(l.name))) cur.localities.push(l);
    m.set(k, cur);
  };
  Object.values(GEO_PRESETS).forEach((regions) => regions.forEach((r) => r.cities.forEach(add)));
  for (const [k, center] of Object.entries(EXTRA_CITIES)) if (!m.has(k)) m.set(k, { center, localities: [] });
  for (const [k, locs] of Object.entries(EXTRA_LOCALITIES)) {
    const cur = m.get(k);
    if (cur) for (const l of locs) if (!cur.localities.some((x) => norm(x.name) === norm(l.name))) cur.localities.push(l);
  }
  cityIndex = m;
  return m;
}

const offsetKm = (c: LatLng, dN: number, dE: number): LatLng => ({
  lat: +(c.lat + dN / 111).toFixed(6),
  lng: +(c.lng + dE / (111 * Math.cos((c.lat * Math.PI) / 180))).toFixed(6),
});

function depthOf(ws: Workspace, node: HierarchyNode | undefined): number {
  let d = 0;
  let cur = node;
  while (cur?.parentId) {
    d++;
    cur = ws.nodes.find((n) => n.id === cur!.parentId);
  }
  return d;
}

/** Best-effort centre for a new territory node called `name` under `parent`. */
export function guessTerritoryCenter(ws: Workspace, name: string, parent: HierarchyNode | undefined): LatLng | undefined {
  const k = norm(name);
  if (!k) return parent?.center;
  if (STATES[k]) return STATES[k];
  const idx = cities();
  const city = idx.get(k);
  if (city) return city.center;
  // Locality: prefer the parent's (or an ancestor's) city, else a unique match anywhere.
  const chain: HierarchyNode[] = [];
  for (let cur = parent; cur; cur = cur.parentId ? ws.nodes.find((n) => n.id === cur!.parentId) : undefined) chain.push(cur);
  for (const anc of chain) {
    const c = idx.get(norm(anc.name));
    const loc = c?.localities.find((l) => norm(l.name) === k);
    if (c && loc) return offsetKm(c.center, loc.dN, loc.dE);
  }
  const hits = [...idx.values()].flatMap((c) => c.localities.filter((l) => norm(l.name) === k).map((l) => offsetKm(c.center, l.dN, l.dE)));
  if (hits.length === 1) return hits[0];
  if (!parent?.center) return undefined;
  // Unknown place: spread around the parent, wider near the top of the tree.
  const depth = depthOf(ws, parent) + 1;
  const radiusKm = depth <= 1 ? 250 : depth === 2 ? 60 : 3;
  const h = hashString(`${parent.id}:${k}`) >>> 0;
  const angle = ((h % 360) * Math.PI) / 180;
  const r = radiusKm * (0.45 + ((h >> 9) % 55) / 100);
  return offsetKm(parent.center, r * Math.cos(angle), r * Math.sin(angle));
}

/**
 * Territory nodes created before positions were guessed inherited the root's centre.
 * Re-place nodes that still sit exactly on their parent's point (top-down, idempotent).
 */
export function respreadInheritedCenters(ws: Workspace): boolean {
  const terr = ws.nodes.filter((n) => n.treeKey === 'TERRITORY' && n.parentId);
  if (!terr.length) return false;
  const byId = new Map(ws.nodes.map((n) => [n.id, n]));
  const depth = (n: HierarchyNode) => {
    let d = 0;
    for (let c: HierarchyNode | undefined = n; c?.parentId; c = byId.get(c.parentId)) d++;
    return d;
  };
  // Decide which nodes are "stuck" before moving anything: once a parent moves, its stuck children no longer match it.
  const same = (a?: LatLng, b?: LatLng) => !!a && !!b && a.lat === b.lat && a.lng === b.lng;
  const stuck = new Set(terr.filter((n) => !n.boundary && (!n.center || same(n.center, byId.get(n.parentId!)?.center))).map((n) => n.id));
  if (!stuck.size) return false;
  let changed = false;
  for (const n of [...terr].sort((a, b) => depth(a) - depth(b))) {
    const p = n.parentId ? byId.get(n.parentId) : undefined;
    if (!p?.center || !stuck.has(n.id)) continue;
    const c = guessTerritoryCenter(ws, n.name, p);
    if (c && (c.lat !== p.center.lat || c.lng !== p.center.lng)) {
      n.center = c;
      changed = true;
    }
  }
  return changed;
}
