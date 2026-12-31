/** Live mode: the map key belongs to the signed-in organization; without one, the key of this build is used. */
import { ApiError } from '@/api';
import { isMockMode, tenantAuth } from '@/auth';
import { googleMapsKey, newGoogleMapsSession, setGoogleMapsSource, type MapsKey } from '@/lib/googleMaps';
import { mapsApi } from './api';

const tenantId = () => {
  const s = tenantAuth.store.getState();
  return s.status === 'authenticated' ? (s.user?.tenant.id ?? null) : null;
};

/** The key this build was made with (`VITE_GOOGLE_MAPS_KEY`): used while the Super Admin has saved none. */
const builtIn = (region = ''): MapsKey | null => {
  const key = googleMapsKey();
  return key ? { key, region: region || String(import.meta.env.VITE_GOOGLE_MAPS_REGION ?? '').trim() } : null;
};

export async function askMapsKey(): Promise<MapsKey | null> {
  if (!tenantId()) return null;
  try {
    const c = await mapsApi.config();
    return c.webKey ? { key: c.webKey, region: c.region } : builtIn(c.region);
  } catch (e) {
    // this person opens no screen with a map
    if (e instanceof ApiError && e.code === 'FORBIDDEN') return null;
    // the server is older than this page and knows no keys
    if (e instanceof ApiError && e.code === 'NOT_FOUND') return builtIn();
    throw e;
  }
}

export function installMapsSession(live = !isMockMode) {
  if (!live) return;
  setGoogleMapsSource(askMapsKey);
  let last = tenantId();
  tenantAuth.store.subscribe(() => {
    const now = tenantId();
    if (now === last) return;
    last = now;
    newGoogleMapsSession(!!now);
  });
}
