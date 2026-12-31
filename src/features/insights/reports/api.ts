/**
 * Phase 11 §4, §13.B6a (W5): the standard reports. Every answer is checked with ./schemas; in mock mode ./reportsMock
 * answers with the same shapes. A run is a read (POST only because of its body); every request gets a fresh Idempotency-Key, as every write.
 *
 * Errors a screen handles by code: 404 unknown or hidden report (or an id outside the scope), 403 FORBIDDEN (`missing`) or
 * MODULE_NOT_ENABLED, 403 FIELD_NOT_ALLOWED (sorting by a column one may not see), 400 OUT_OF_RANGE `maxDays`, 503
 * REPORT_TIMEOUT (narrow the filters or export), 429 RATE_LIMITED TOO_MANY_RUNNING (more than two reports at once: try
 * again shortly), 409 CONFLICT `currentVersion` on the organization's settings.
 */
import { z } from 'zod';
import type { HttpClient } from '@/api';
import { tenantAuth } from '@/auth';
import {
  reportDefinitionSchema,
  reportListSchema,
  reportResultSchema,
  reportSettingsSchema,
  type ReportDefinition,
  type ReportList,
  type ReportResult,
  type ReportRunRequest,
  type ReportSettings,
  type ReportSettingsRequest,
} from './schemas';

const enc = encodeURIComponent;
/** Figures of many people take longer than a list; after this the page says so and offers narrower filters. */
export const RUN_TIMEOUT_MS = 60_000;

export function reportsApiFor(client: () => HttpClient) {
  return {
    /** The reports I may open now, in the order to show; hidden ones are not in it. */
    list: async (): Promise<ReportList> => (await client().get('/reports', { schema: reportListSchema })).data,
    definition: async (code: string): Promise<ReportDefinition> => (await client().get(`/reports/${enc(code)}`, { schema: reportDefinitionSchema })).data,
    run: async (code: string, body: ReportRunRequest, signal?: AbortSignal): Promise<ReportResult> =>
      (await client().post(`/reports/${enc(code)}/run`, body, { schema: reportResultSchema, signal, timeoutMs: RUN_TIMEOUT_MS })).data,
    /** The organization's settings of every report, hidden ones too (`dashboard.template.manage`). */
    settings: async (): Promise<ReportSettings[]> => (await client().get('/admin/reports', { schema: z.array(reportSettingsSchema) })).data,
    updateSettings: async (code: string, body: ReportSettingsRequest): Promise<ReportSettings> => (await client().patch(`/admin/reports/${enc(code)}`, body, { schema: reportSettingsSchema })).data,
  };
}

export const reportsApi = reportsApiFor(() => tenantAuth.client);
