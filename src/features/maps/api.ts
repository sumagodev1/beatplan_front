import { platformAuth, tenantAuth } from '@/auth';
import * as S from './schemas';

type KeyChange = { webKey?: string | null; roadsKey?: string | null; version: number; reason: string };
const ofTenant = (id: string) => `/platform/tenants/${encodeURIComponent(id)}/map-settings`;

/** Super Admin. A key that is left out stays, null removes it; a stored key never comes back. */
export const mapSettingsApi = {
  get: async () => (await platformAuth.client.get('/platform/map-settings', { schema: S.mapSettingsSchema })).data,
  save: async (body: KeyChange & { region?: string; roadsDailyLimit?: number }) => (await platformAuth.client.patch('/platform/map-settings', body, { schema: S.mapSettingsSchema })).data,
  tenant: async (id: string) => (await platformAuth.client.get(ofTenant(id), { schema: S.tenantMapSettingsSchema })).data,
  saveTenant: async (id: string, body: KeyChange & { roadsEnabled?: boolean; roadsDailyLimit?: number | null }) =>
    (await platformAuth.client.patch(ofTenant(id), body, { schema: S.tenantMapSettingsSchema })).data,
};

export const mapsApi = {
  config: async () => (await tenantAuth.client.get('/admin/maps/config', { schema: S.mapConfigSchema, retries: 0, timeoutMs: 10_000 })).data,
  roadPath: async (q: { userId: string; date: string }) => (await tenantAuth.client.get('/admin/maps/road-path', { schema: S.roadPathSchema, query: q })).data,
};
