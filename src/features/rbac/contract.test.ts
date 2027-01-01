/**
 * Phase 4 contract drift guard (PHASE4_CONTRACT.md): every RBAC response schema of the web must
 *  1. declare exactly the properties the backend declares (beatplan_back/docs/openapi.json), and
 *  2. accept samples generated from the backend schema — once with every nullable field filled, once with nulls.
 * Every Phase 4 component is required (a missing one fails). Skipped entirely when the backend checkout is not next
 * to this repo.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as S from './schemas';
import { tenantMeSchema } from '@/auth/schemas';
import { SEED_GATES, SEED_NAV_KEYS_FOR_TEST, SEED_PERMISSIONS, SEED_POLICY_FIELDS, SEED_TEMPLATES } from './seed';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import { saveableKeys, saveChannelEffect } from './roleEdit';
import { holdsKey } from '@/lib/permKey';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Phase 4 contract');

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
  // §6 policies (field definitions as data) / §8 navigation / me
  ['OrgPolicyResponse', S.orgPolicySchema],
  ['PolicyOverrideResponse', S.policyOverrideSchema],
  ['EffectivePolicyResponse', S.effectivePolicySchema],
  ['PolicyFieldView', S.policyFieldSchema],
  ['NavigationItem', S.navNodeSchema],
  ['AdminAuditRow', S.auditRowSchema],
  ['MeResponse', tenantMeSchema],
];

/**
 * Fields the web reads (optionally) that the server's OpenAPI does not declare yet: `orgOnly` on policy field views
 * (sent by PolicyService.fields, missing from the PolicyFieldView schema — GAPS; the web falls back to the seed).
 */
const PENDING: Record<string, string[]> = { PolicyFieldView: ['orgOnly'] };

const shapeKeys = (schema: z.ZodType): string[] => {
  const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
  return Object.keys((inner as unknown as { shape?: Record<string, unknown> }).shape ?? {}).sort();
};
const present = PAIRS.filter(([n]) => Boolean(all[n]));
const missing = PAIRS.filter(([n]) => !all[n]).map(([n]) => n);

