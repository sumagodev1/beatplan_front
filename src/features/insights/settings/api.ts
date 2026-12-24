/**
 * Phase 11 §13.B3a: the KPI definitions API (`kpi.definition.manage`, module reports). Every answer is checked with
 * ./schemas; in VITE_API_MODE=mock the in-browser mock (../mock) answers with the same shapes.
 */
import { z } from 'zod';
import { newIdempotencyKey } from '@/api/http';
import { tenantAuth } from '@/auth';
import { kpiDefinitionSchema, kpiVersionSchema, measureCatalogueSchema, type KpiCreateBody, type KpiUpdateBody } from './schemas';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;

export const kpiDefinitionsApi = {
  list: async () => (await tc().get('/admin/kpi-definitions', { schema: z.array(kpiDefinitionSchema) })).data,
  measures: async () => (await tc().get('/admin/kpi-definitions/measures', { schema: measureCatalogueSchema })).data,
  versions: async (code: string) => (await tc().get(`/admin/kpi-definitions/${enc(code)}/versions`, { schema: z.array(kpiVersionSchema) })).data,
  /** One key per attempt of the person (a retry of the same attempt keeps it). */
  create: async (body: KpiCreateBody, key: string = newIdempotencyKey()) =>
    (await tc().post('/admin/kpi-definitions', body, { schema: kpiDefinitionSchema, headers: { 'Idempotency-Key': key } })).data,
  update: async (code: string, body: KpiUpdateBody) => (await tc().patch(`/admin/kpi-definitions/${enc(code)}`, body, { schema: kpiDefinitionSchema })).data,
};
