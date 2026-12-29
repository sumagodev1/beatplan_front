/** Map keys and road lines (docs/generated/MAP_SETTINGS_CONTRACT.md). */
import { z } from 'zod';

export const mapKeyStateSchema = z.object({ set: z.boolean(), last4: z.string().nullable(), readable: z.boolean() });
export type MapKeyState = z.infer<typeof mapKeyStateSchema>;
export const mapSettingsSchema = z.object({
  version: z.number().int(),
  webKey: mapKeyStateSchema,
  roadsKey: mapKeyStateSchema,
  region: z.string(),
  roadsDailyLimit: z.number().int(),
  updatedAt: z.string().nullable(),
});
export type MapSettings = z.infer<typeof mapSettingsSchema>;
const source = z.enum(['OWN', 'DEFAULT', 'NONE']);
export const tenantMapSettingsSchema = z.object({
  version: z.number().int(),
  webKey: mapKeyStateSchema,
  roadsKey: mapKeyStateSchema,
  webKeySource: source,
  roadsKeySource: source,
  roadsEnabled: z.boolean(),
  roadsDailyLimit: z.number().int().nullable(),
  effectiveDailyLimit: z.number().int(),
  roadsRequestsToday: z.number().int(),
  roadsProblem: z.enum(['KEY_REFUSED', 'QUOTA']).nullable(),
  roadsProblemAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type TenantMapSettings = z.infer<typeof tenantMapSettingsSchema>;
export const mapConfigSchema = z.object({ provider: z.enum(['GOOGLE', 'NONE']), webKey: z.string().nullable(), region: z.string() });
export const roadPathSchema = z.object({
  status: z.enum(['UNAVAILABLE', 'DAY_OPEN', 'NO_POINTS', 'PENDING', 'READY', 'FAILED', 'LIMIT']),
  segments: z.array(z.object({ kind: z.enum(['ROAD', 'RECORDED']), points: z.array(z.object({ lat: z.number(), lng: z.number() })) })),
  simulated: z.boolean(),
});
export type RoadPath = z.infer<typeof roadPathSchema>;

/** What the server accepts as a key (the server checks again). */
export const MAP_KEY = /^[A-Za-z0-9_-]{20,200}$/;
export const LIMIT_MAX = 100_000;