describe.skipIf(!available)('Phase 4 web ↔ backend contract (docs/openapi.json)', () => {
  it('declares every Phase 4 component the web reads', () => {
    expect(missing).toEqual([]);
    expect(Object.keys(PENDING)).toEqual(['PolicyFieldView']);
  });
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
    const field = deref(all.PolicyFieldView);
    expect([...(field.properties!.kind.enum ?? [])].sort()).toEqual([...S.policyFieldSchema.shape.kind.options].sort());
    const update = deref(all.AdminUserUpdateRequest);
    expect([...(update.properties!.status.enum ?? [])].sort()).toEqual(['ACTIVE', 'INACTIVE']);
  });

  it('every Phase 4 path the web calls exists with its method', () => {
    const paths = doc.paths as Record<string, Record<string, unknown>>;
    const calls: [string, string][] = [
      ['get', '/admin/permissions'],
      ['get', '/admin/roles'],
      ['post', '/admin/roles'],
      ['get', '/admin/roles/matrix'],
      ['get', '/admin/role-templates'],
      ['post', '/admin/roles/from-template'],
      ['get', '/admin/roles/{id}'],
      ['patch', '/admin/roles/{id}'],
      ['delete', '/admin/roles/{id}'],
      ['get', '/admin/roles/{id}/history'],
      ['post', '/admin/roles/{id}/clone'],
      ['post', '/admin/roles/{id}/confirm-channel'],
      ['post', '/admin/roles/{id}/deactivate'],
      ['post', '/admin/roles/{id}/activate'],
      ['get', '/admin/roles/{id}/policy-overrides'],
      ['put', '/admin/roles/{id}/policy-overrides'],
      ['get', '/admin/users/{id}'],
      ['patch', '/admin/users/{id}'],
      ['put', '/admin/users/{id}/roles'],
      ['get', '/admin/users/export.csv'],
      ['get', '/admin/users/{id}/policy-overrides'],
      ['put', '/admin/users/{id}/policy-overrides'],
      ['get', '/admin/users/{id}/effective-policy'],
      ['get', '/admin/policies'],
      ['put', '/admin/policies'],
      ['get', '/me/navigation'],
      ['get', '/admin/audit-logs'],
      ['get', '/admin/audit-logs/export.csv'],
    ];
    for (const [m, path] of calls) expect(paths[`/api/v1${path}`]?.[m], `${m.toUpperCase()} ${path}`).toBeTruthy();
  });

  it('query parameters the web sends exist on the server (role holders, audit filters)', () => {
    const paths = doc.paths as Record<string, { get?: { parameters?: { name: string }[] } }>;
    const params = (path: string) => (paths[`/api/v1${path}`]?.get?.parameters ?? []).map((x) => x.name);
    for (const k of ['roleId', 'status', 'search', 'page', 'pageSize']) expect(params('/admin/users'), `users.${k}`).toContain(k);
    for (const k of ['action', 'entity', 'entityId', 'actorUserId', 'from', 'to', 'page', 'pageSize']) expect(params('/admin/audit-logs'), `audit.${k}`).toContain(k);
    // The CSV export parses the same AdminAuditQuery in its handler (admin.controller auditLogExport); its OpenAPI
    // operation lists no parameters (GAPS), so only the list endpoint is checked here.
  });

  it('request bodies the web builds carry only server fields', () => {
    const req = (n: string) => Object.keys(deref(all[n] ?? {}).properties ?? {});
    const checks: [string, string[]][] = [
      ['RoleCreateRequest', ['key', 'name', 'description', 'dataScope', 'scopeMaxDepth', 'permissionKeys', 'policyPriority', 'reason']],
      ['RoleFromTemplateRequest', ['templateKey', 'key', 'name', 'reason']],
      ['RoleCloneRequest', ['key', 'name', 'reason']],
      ['RoleUpdateRequest', ['name', 'description', 'dataScope', 'scopeMaxDepth', 'permissionKeys', 'policyPriority', 'reason', 'version']],
      ['RoleConfirmChannelRequest', ['channel', 'reason', 'version']],
      ['RoleDeactivateRequest', ['reason', 'version', 'reassignToRoleId']],
      ['RoleVersionedReasonRequest', ['reason', 'version']],
      ['AdminUserRolesRequest', ['roleIds', 'reason', 'version']],
      ['AdminUserUpdateRequest', ['name', 'email', 'status', 'reportsToUserId', 'reason', 'version']],
      ['PolicyWriteRequest', ['policy', 'reason', 'version']],
    ];
    for (const [name, keys] of checks) {
      expect(all[name], name).toBeTruthy();
      for (const k of keys) expect(req(name), `${name}.${k}`).toContain(k);
    }
    // PATCH /admin/users/:id: the web always sends `version` (required by the server from the Phase 5 review on).
    expect([...(deref(all.AdminUserUpdateRequest).required ?? [])].sort()).toEqual(['reason', 'version']);
  });

  it('the role key rule of the web is not looser than the server', () => {
    const key = deref(all.RoleCreateRequest ?? {}).properties?.key;
    if (!key?.pattern) return;
    const server = new RegExp(key.pattern);
    for (const k of ['AREA_MANAGER', 'A1', 'VAN_SALES_2']) expect(S.ROLE_KEY_RE.test(k) && server.test(k)).toBe(true);
    for (const k of ['area', '1ABC', 'A-B']) expect(S.ROLE_KEY_RE.test(k)).toBe(false);
  });
});

