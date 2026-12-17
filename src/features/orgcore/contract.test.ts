/**
 * Phase 7 contract drift guard (PHASE7_CONTRACT §11.3–§11.6): every web schema of the transfer / exit wizards,
 * territory boundaries, geofences, the organization profile, customers and beats must
 *  1. declare exactly the properties the backend declares (beatplan_back/docs/openapi.json),
 *  2. not treat a server-required, non-nullable field as optional,
 *  3. accept samples generated from the backend schema — once with every nullable field filled, once with nulls,
 * and every path, query parameter and request field the web sends must exist on the server. `OPENAPI_SPEC` points the
 * test at another copy of the document (e.g. the backend's last committed one). Skipped when no backend is checked out.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import * as S from './schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Phase 7 contract');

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
  // §11.3
  ['EmployeeDependents', S.employeeDependentsSchema],
  ['EmployeeDependent', S.employeeDependentSchema],
  ['EmployeeMoveResult', S.employeeMoveResultSchema],
  ['EmployeeHistoryEntry', S.employeeHistoryEntrySchema],
  ['EmployeeAsOf', S.employeeAsOfSchema],
  // §11.4
  ['TerritoryBoundary', S.territoryBoundarySchema],
  ['BoundaryDeleted', S.boundaryDeletedSchema],
  ['BoundarySaveResult', S.boundarySaveResultSchema],
  ['BoundaryImportResult', S.boundaryImportResultSchema],
  ['LocateResult', S.locateResultSchema],
  ['GeoBBox', S.geoBBoxSchema],
  ['AreaGeometry', S.geometrySchema],
  ['Geofence', S.geofenceSchema],
  ['OrgProfile', S.orgProfileSchema],
  // §11.5
  ['CustomerRow', S.customerRowSchema],
  ['CustomerDetail', S.customerDetailSchema],
  ['CustomerContact', S.contactSchema],
  ['Customer360', S.customer360Schema],
  ['CustomerAssignmentEntry', S.customerAssignmentEntrySchema],
  ['CustomerHistoryEntry', S.customerHistoryEntrySchema],
  ['CustomerImpact', S.customerImpactSchema],
  ['CustomerStatusResult', S.customerStatusResultSchema],
  ['CustomerNote', S.customerNoteSchema],
  ['OrgModules', S.orgModulesSchema],
  ['OrgModule', S.orgModuleSchema],
  ['OrgNextCodes', S.orgNextCodesSchema],
  ['CustomerReassignPreview', S.reassignPreviewSchema],
  ['CustomerReassignResult', S.bulkResultSchema],
  ['DuplicateCandidate', S.duplicateCandidateSchema],
  ['DuplicateCheckResult', S.duplicateCheckResultSchema],
  ['DuplicateReview', S.duplicateReviewSchema],
  // §11.6
  ['BeatRow', S.beatRowSchema],
  ['BeatAssignee', S.beatAssigneeSchema],
  ['BeatCustomer', S.beatCustomerSchema],
  ['BeatHistoryEntry', S.beatHistoryEntrySchema],
  ['BeatDetail', S.beatDetailSchema],
  ['BeatImpact', S.beatImpactSchema],
];

const shapeOf = (schema: z.ZodType): Record<string, z.ZodType> => {
  const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
  return (inner as unknown as { shape?: Record<string, z.ZodType> }).shape ?? {};
};
const present = PAIRS.filter(([n]) => Boolean(all[n]));
const missing = PAIRS.filter(([n]) => !all[n]).map(([n]) => n);
const keysOf = (name: string) => Object.keys(deref(all[name] ?? {}).properties ?? {});
const params = (method: string, path: string) => (doc.paths[`/api/v1${path}`]?.[method]?.parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name);

describe.skipIf(!available)('Phase 7 web ↔ backend contract, modules 3–6 (docs/openapi.json)', () => {
  it('declares every Phase 7 component the web reads', () => {
    expect(missing).toEqual([]);
  });
  it.each(present)('%s: the web schema declares exactly the server fields', (name, schema) => {
    expect(Object.keys(shapeOf(schema)).sort()).toEqual(keysOf(name).sort());
  });
  it.each(present)('%s: every non-nullable field the server requires is required by the web too', (name, schema) => {
    const s = deref(all[name]);
    const required = (s.required ?? []).filter((k) => !deref(s.properties?.[k] ?? {}).nullable && !(s.properties?.[k] && Object.keys(s.properties[k]).length === 0));
    const shape = shapeOf(schema);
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

  it('enums match the server (reassignment modes, dependent groups, weekdays, boundary sources, geofence shapes)', () => {
    expect([...(deref(all.ReassignMode).enum ?? [])].sort()).toEqual([...S.REASSIGN_MODES].sort());
    expect(deref(all.DependentGroup).enum).toEqual(expect.arrayContaining(['customers', 'visits', 'records', 'beats']));
    expect(deref(deref(all.BeatRow).properties!.preferredDays).items?.enum).toEqual([...S.WEEKDAYS]);
    expect([...(deref(deref(all.TerritoryBoundary).properties!.source).enum ?? [])].sort()).toEqual([...S.BOUNDARY_SOURCES].sort());
    expect([...(deref(deref(all.Geofence).properties!.shape).enum ?? [])].sort()).toEqual(['CIRCLE', 'POLYGON']);
    expect(deref(deref(all.DuplicateCandidate).properties!.matchedOn).items?.enum).toEqual([...S.MATCHED_ON]);
    const ops = (deref(all.BeatChange).oneOf ?? []).map((v) => deref(v).properties!.op.enum![0]);
    expect([...ops].sort()).toEqual(['ASSIGN', 'DEACTIVATE', 'SEQUENCE', 'UNASSIGN', 'UPDATE']);
  });

  it('§11.8.3 boundary list items: the web item schema matches the server item, geometry nullable', () => {
    const item = deref(deref(all.TerritoryBoundaryList).items ?? {});
    expect(Object.keys(shapeOf(S.territoryBoundaryListItemSchema)).sort()).toEqual(Object.keys(item.properties ?? {}).sort());
    expect(deref(item.properties!.geometry).nullable).toBe(true);
    expect(S.territoryBoundaryListItemSchema.safeParse(sample(item, true)).success).toBe(true);
    expect(S.territoryBoundaryListItemSchema.safeParse(sample(item, false)).success).toBe(true);
  });
  it('§11.9.1 role history entries match the server', () => {
    const item = deref(deref(all.EmployeeRoleHistory).items ?? {});
    expect(Object.keys(shapeOf(S.roleHistoryEntrySchema)).sort()).toEqual(Object.keys(item.properties ?? {}).sort());
    expect(S.roleHistoryEntrySchema.safeParse(sample(item, true)).success).toBe(true);
    expect(S.roleHistoryEntrySchema.safeParse(sample(item, false)).success).toBe(true);
  });
  it('L9: the geofence radius limits are the backend constant (GEOFENCE_RADIUS)', () => {
    const src = resolve(dirname(OPENAPI), '../src/geo/territory-geo.service.ts');
    if (!existsSync(src)) return;
    const m = /GEOFENCE_RADIUS\s*=\s*\{\s*min:\s*([\d_]+),\s*max:\s*([\d_]+)/.exec(readFileSync(src, 'utf8'));
    expect(m, 'GEOFENCE_RADIUS not found in the backend').not.toBeNull();
    expect({ min: Number(m![1].replace(/_/g, '')), max: Number(m![2].replace(/_/g, '')) }).toEqual(S.GEOFENCE_RADIUS_M);
  });
  it('§11.8.4 verification states parse', () => {
    const item = deref(deref(all.CustomerVerificationStates).items ?? {});
    expect(Object.keys(shapeOf(S.customerVerificationStateSchema)).sort()).toEqual(Object.keys(item.properties ?? {}).sort());
    expect(S.customerVerificationStateSchema.safeParse(sample(item, false)).success).toBe(true);
  });

  it('every path the web calls exists with its method', () => {
    const calls: [string, string][] = [
      ['get', '/admin/employees/{id}/dependents'],
      ['post', '/admin/employees/{id}/transfer/preview'],
      ['post', '/admin/employees/{id}/transfer'],
      ['post', '/admin/employees/{id}/exit/preview'],
      ['post', '/admin/employees/{id}/exit'],
      ['get', '/admin/employees/{id}/history'],
      ['get', '/admin/employees/{id}/as-of'],
      ['get', '/admin/employees/{id}/role-history'],
      ['get', '/admin/modules'],
      ['patch', '/admin/modules/{key}'],
      ['get', '/admin/org-settings/next-codes'],
      ['get', '/admin/customers/{id}/notes'],
      ['post', '/admin/customers/{id}/notes'],
      ['get', '/admin/territories/boundaries'],
      ['get', '/admin/territories/{nodeId}/boundary'],
      ['put', '/admin/territories/{nodeId}/boundary'],
      ['delete', '/admin/territories/{nodeId}/boundary'],
      ['get', '/admin/territories/{nodeId}/boundary/history'],
      ['post', '/admin/territories/boundaries/import'],
      ['get', '/admin/territories/locate'],
      ['get', '/admin/geofences'],
      ['post', '/admin/geofences'],
      ['get', '/admin/geofences/{id}'],
      ['patch', '/admin/geofences/{id}'],
      ['delete', '/admin/geofences/{id}'],
      ['get', '/admin/org-profile'],
      ['patch', '/admin/org-profile'],
      ['get', '/admin/customers'],
      ['post', '/admin/customers'],
      ['get', '/admin/customers/{id}'],
      ['patch', '/admin/customers/{id}'],
      ['get', '/admin/customers/{id}/360'],
      ['get', '/admin/customers/{id}/history'],
      ['post', '/admin/customers/{id}/deactivate/preview'],
      ['post', '/admin/customers/{id}/deactivate'],
      ['post', '/admin/customers/{id}/activate'],
      ['post', '/admin/customers/{id}/verify'],
      ['post', '/admin/customers/duplicates/check'],
      ['get', '/admin/customers/verification-states'],
      ['get', '/admin/customers/duplicates'],
      ['post', '/admin/customers/duplicates/{id}/resolve'],
      ['post', '/admin/customers/reassign/preview'],
      ['post', '/admin/customers/reassign'],
      ['get', '/admin/customers/export'],
      ['get', '/admin/beats'],
      ['post', '/admin/beats'],
      ['get', '/admin/beats/{id}'],
      ['patch', '/admin/beats/{id}'],
      ['get', '/admin/beats/{id}/history'],
      ['post', '/admin/beats/{id}/impact'],
      ['put', '/admin/beats/{id}/customers'],
      ['post', '/admin/beats/{id}/assignments'],
      ['post', '/admin/beats/{id}/assignments/{assignmentId}/end'],
    ];
    for (const [m, path] of calls) expect(doc.paths[`/api/v1${path}`]?.[m], `${m.toUpperCase()} ${path}`).toBeTruthy();
  });

  it('query parameters the web sends exist on the server (where the server declares them)', () => {
    const checks: [string, string[]][] = [
      ['/admin/employees/{id}/dependents', ['effectiveFrom']],
      ['/admin/employees/{id}/as-of', ['date']],
      ['/admin/territories/boundaries', ['rootNodeId', 'bbox', 'geometry', 'page', 'pageSize']],
      ['/admin/territories/locate', ['lat', 'lng']],
      ['/admin/geofences', ['search', 'customerId', 'territoryNodeId', 'active', 'page', 'pageSize']],
      // §11.8.4: every filter of CustomersQuery / BeatsQuery is documented.
      [
        '/admin/customers',
        ['q', 'status', 'verificationStatus', 'type', 'category', 'customerClass', 'priority', 'territoryNodeId', 'assignedUserId', 'unassigned', 'beatId', 'sort', 'page', 'pageSize'],
      ],
      ['/admin/customers/duplicates', ['status', 'customerId']],
      ['/admin/customers/export', ['format']],
      ['/admin/beats', ['q', 'active', 'territoryNodeId', 'assigneeId', 'customerId', 'page', 'pageSize']],
    ];
    for (const [path, keys] of checks) for (const k of keys) expect(params('get', path), `${path}?${k}`).toContain(k);
  });

  it('request bodies the web builds carry only server fields', () => {
    const checks: [string, string[]][] = [
      ['EmployeeTransferRequest', ['effectiveFrom', 'reporting', 'territories', 'teamId', 'calendarId', 'reassignments', 'reason']],
      ['EmployeeExitRequest', ['kind', 'lastWorkingDay', 'reassignments', 'revokeDevices', 'wipe', 'exitReasonCode', 'reason']],
      ['Reassignment', ['group', 'mode', 'toUserId']],
      ['BoundaryPutRequest', ['format', 'geometry', 'kml', 'version', 'reason']],
      ['BoundaryDeleteRequest', ['version', 'reason']],
      ['BoundaryImportRequest', ['format', 'content', 'matchBy', 'dryRun', 'reason']],
      ['GeofenceCreateRequest', ['code', 'name', 'shape', 'centerLat', 'centerLng', 'radiusM', 'geometry', 'customerId', 'territoryNodeId', 'active', 'reason']],
      ['GeofenceUpdateRequest', ['name', 'shape', 'centerLat', 'centerLng', 'radiusM', 'geometry', 'customerId', 'territoryNodeId', 'active', 'version', 'reason']],
      ['OrgProfileUpdateRequest', ['name', 'legalName', 'address', 'contactName', 'contactEmail', 'contactPhone', 'taxId', 'website', 'version', 'reason']],
      [
        'CustomerCreateRequest',
        [
          'code',
          'name',
          'type',
          'category',
          'customerClass',
          'priority',
          'visitFrequency',
          'visitEveryDays',
          'parentCustomerId',
          'territoryNodeId',
          'assignedUserId',
          'phone',
          'email',
          'taxId',
          'address',
          'addressLine2',
          'city',
          'district',
          'state',
          'pinCode',
          'lat',
          'lng',
          'locationAccuracyM',
          'contacts',
          'customData',
          'duplicateOverride',
          'reason',
          'operationId',
        ],
      ],
      ['CustomerUpdateRequest', ['name', 'type', 'contacts', 'duplicateOverride', 'version', 'reason']],
      ['CustomerStatusRequest', ['version', 'reason', 'status']],
      ['CustomerVerifyRequest', ['decision', 'reasonCode', 'comment', 'version']],
      ['DuplicateCheckRequest', ['id', 'name', 'phone', 'taxId', 'code', 'lat', 'lng']],
      ['DuplicateResolveRequest', ['resolution', 'deactivateCustomerId', 'reason']],
      ['DuplicateOverride', ['reason', 'remark', 'candidateIds']],
      ['CustomerReassignRequest', ['customerIds', 'assignedUserId', 'territoryNodeId', 'reason']],
      ['BeatCreateRequest', ['code', 'name', 'labels', 'description', 'territoryNodeId', 'preferredDays', 'frequencyCode', 'priorityCode', 'active', 'customerIds', 'reason']],
      ['BeatUpdateRequest', ['name', 'description', 'territoryNodeId', 'preferredDays', 'frequencyCode', 'priorityCode', 'active', 'version', 'reason', 'confirmImpact']],
      ['BeatCustomersRequest', ['customerIds', 'version', 'reason', 'confirmImpact']],
      ['BeatAssignRequest', ['kind', 'targetId', 'effectiveFrom', 'effectiveTo', 'version', 'reason', 'confirmImpact']],
      ['BeatUnassignRequest', ['effectiveTo', 'version', 'reason', 'confirmImpact']],
    ];
    for (const [name, keys] of checks) for (const k of keys) expect(keysOf(name), `${name}.${k}`).toContain(k);
  });
});

/**
 * Phase 7 test-engineer: modules 1–2 (organization settings, calendars, holidays, imports, employees, teams) were not
 * drift-checked. Field names must match the server exactly and real server samples must parse. (The web reads these
 * leniently — some server-required fields are optional on the web — which is safe and not asserted here.)
 */
