/**
 * Phase 11 §6 / §13.B7b (W4): my exports. Every answer is checked with ./schemas; in mock mode ./mock answers with the same shapes.
 * `request` and `repeat` carry the operation id of the press as Idempotency-Key, so a second press or a lost answer
 * never makes two files; `replayed` says the server answered from the first press.
 */
import { z } from 'zod';
import type { HttpClient } from '@/api';
import { tenantAuth } from '@/auth';
import { exportJobSchema, exportLinkSchema, exportOptionsSchema, type ExportCreateRequest, type ExportJob, type ExportLink, type ExportOptions } from './schemas';

const enc = encodeURIComponent;

export function exportsApiFor(client: () => HttpClient) {
  return {
    /** Formats, the direct-download limit, the organization's monthly rows and whether the plan includes exports. */
    options: async (): Promise<ExportOptions> => (await client().get('/reports/exports/options', { schema: exportOptionsSchema })).data,
    request: async (body: ExportCreateRequest, operationId: string): Promise<{ job: ExportJob; replayed: boolean }> => {
      const r = await client().post('/reports/exports', body, { schema: exportJobSchema, idempotencyKey: operationId });
      return { job: r.data, replayed: Boolean(r.replayed) };
    },
    /** My jobs, newest first (one page is enough for the screen: at most 100). */
    list: async (pageSize = 50): Promise<ExportJob[]> => (await client().get('/reports/exports', { schema: z.array(exportJobSchema), query: { page: 1, pageSize } })).data,
    get: async (id: string): Promise<ExportJob> => (await client().get(`/reports/exports/${enc(id)}`, { schema: exportJobSchema })).data,
    cancel: async (id: string): Promise<ExportJob> => (await client().post(`/reports/exports/${enc(id)}/cancel`, {}, { schema: exportJobSchema })).data,
    /** A link valid for 5 minutes; asked at every download (the server checks access again). */
    download: async (id: string): Promise<ExportLink> => (await client().post(`/reports/exports/${enc(id)}/download`, {}, { schema: exportLinkSchema })).data,
    /** "Create it again": a new job from the stored definition, with today's access, scope and quota. */
    repeat: async (id: string, operationId: string): Promise<{ job: ExportJob; replayed: boolean }> => {
      const r = await client().post(`/reports/exports/${enc(id)}/repeat`, {}, { schema: exportJobSchema, idempotencyKey: operationId });
      return { job: r.data, replayed: Boolean(r.replayed) };
    },
  };
}

export const exportsApi = exportsApiFor(() => tenantAuth.client);
