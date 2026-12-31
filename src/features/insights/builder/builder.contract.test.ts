/**
 * Phase 11 W5: the shapes, lists and limits of the report builder and of saved views against the server's
 * (docs/openapi.json, or OPENAPI_SPEC).
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import {
  AGGREGATE_FNS,
  BUILDER_FIELD_TYPES,
  BUILDER_LIMITS,
  BUILDER_OPERATORS,
  builderFieldSchema,
  builderRelationSchema,
  CHART_KINDS,
  datasetListSchema,
  datasetSchema,
  FIELD_SENSITIVITIES,
  GROUP_BUCKETS,
  queryResultSchema,
  resultColumnSchema,
  savedViewCopiedSchema,
  savedViewListSchema,
  savedViewResultSchema,
  savedViewSchema,
  shareRolesSchema,
  valuesSchema,
} from './schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Builder schemas');

type OA = { type?: string; enum?: unknown[]; properties?: Record<string, OA>; required?: string[]; items?: OA; maxItems?: number; maximum?: number; maxLength?: number; $ref?: string; anyOf?: OA[]; oneOf?: OA[]; allOf?: OA[] };
const keysOf = (s: z.ZodType) => Object.keys((s as unknown as { shape: Record<string, unknown> }).shape);

describe.skipIf(!available)('the builder’s schemas match the server', () => {
  const schemas = available ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> } }).components.schemas : {};
  const of = (x: OA | undefined): OA => {
    expect(x).toBeTruthy();
    if (x!.$ref) return of(schemas[x!.$ref.split('/').pop()!]);
    if (x!.allOf?.length === 1) return of(x!.allOf[0]);
    return x!;
  };
  const s = (name: string) => of({ $ref: `x/${name}` });
  /** A property, through `anyOf [x, null]`. */
  const prop = (x: OA, key: string): OA => {
    const p = of(of(x).properties?.[key]);
    const one = (p.anyOf ?? p.oneOf)?.map(of).find((y) => y.type !== 'null');
    return one ?? p;
  };

  it.each([
    ['BuilderField', builderFieldSchema],
    ['BuilderRelation', builderRelationSchema],
    ['BuilderDatasetList', datasetListSchema],
    ['BuilderDataset', datasetSchema],
    ['BuilderValues', valuesSchema],
    ['ReportQueryResult', queryResultSchema],
    ['SavedView', savedViewSchema],
    ['SavedViewList', savedViewListSchema],
    ['SavedViewCopied', savedViewCopiedSchema],
    ['SavedViewResult', savedViewResultSchema],
  ] as const)('%s: every field the server always sends is read', (name, schema) => {
    const mine = keysOf(schema);
    expect((s(name).required ?? []).filter((k) => !mine.includes(k))).toEqual([]);
    // and nothing is expected that the server does not know
    expect(mine.filter((k) => !Object.keys(s(name).properties ?? {}).includes(k))).toEqual([]);
  });

  // beatplan_back fe1d5d7 (P11-B201); a server before it has neither the route nor the shape
  it.skipIf(!schemas.SavedViewShareRoles)('SavedViewShareRoles: the roles for sharing, with id and name', () => {
    expect(s('SavedViewShareRoles').required).toEqual(keysOf(shareRolesSchema));
    expect(of(prop(s('SavedViewShareRoles'), 'roles').items).required).toEqual(['id', 'name']);
  });

  it('the lists the web knows are the server’s', () => {
    const field = s('BuilderField');
    expect(prop(field, 'type').enum).toEqual([...BUILDER_FIELD_TYPES]);
    expect(of(prop(field, 'operators').items).enum).toEqual([...BUILDER_OPERATORS]);
    expect(of(prop(field, 'aggregates').items).enum).toEqual([...AGGREGATE_FNS]);
    expect(prop(field, 'sensitivity').enum).toEqual([...FIELD_SENSITIVITIES]);
    const q = s('ReportQuery');
    expect(prop(of(prop(q, 'groupBy').items), 'bucket').enum).toEqual([...GROUP_BUCKETS]);
    expect(prop(prop(q, 'chart'), 'kind').enum).toEqual([...CHART_KINDS]);
    const col = of(prop(s('ReportQueryResult'), 'columns').items);
    expect((col.required ?? []).filter((k) => !keysOf(resultColumnSchema).includes(k))).toEqual([]);
  });

  it('the limits of a question are the server’s', () => {
    const q = s('ReportQuery');
    expect({
      columns: prop(q, 'columns').maxItems,
      filters: prop(q, 'filters').maxItems,
      groupBy: prop(q, 'groupBy').maxItems,
      aggregates: prop(q, 'aggregates').maxItems,
      rollups: prop(q, 'rollups').maxItems,
      rollupFilters: prop(of(prop(q, 'rollups').items), 'filters').maxItems,
      sort: prop(q, 'sort').maxItems,
      chartSeries: prop(prop(q, 'chart'), 'y').maxItems,
    }).toEqual({
      columns: BUILDER_LIMITS.columns,
      filters: BUILDER_LIMITS.filters,
      groupBy: BUILDER_LIMITS.groupBy,
      aggregates: BUILDER_LIMITS.aggregates,
      rollups: BUILDER_LIMITS.rollups,
      rollupFilters: BUILDER_LIMITS.rollupFilters,
      sort: BUILDER_LIMITS.sort,
      chartSeries: BUILDER_LIMITS.chartSeries,
    });
  });
});
