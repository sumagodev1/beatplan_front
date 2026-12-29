/** Live mode: the map key belongs to the signed-in organization. */
import { ApiError } from '@/api';
import { isMockMode, tenantAuth } from '@/auth';
import { newGoogleMapsSession, setGoogleMapsSource, type MapsKey } from '@/lib/googleMaps';
import { mapsApi } from './api';

const tenantId = () => {
  const s = tenantAuth.store.getState();
  return s.status === 'authenticated' ? (s.user?.tenant.id ?? null) : null;
};

export async function askMapsKey(): Promise<MapsKey | null> {
  if (!tenantId()) return null;
  try {
    const c = await mapsApi.config();
    return c.webKey ? { key: c.webKey, region: c.region } : null;
  } catch (e) {
    // this person opens no screen with a map, or the server is older than this page
    if (e instanceof ApiError && (e.code === 'FORBIDDEN' || e.code === 'NOT_FOUND')) return null;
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