/** The mock's seed is the backend seed (src/api/generated/rbac-seed.ts, `npm run gen:api`). */
describe('Phase 4 seed (backend platform data)', () => {
  it('has unique keys in domain.resource.action form, PLATFORM keys included', () => {
    const keys = SEED_PERMISSIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z]+(\.[a-z_]+){2}$/);
    expect(keys).toContain('customer.field.create');
    expect(SEED_PERMISSIONS.find((p) => p.key === 'customer.field.create')?.channel).toBe('MOBILE');
    expect(SEED_PERMISSIONS.filter((p) => p.channel === 'PLATFORM').map((p) => p.key)).toContain('platform.tenant.manage');
  });
  it('lists 9 tenant templates (Super Admin / Partner Admin are platform-only; Phase 6 Configurator); Field Employee is Mobile only', () => {
    expect(SEED_TEMPLATES.filter((t) => !t.platformOnly)).toHaveLength(9);
    const calc = Object.fromEntries(SEED_TEMPLATES.map((t) => [t.key, t.calculatedChannel]));
    expect(calc).toMatchObject({ FIELD_EMPLOYEE: 'MOBILE', MANAGER: 'BOTH', ORG_ADMIN: 'BOTH' });
  });
  it('has the 97 policy fields of seventeen sections (Phase 11 B6d gps.checkInDistanceLimitM; B4 insights.factsRetentionMonths; §13.B1 targets.shortfall* ×3; Phase 10 §11.1 attendance.startFieldWorkStep; Phase 9 §11.13 six future flags + notification.staleAfterHours; Phase 9 review §11.12 expense.approveAboveClaimed + task.defaultDueTime …; Phase 9 §11.6 visit.requireAttendance + productiveRule, §11.8 expense, §11.1 files, §11.3 attendance, §11.4 leave, §11.5 gps; Phase 8 planning §11.0 + §11.9 P8-S4 planning windows + §11.10 commitmentOverTarget) (tracking window, override layers) and 135 navigation items (Phase 11 §13.B1 org-exports, org-calendar-view, org-map, org-dashboards, org-kpis, mgr-calendar, mgr-map, me-calendar, phone my-figures, team-figures, calendar; Phase 10 §11.8 mgr-records; §11.1 mobile tabs team / approvals + drawer tasks, expenses, leave, records, forms, team-exceptions, team-tasks, map, permissions, settings …; Phase 9 mobile drawer notifications; §11.3 six field rows; Phase 8 planning nav §11.0; customer weakAccuracyM + maxContacts §11.9.8; Phase 7 org setup + org-modules §11.9.2)', () => {
    expect(SEED_POLICY_FIELDS).toHaveLength(97);
    expect([...new Set(SEED_POLICY_FIELDS.map((f) => f.section))]).toEqual([...S.POLICY_SECTION_KEYS]);
    expect(SEED_NAV_KEYS_FOR_TEST()).toHaveLength(135);
  });
});

