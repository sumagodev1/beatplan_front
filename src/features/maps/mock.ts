/** Sample-data answers for the map settings (kept until the page is loaded again) and for road lines. */
import { ApiError } from '@/api';
import type { MapKeyState, MapSettings, RoadPath, TenantMapSettings } from './schemas';

interface Stored {
  version: number;
  web: string | null;
  roads: string | null;
  enabled: boolean;
  limit: number | null;
  region: string;
  updatedAt: string | null;
}
const fresh = (limit: number | null): Stored => ({ version: 0, web: null, roads: null, enabled: false, limit, region: 'IN', updatedAt: null });
let all = fresh(200);
const own = new Map<string, Stored>();

export function resetMockMaps() {
  all = fresh(200);
  own.clear();
}
const refuse = (path: string, code: string) => new ApiError({ code: 'VALIDATION_FAILED', message: 'Validation failed', status: 400, details: [{ path, code, message: code }] });
const state = (k: string | null): MapKeyState => ({ set: !!k, last4: k?.slice(-4) ?? null, readable: true });

function merged(cur: Stored, b: Record<string, unknown>): Stored {
  if (Number(b.version) !== cur.version)
    throw new ApiError({ code: 'CONFLICT', message: 'Changed in the meantime', status: 409, details: { reason: 'VERSION_CONFLICT', currentVersion: cur.version } });
  const pick = <T>(key: string, old: T) => (b[key] === undefined ? old : (b[key] as T));
  return {
    version: cur.version + 1,
    web: pick('webKey', cur.web),
    roads: pick('roadsKey', cur.roads),
    enabled: pick('roadsEnabled', cur.enabled),
    limit: pick('roadsDailyLimit', cur.limit),
    region: pick('region', cur.region),
    updatedAt: new Date().toISOString(),
  };
}

export const platform = (): MapSettings => ({
  version: all.version,
  webKey: state(all.web),
  roadsKey: state(all.roads),
  region: all.region,
  roadsDailyLimit: all.limit ?? 200,
  updatedAt: all.updatedAt,
});
export function savePlatform(b: Record<string, unknown>) {
  const next = merged(all, b);
  if (next.web && next.web === next.roads) throw refuse('roadsKey', 'SAME_KEY');
  all = next;
  return platform();
}

export function tenant(id: string): TenantMapSettings {
  const o = own.get(id) ?? fresh(null);
  const source = (mine: string | null, def: string | null) => (mine ? 'OWN' : def ? 'DEFAULT' : 'NONE');
  return {
    version: o.version,
    webKey: state(o.web),
    roadsKey: state(o.roads),
    webKeySource: source(o.web, all.web),
    roadsKeySource: source(o.roads, all.roads),
    roadsEnabled: o.enabled,
    roadsDailyLimit: o.limit,
    effectiveDailyLimit: o.limit ?? all.limit ?? 200,
    roadsRequestsToday: 0,
    roadsProblem: null,
    roadsProblemAt: null,
    updatedAt: o.updatedAt,
  };
}
export function saveTenant(id: string, b: Record<string, unknown>) {
  const next = merged(own.get(id) ?? fresh(null), b);
  const web = next.web ?? all.web;
  const roads = next.roads ?? all.roads;
  if (web && web === roads) throw refuse('roadsKey', 'SAME_KEY');
  if (b.roadsEnabled && !(web && roads)) throw refuse('roadsEnabled', 'KEY_REQUIRED');
  own.set(id, next);
  return tenant(id);
}

/** Sample data has no Google line. */
export const roadPath = (): RoadPath => ({ status: 'UNAVAILABLE', segments: [], simulated: false });