const PAIRS_12: [string, z.ZodType][] = [
  ['OrgSettings', S.orgSettingsSchema],
  ['Calendar', S.calendarSchema],
  ['Shift', S.shiftSchema],
  ['WeeklyOff', S.weeklyOffSchema],
  ['Holiday', S.holidaySchema],
  ['EmployeeCalendarView', S.employeeCalendarSchema],
  ['ImportColumn', S.importColumnSchema],
  ['ImportTemplate', S.importTemplateSchema],
  ['ImportJob', S.importJobSchema],
  ['ImportRow', S.importRowSchema],
  ['EmployeeRow', S.employeeRowSchema],
  ['EmployeeDetail', S.employeeDetailSchema],
  ['EmployeeTerritory', S.employeeTerritorySchema],
  ['EmployeeTerritoriesView', S.employeeTerritoriesViewSchema],
  ['EmployeeTeam', S.employeeTeamSchema],
  ['ProfileCorrection', S.profileCorrectionSchema],
  ['Team', S.teamSchema],
  ['TeamMember', S.teamMemberSchema],
];

describe.skipIf(!available)('Phase 7 web ↔ backend contract, modules 1–2 (test-engineer)', () => {
  it('every component exists on the server', () => {
    expect(PAIRS_12.filter(([n]) => !all[n]).map(([n]) => n)).toEqual([]);
  });
  it.each(PAIRS_12)('%s: the web schema declares exactly the server fields', (name, schema) => {
    expect(Object.keys(shapeOf(schema)).sort()).toEqual(keysOf(name).sort());
  });
  it.each(PAIRS_12)('%s: a server sample (nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it.each(PAIRS_12)('%s: a server sample (nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it('BoundaryHistoryEntry declares exactly the server fields', () => {
    expect(Object.keys(shapeOf(S.boundaryHistoryEntrySchema)).sort()).toEqual(keysOf('BoundaryHistoryEntry').sort());
  });
  // BUG TE7-4 (open): the server writes REMOVED boundary history rows without a vertex count
  // (beatplan_back/src/geo/territory-geo.service.ts:303-312; column nullable, OpenAPI `vertexCount: integer | null`), but the
  // web schema requires a number (src/features/orgcore/schemas.ts:374). GET /admin/territories/:nodeId/boundary/history
  // is parsed as one array (api.ts:295), so once a boundary has been removed the whole history fails to load.
  // Remove `.fails` once vertexCount is nullable on the web.
  it.fails('BUG TE7-4: a REMOVED boundary history row from the server parses on the web', () => {
    const removed = {
      id: '00000000-0000-4000-8000-000000000001',
      version: 3,
      action: 'REMOVED',
      vertexCount: null,
      reason: 'Merged',
      actorUserId: null,
      at: '2026-12-17T10:00:00.000Z',
      geometry: null,
    };
    expect(deref(deref(all.BoundaryHistoryEntry).properties!.vertexCount).nullable).toBe(true);
    expect(parsesAsHistory(removed)).toBe(true);
  });
});

function parsesAsHistory(row: unknown): boolean {
  return S.boundaryHistoryEntrySchema.array().safeParse([row]).success;
}