/** Code review H5: the generated seed carries the gates (any-of sets), and gated mobile items resolve to them. */
describe('Phase 4 seed — gates and limits (authz-seed.json)', () => {
  it('gated navigation items take the any-of set of their gate (never an empty set)', () => {
    const gated = SERVER_SEED.navigation.filter((n) => n.gateKey);
    expect(gated.map((n) => n.key)).toEqual(expect.arrayContaining(['today', 'outlets', 'attendance']));
    for (const n of gated) {
      expect(SEED_GATES[n.gateKey!]).toBeDefined();
      expect(n.permissionKeys).toEqual(SEED_GATES[n.gateKey!]);
      expect(n.permissionKeys.length).toBeGreaterThan(0);
    }
  });
  it('every gate key exists in the catalogue (Phase 10 §11.2: `*` stands for one key segment, e.g. entity.*.view)', () => {
    const keys = SEED_PERMISSIONS.map((p) => p.key);
    const known = (k: string) => (k.includes('*') ? k.split('.').length >= 2 && /^[a-z_]+(\.(\*|[a-z_]+))+$/.test(k) : keys.includes(k));
    for (const set of Object.values(SEED_GATES)) for (const k of set) expect(known(k), k).toBe(true);
    expect(SEED_GATES['mobile.records']).toEqual(expect.arrayContaining(['entity.*.view']));
  });
  it('§11.8 manager Records item: any entity view key, module dynamic_entities; the web gate honours `*`', () => {
    const n = (SERVER_SEED.navigation as unknown as { key: string }[]).find((x) => x.key === 'mgr-records');
    expect(n).toMatchObject({ surface: 'WEB_MANAGER', parentKey: 'mgr.work', route: '/mgr/records', permissionKeys: ['entity.*.view'], moduleKey: 'dynamic_entities' });
    expect(holdsKey(new Set(['entity.asset.view']), 'entity.*.view')).toBe(true);
    expect(holdsKey(new Set(['entity.asset.create']), 'entity.*.view')).toBe(false);
    expect(holdsKey(new Set(['entity.asset.view']), 'entity.asset.view')).toBe(true);
  });
  it('device limit is the server one (max 20)', () => {
    expect(SEED_POLICY_FIELDS.find((f) => f.path === 'device.maxDevicesPerUser')?.max).toBe(20);
  });
});

/** Code review H1 / H3: what a role save sends and what it does to sign-in. */
describe('role editor rules', () => {
  const cat = new Map([
    ['a.b.c', { selectable: true }],
    ['x.y.z', { selectable: false }],
  ]);
  it('sends only selectable keys and lists the dropped ones', () => {
    expect(saveableKeys(['x.y.z', 'a.b.c', 'gone.key.now'], cat)).toEqual({ send: ['a.b.c'], dropped: ['gone.key.now', 'x.y.z'] });
  });
  it('a narrowing removes the channel at once; a widening waits for confirmation', () => {
    expect(saveChannelEffect({ confirmedChannel: 'BOTH', calculatedChannel: 'BOTH' }, 'WEB')).toEqual({ removed: ['MOBILE'], pending: [] });
    expect(saveChannelEffect({ confirmedChannel: 'WEB', calculatedChannel: 'WEB' }, 'BOTH')).toEqual({ removed: [], pending: ['MOBILE'] });
    // Existing ORG_ADMIN after fix round 2: confirmed WEB, calculated BOTH — saving the same keys changes nothing now.
    expect(saveChannelEffect({ confirmedChannel: 'WEB', calculatedChannel: 'BOTH' }, 'BOTH')).toEqual({ removed: [], pending: ['MOBILE'] });
    expect(saveChannelEffect({ confirmedChannel: 'WEB', calculatedChannel: 'BOTH' }, 'MOBILE')).toEqual({ removed: ['WEB'], pending: ['MOBILE'] });
  });
});

/**
 * Code review L8: the web parses role status, data scope and channels with strict enums (typed screens). They must be
 * exactly the server's enums, so a new server value is caught here, not as a parse failure in production.
 */
describe.skipIf(!available)('Phase 4 enums match the server', () => {
  const comps = (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, { properties: Record<string, { enum?: string[]; items?: { enum?: string[] } }> }> } }).components
    .schemas;
  const en = (c: string, p: string) => [...(comps[c].properties[p].enum ?? comps[c].properties[p].items?.enum ?? [])].sort();
  it.each([
    ['AdminRoleRow', 'status', S.roleStatusSchema.options],
    ['AdminRoleRow', 'dataScope', S.dataScopeSchema.options],
    ['AdminRoleRow', 'calculatedChannel', S.roleChannelSchema.options],
    ['AdminUserDetail', 'channels', S.loginChannelSchema.options],
    ['AdminUserDetail', 'dataScope', S.dataScopeSchema.options],
    ['PermissionItem', 'channel', S.permissionChannelSchema.options],
  ] as const)('%s.%s', (c, p, web) => {
    expect([...web].sort()).toEqual(en(c, p));
  });
});
