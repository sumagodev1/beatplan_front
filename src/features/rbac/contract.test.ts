/**
 * Phase 4 contract drift guard (PHASE4_CONTRACT.md): every RBAC response schema of the web must
 *  1. declare exactly the properties the backend declares (beatplan_back/docs/openapi.json), and
 *  2. accept samples generated from the backend schema — once with every nullable field filled, once with nulls.
 * Components the backend has not shipped yet are listed and skipped until they appear (the backend lands Phase 4 in
 * parallel). Skipped entirely when the backend checkout is not next to this repo.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as S from './schemas';
import { SEED_PERMISSIONS } from './seed';

const OPENAPI = resolve(__dirname, '../../../../beatplan_back/docs/openapi.json');
const available = existsSync(OPENAPI);
if (!available) console.warn(`[contract] SKIPPED: ${OPENAPI} not found (backend checkout missing)`);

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
const doc = available ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> }; paths: Record<string, unknown> }) : { components: { schemas: {} }, paths: {} };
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
      return s.format === 'uuid' ? UUID : '2026-12-14T10:00:00.000Z';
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
  ['PermissionItem', S.catalogueItemSchema],
  ['PermissionGroupView', S.catalogueGroupSchema],
  ['PermissionCatalogueResponse', S.catalogueSchema],
  ['AdminRoleRow', S.roleRowSchema],
  ['AdminRoleDetail', S.roleDetailSchema],
  ['RoleWriteResponse', S.roleWriteResponseSchema],
  ['RoleHistoryRow', S.roleHistoryRowSchema],
  ['RoleTemplateRow', S.roleTemplateSchema],
  ['RoleMatrix', S.roleMatrixSchema],
  ['RoleDeleteResponse', S.roleDeleteResponseSchema],
  ['AdminUserDetail', S.adminUserDetailSchema],
  ['AdminUserRolesResponse', S.userRolesResponseSchema],
  // §6 / §8 — not in openapi.json yet
  ['PolicyDocument', S.policyDocSchema],
  ['EffectivePolicy', S.effectivePolicySchema],
  ['NavigationNode', S.navNodeSchema],
];

/**
 * Fields the web reads for contract items the backend has not shipped yet (tolerated while missing from
 * openapi.json; the exact match applies again once the server declares them). Remove an entry when the backend lands it.
 */
const PENDING: Record<string, string[]> = {
  AdminRoleDetail: ['confirmedAt', 'confirmedBy'], // §3 confirmed_at/by
  RoleWriteResponse: ['confirmedAt', 'confirmedBy'],
  RoleHistoryRow: ['actor'], // §3 "snapshot + actor + reason": the actor's display name
  RoleTemplateRow: ['descriptionLabels'],
  AdminUserDetail: ['reportsToUserId', 'reportsTo'], // §5 PATCH /admin/users/:id { reportsToUserId }
  AdminUserRolesResponse: ['reportsToUserId', 'reportsTo'],
};

const shapeKeys = (schema: z.ZodType): string[] => {
  const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
  return Object.keys((inner as unknown as { shape?: Record<string, unknown> }).shape ?? {}).sort();
};
const present = PAIRS.filter(([n]) => Boolean(all[n]));
const missing = PAIRS.filter(([n]) => !all[n]).map(([n]) => n);
if (available && missing.length) console.warn(`[contract] Phase 4 components not in openapi.json yet: ${missing.join(', ')}`);

describe.skipIf(!available || present.length === 0)('Phase 4 web ↔ backend contract (docs/openapi.json)', () => {
  it.each(present)('%s: the web schema declares exactly the server fields', (name, schema) => {
    const server = Object.keys(deref(all[name]).properties ?? {}).sort();
    const pending = (PENDING[name] ?? []).filter((k) => !server.includes(k));
    expect(shapeKeys(schema).filter((k) => !pending.includes(k))).toEqual(server);
  });
  it.each(present)('%s: a server sample (nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it.each(present)('%s: a server sample (nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });

  it('role enums match the server (status, scope, channels)', () => {
    const row = deref(all.AdminRoleRow);
    expect([...(row.properties!.status.enum ?? [])].sort()).toEqual([...S.roleStatusSchema.options].sort());
    expect([...(row.properties!.dataScope.enum ?? [])].sort()).toEqual([...S.dataScopeSchema.options].sort());
    expect([...(row.properties!.calculatedChannel.enum ?? [])].sort()).toEqual([...S.roleChannelSchema.options].sort());
    const item = deref(all.PermissionItem);
    expect([...(item.properties!.channel.enum ?? [])].sort()).toEqual([...S.permissionChannelSchema.options].sort());
  });

  it('request bodies the web builds carry only server fields', () => {
    const req = (n: string) => Object.keys(deref(all[n] ?? {}).properties ?? {});
    const checks: [string, string[]][] = [
      ['RoleCreateRequest', ['key', 'name', 'description', 'dataScope', 'permissionKeys', 'reason']],
      ['RoleFromTemplateRequest', ['templateKey', 'key', 'name', 'reason']],
      ['RoleCloneRequest', ['key', 'name', 'reason']],
      ['RoleUpdateRequest', ['name', 'description', 'dataScope', 'permissionKeys', 'reason', 'version']],
      ['RoleConfirmChannelRequest', ['channel', 'reason', 'version']],
      ['RoleDeactivateRequest', ['reason', 'version', 'reassignToRoleId']],
      ['RoleVersionedReasonRequest', ['reason', 'version']],
      ['AdminUserRolesRequest', ['roleIds', 'reason', 'version']],
    ];
    for (const [name, keys] of checks) if (all[name]) for (const k of keys) expect(req(name), `${name}.${k}`).toContain(k);
  });

  it('the role key rule of the web is not looser than the server', () => {
    const key = deref(all.RoleCreateRequest ?? {}).properties?.key;
    if (!key?.pattern) return;
    const server = new RegExp(key.pattern);
    for (const k of ['AREA_MANAGER', 'A1', 'VAN_SALES_2']) expect(S.ROLE_KEY_RE.test(k) && server.test(k)).toBe(true);
    for (const k of ['area', '1ABC', 'A-B']) expect(S.ROLE_KEY_RE.test(k)).toBe(false);
  });
});

/** The mock's seed catalogue is the I.11.1 fallback; the backend seed is the source of truth (platform data). */
describe('Phase 4 seed catalogue', () => {
  it('has unique keys in domain.resource.action form', () => {
    const keys = SEED_PERMISSIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z]+(\.[a-z_]+){2}$/);
  });
});
