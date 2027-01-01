/**
 * Phase 11 §8.2a / §8.2b (v2.3): the figures API of the web — KPI values, breakdown and the filter options of the one
 * filter picker. Every answer is checked with ./answerSchemas. The request types follow the contract text until B4a's
 * OpenAPI is generated; then the generated types take their place here and the screens stay as they are.
 * The two POSTs only read: each call gets its own key, so a lost answer may be asked again.
 */
import { newIdempotencyKey, type HttpClient } from '@/api';
import { tenantAuth } from '@/auth';
import { filterOptionsSchema, kpiBreakdownSchema, kpiListSchema, kpiValuesSchema } from './answerSchemas';
import type { FilterOptions, FilterOptionsQuery, KpiBreakdown, KpiBreakdownRequest, KpiValues, KpiValuesRequest } from './types';

export function insightsApiFor(client: () => HttpClient) {
  return {
    /** `GET /kpis`, about myself (no view key needed): direction and colour limits of every KPI that is switched on. */
    kpis: async () => (await client().get('/kpis', { schema: kpiListSchema, query: { own: 'true' } })).data.items,
    values: async (req: KpiValuesRequest): Promise<KpiValues> => (await client().post('/kpis/values', req, { schema: kpiValuesSchema, idempotencyKey: newIdempotencyKey() })).data,
    breakdown: async (req: KpiBreakdownRequest): Promise<KpiBreakdown> => (await client().post('/kpis/breakdown', req, { schema: kpiBreakdownSchema, idempotencyKey: newIdempotencyKey() })).data,
    /** §8.2b: `key` and `ids` are sent as one comma-separated value each. */
    filterOptions: async (q: FilterOptionsQuery): Promise<FilterOptions> =>
      (
        await client().get('/insights/filter-options', {
          schema: filterOptionsSchema,
          query: {
            for: q.for,
            key: q.key,
            kind: q.kind,
            q: q.q,
            ids: q.ids?.length ? q.ids.join(',') : undefined,
            includeInactive: q.includeInactive ? 'true' : undefined,
            page: q.page,
            pageSize: q.pageSize,
          },
        })
      ).data,
  };
}

export const insightsApi = insightsApiFor(() => tenantAuth.client);
