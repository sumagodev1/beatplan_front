/**
 * Phase 5 contract drift guard (PHASE5_CONTRACT.md): every hierarchy response schema of the web must
 *  1. declare exactly the properties the backend declares (beatplan_back/docs/openapi.json, Hierarchy* components),
 *  2. accept samples generated from the backend schema — once with every nullable field filled, once with nulls,
 * and every path / query parameter / request field the web sends must exist on the server. Skipped entirely when the
 * backend checkout is not next to this repo.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as S from './schemas';
import { hierarchyPositionSchema } from '@/auth/schemas';
import { SEED_PERMISSIONS } from '@/features/rbac/seed';
import { BACKDATE_PERMISSION } from './mock';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Phase 5 contract');

interface OA {
  $ref?: string;
  type?: string;
  format?: string;
  pattern?: string;
  enum?: unknown[];
  nullable?: boolean;
  allOf?: OA[];
  anyOf?: OA[];
  oneOf?: OA[];
  items?: OA;
  properties?: Record<string, OA>;
  required?: string[];
  additionalProperties?: OA | boolean;
}
type Op = { parameters?: { name: string; in: string }[]; requestBody?: { content: Record<string, { schema: OA }> } };
const doc = available
  ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> }; paths: Record<string, Record<string, Op>> })
  : { components: { schemas: {} as Record<string, OA> }, paths: {} as Record<string, Record<string, Op>> };
const all = doc.components.schemas;

function deref(s: OA): OA {
  if (s.$ref) return deref(all[s.$ref.split('/').pop()!]);
  if (s.allOf?.length === 1) return { ...deref(s.allOf[0]), nullable: s.nullable ?? deref(s.allOf[0]).nullable };
  return s;
}

const UUID = '7f1c2c50-6f0b-4d3e-9a39-2f0b6f0a1c11';
function sample(raw: OA, nulls: boolean, depth = 0): unknown {
  const s = deref(raw);
  if (nulls && s.nullable) return null;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) return sample(variants.map(deref).filter((v) => v.type !== 'null')[0] ?? {}, nulls, depth + 1);
  if (s.enum) return s.enum[0];
  switch (s.type) {
    case 'string':
      if (s.format === 'uuid') return UUID;
      if (s.pattern === '^\\d{4}-\\d{2}-\\d{2}$') return '2026-12-14';
      return '2026-12-14T10:00:00.000Z';
    case 'integer':
      return 1;
    case 'number':
      return 1.5;
    case 'boolean':
      return true;
    case 'array':
      return depth > 8 ? [] : [sample(s.items ?? {}, nulls, depth + 1)];
    default: {
      if (s.properties) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sample(v, nulls, depth + 1)]));
      if (s.additionalProperties && typeof s.additionalProperties === 'object') return { k: sample(s.additionalProperties, nulls, depth + 1) };
      return {};
    }
  }
}

/** Web schema → backend component. */
const PAIRS: [string, z.ZodType][] = [
  ['HierarchyTree', S.treeSchema],
  ['HierarchyLevel', S.levelSchema],
  ['HierarchyLevelUpdateResponse', S.levelUpdateResponseSchema],
  ['HierarchyNode', S.nodeSchema],
  ['HierarchyNodeCrumb', S.crumbSchema],
  ['HierarchyNodeDetail', S.nodeDetailSchema],
  ['HierarchyFullTree', S.fullTreeSchema],
  ['HierarchyNodeDeleted', S.nodeDeletedSchema],
  ['HierarchyAssignment', S.assignmentSchema],
  ['HierarchyTransferResult', S.transferResultSchema],
  ['HierarchyUnplacedUser', S.unplacedSchema],
  ['HierarchyLevelUsage', S.levelUsageSchema],
  ['HierarchyQuotaUsage', S.quotaUsageSchema],
  ['HierarchyQuotaViolation', S.quotaViolationSchema],
  ['HierarchyPreviewWarning', S.warningSchema],
  ['HierarchyRestructureImpact', S.impactSchema],
  ['HierarchyDiffChange', S.diffChangeSchema],
  ['HierarchyRestructurePreview', S.previewSchema],
  ['HierarchyRestructureOperation', S.restructureOperationSchema],
  ['HierarchyHistoryRow', S.historyRowSchema],
  ['HierarchyIntegrityReport', S.integritySchema],
  ['HierarchyPosition', hierarchyPositionSchema],
];

