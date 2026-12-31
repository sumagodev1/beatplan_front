/**
 * Phase 11 §5, §8.2 (W5): the report builder and the saved views. Every answer is checked with ./schemas; in mock mode
 * ./builderMock answers with the same shapes. A query and a run of a view are reads (POST only because of their body).
 *
 * Errors a screen handles by code: 400 VALIDATION_FAILED with `UNKNOWN_FIELD`, `OPERATOR_NOT_ALLOWED`, `TOO_MANY_GROUPS`,
 * … at the place in the query; 403 FIELD_NOT_ALLOWED (with the field's label); 404 a view not open to me; 409 DUPLICATE
 * (name) and CONFLICT (changed meanwhile); 429 TOO_MANY_RUNNING; 503 REPORT_TIMEOUT.
 */
import type { HttpClient } from '@/api';
import { tenantAuth } from '@/auth';
import { RUN_TIMEOUT_MS } from '../reports/api';
import {
  datasetListSchema,
  datasetSchema,
  queryResultSchema,
  savedViewCopiedSchema,
  savedViewDeletedSchema,
  savedViewListSchema,
  savedViewResultSchema,
  savedViewSchema,
  shareRolesSchema,
  valuesSchema,
  type BuilderDataset,
  type BuilderQueryRequest,
  type BuilderValue,
  type DatasetHead,
  type QueryResult,
  type SavedView,
  type SavedViewCopied,
  type SavedViewCreate,
  type SavedViewResult,
  type SavedViewUpdate,
  type ShareRole,
} from './schemas';

const enc = encodeURIComponent;

export function builderApiFor(client: () => HttpClient) {
  return {
    /** The datasets I may build on, in the order to show. */
    datasets: async (): Promise<DatasetHead[]> => (await client().get('/reports/datasets', { schema: datasetListSchema })).data.datasets,
    dataset: async (key: string): Promise<BuilderDataset> => (await client().get(`/reports/datasets/${enc(key)}`, { schema: datasetSchema })).data,
    /** At most 50 values of a field, only of rows I may see. */
    values: async (dataset: string, field: string, q?: string): Promise<BuilderValue[]> =>
      (await client().get(`/reports/datasets/${enc(dataset)}/values`, { schema: valuesSchema, query: { field, q: q || undefined } })).data.values,
    query: async (body: BuilderQueryRequest, signal?: AbortSignal): Promise<QueryResult> => (await client().post('/reports/query', body, { schema: queryResultSchema, signal, timeoutMs: RUN_TIMEOUT_MS })).data,

    /** My views, the system views and those shared with me, of what I may open now (without their queries). */
    views: async (): Promise<SavedView[]> => (await client().get('/reports/views', { schema: savedViewListSchema })).data.views,
    /** The roles I may share a view with (P11-B201); needs `report.view.share`, not the list of roles. */
    shareRoles: async (): Promise<ShareRole[]> => (await client().get('/reports/views/share-roles', { schema: shareRolesSchema })).data.roles,
    view: async (id: string): Promise<SavedView> => (await client().get(`/reports/views/${enc(id)}`, { schema: savedViewSchema })).data,
    createView: async (body: SavedViewCreate, operationId: string): Promise<SavedView> =>
      (await client().post('/reports/views', body, { schema: savedViewSchema, idempotencyKey: operationId })).data,
    updateView: async (id: string, body: SavedViewUpdate): Promise<SavedView> => (await client().patch(`/reports/views/${enc(id)}`, body, { schema: savedViewSchema })).data,
    deleteView: async (id: string): Promise<void> => {
      await client().delete(`/reports/views/${enc(id)}`, { schema: savedViewDeletedSchema });
    },
    runView: async (id: string, page: number, pageSize: 25 | 50 | 100): Promise<SavedViewResult> =>
      (await client().post(`/reports/views/${enc(id)}/run`, { page, pageSize }, { schema: savedViewResultSchema, timeoutMs: RUN_TIMEOUT_MS })).data,
    /** `dropped`: the filters whose values were withheld from me and are not in the copy. */
    copyView: async (id: string, operationId: string, name?: string): Promise<SavedViewCopied> =>
      (await client().post(`/reports/views/${enc(id)}/copy`, name ? { name } : {}, { schema: savedViewCopiedSchema, idempotencyKey: operationId })).data,
  };
}
export type BuilderApi = ReturnType<typeof builderApiFor>;

export const builderApi = builderApiFor(() => tenantAuth.client);