const shapeKeys = (schema: z.ZodType): string[] => {
  const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
  return Object.keys((inner as unknown as { shape?: Record<string, unknown> }).shape ?? {}).sort();
};
const present = PAIRS.filter(([n]) => Boolean(all[n]));
const missing = PAIRS.filter(([n]) => !all[n]).map(([n]) => n);

describe.skipIf(!available)('Phase 5 web ↔ backend contract (docs/openapi.json)', () => {
  it('declares every Phase 5 component the web reads', () => {
    expect(missing).toEqual([]);
  });
  it.each(present)('%s: the web schema declares exactly the server fields', (name, schema) => {
    expect(shapeKeys(schema)).toEqual(Object.keys(deref(all[name]).properties ?? {}).sort());
  });
  it.each(present)('%s: every non-nullable field the server requires is required by the web too', (name, schema) => {
    const s = deref(all[name]);
    // Nullable fields are read leniently on purpose (missing → null); the rest must not silently default.
    const required = (s.required ?? []).filter((k) => !deref(s.properties?.[k] ?? {}).nullable);
    const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
    const shape = (inner as unknown as { shape?: Record<string, z.ZodType> }).shape ?? {};
    const optional = required.filter((k) => shape[k]?.safeParse(undefined).success);
    expect(optional, `${name}: the web treats these server-required fields as optional`).toEqual([]);
  });
  it.each(present)('%s: a server sample (nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it.each(present)('%s: a server sample (nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });

  it('enums match the server (node status, diff change types, operations)', () => {
    const node = deref(all.HierarchyNode);
    expect([...(node.properties!.status.enum ?? [])].sort()).toEqual([...S.nodeStatusSchema.options].sort());
    const change = deref(all.HierarchyDiffChange);
    expect([...(change.properties!.type.enum ?? [])].sort()).toEqual([...S.diffChangeSchema.shape.type.options].sort());
    const op = deref(all.HierarchyRestructureOperation);
    expect([...(op.properties!.operation.enum ?? [])].sort()).toEqual([...S.RESTRUCTURE_OPS].sort());
    const ops = (deref(all.HierarchyRestructureRequest).oneOf ?? []).map((v) => deref(v).properties!.operation.enum![0]);
    expect([...ops].sort()).toEqual([...S.RESTRUCTURE_OPS].sort());
  });

  it('every Phase 5 path the web calls exists with its method', () => {
    const calls: [string, string][] = [
      ['get', '/admin/hierarchy/trees'],
      ['get', '/admin/hierarchy/trees/{tree}/levels'],
      ['patch', '/admin/hierarchy/trees/{tree}/levels/{id}'],
      ['get', '/admin/hierarchy/trees/{tree}/nodes'],
      ['get', '/admin/hierarchy/trees/{tree}/full'],
      ['get', '/admin/hierarchy/trees/{tree}/history'],
      ['post', '/admin/hierarchy/trees/{tree}/restructure/preview'],
      ['post', '/admin/hierarchy/trees/{tree}/restructure/apply'],
      ['post', '/admin/hierarchy/trees/{tree}/integrity-check'],
      ['get', '/admin/hierarchy/restructure-operations/{id}'],
      ['get', '/admin/hierarchy/nodes/{id}'],
      ['patch', '/admin/hierarchy/nodes/{id}'],
      ['delete', '/admin/hierarchy/nodes/{id}'],
      ['post', '/admin/hierarchy/nodes'],
      ['post', '/admin/hierarchy/nodes/{id}/move'],
      ['get', '/admin/hierarchy/nodes/{id}/descendants'],
      ['get', '/admin/hierarchy/nodes/{id}/ancestors'],
      ['get', '/admin/hierarchy/nodes/{id}/assignments'],
      ['post', '/admin/hierarchy/assignments'],
      ['post', '/admin/hierarchy/assignments/{id}/end'],
      ['post', '/admin/hierarchy/users/{id}/transfer'],
      ['get', '/admin/hierarchy/users/{id}/assignments'],
      ['get', '/admin/hierarchy/unplaced'],
      ['get', '/admin/hierarchy/quotas/usage'],
    ];
    for (const [m, path] of calls) expect(doc.paths[`/api/v1${path}`]?.[m], `${m.toUpperCase()} ${path}`).toBeTruthy();
  });

  it('query parameters the web sends exist on the server', () => {
    const params = (path: string) => (doc.paths[`/api/v1/admin/hierarchy${path}`]?.get?.parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name);
    const checks: [string, string[]][] = [
      ['/trees/{tree}/nodes', ['parentId', 'root', 'levelId', 'search', 'status', 'page', 'pageSize']],
      ['/trees/{tree}/full', ['asOf', 'levelId', 'cursor', 'limit']],
      ['/trees/{tree}/history', ['page', 'pageSize']],
      ['/nodes/{id}/descendants', ['depth', 'asOf', 'limit', 'cursor']],
      ['/nodes/{id}/ancestors', ['asOf']],
      ['/nodes/{id}/assignments', ['asOf']],
      ['/users/{id}/assignments', ['treeKey']],
      ['/unplaced', ['search', 'page', 'pageSize']],
    ];
    for (const [path, keys] of checks) for (const k of keys) expect(params(path), `${path}?${k}`).toContain(k);
  });

  it('request bodies the web builds carry only server fields', () => {
    const req = (n: string) => Object.keys(deref(all[n] ?? {}).properties ?? {});
    const checks: [string, string[]][] = [
      ['HierarchyLevelUpdateRequest', ['labels', 'settings', 'publish', 'reason', 'version']],
      ['HierarchyNodeCreateRequest', ['treeKey', 'parentId', 'code', 'name', 'reason']],
      ['HierarchyNodeUpdateRequest', ['name', 'code', 'status', 'reason', 'version']],
      ['HierarchyNodeMoveRequest', ['newParentId', 'reason', 'version']],
      ['HierarchyNodeDeleteRequest', ['reason', 'version']],
      ['HierarchyAssignmentCreateRequest', ['nodeId', 'userId', 'roleId', 'isPrimary', 'effectiveFrom', 'reason']],
      ['HierarchyAssignmentEndRequest', ['effectiveTo', 'reason', 'version']],
      ['HierarchyTransferRequest', ['treeKey', 'toNodeId', 'effectiveFrom', 'roleId', 'reason']],
    ];
    for (const [name, keys] of checks) for (const k of keys) expect(req(name), `${name}.${k}`).toContain(k);
    // Restructure bodies: each operation's fields (reason is required on preview too; previewToken on apply).
    const variants: Record<string, OA> = Object.fromEntries((deref(all.HierarchyRestructureRequest).oneOf ?? []).map((v) => [String(deref(v).properties!.operation.enum![0]), deref(v)]));
    expect(Object.keys(variants.ADD_BOTTOM_LEVEL.properties!)).toEqual(expect.arrayContaining(['operation', 'level', 'reason', 'previewToken']));
    expect(Object.keys(variants.INSERT_MIDDLE_LEVEL.properties!)).toEqual(expect.arrayContaining(['aboveLevelId', 'level', 'grouping', 'reason']));
    expect(Object.keys(variants.COLLAPSE_MIDDLE_LEVEL.properties!)).toEqual(expect.arrayContaining(['levelId', 'reason']));
    expect(Object.keys(deref(variants.REMOVE_LEVEL.properties!.reassign).properties!)).toEqual(expect.arrayContaining(['users', 'customers', 'openItems']));
    for (const v of Object.values(variants)) expect(v.required).toContain('reason');
  });

  it('review-fix contract: node create needs a reason, descendants are keyset-paged', () => {
    expect(deref(all.HierarchyNodeCreateRequest).required).toContain('reason');
    const ok = (doc.paths['/api/v1/admin/hierarchy/nodes/{id}/descendants'].get as unknown as { responses: Record<string, { content: Record<string, { schema: OA }> }> }).responses['200'];
    const env = deref(ok.content['application/json'].schema);
    expect(Object.keys(env.properties ?? {})).toEqual(expect.arrayContaining(['data', 'pagination']));
    expect(deref(env.properties!.data).type).toBe('array');
  });

  it('the back-dating permission the screens and the mock use is in the server catalogue', () => {
    expect(SEED_PERMISSIONS.map((p) => p.key)).toContain(BACKDATE_PERMISSION);
  });
});
