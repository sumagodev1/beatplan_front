/**
 * Phase 6 contract drift guard (code review M6, PHASE6_CONTRACT §11): every hand-written studio / records / approvals
 * response schema of the web
 *  1. reads only properties the backend declares (beatplan_back/docs/openapi.json) — fields still pending on the
 *     server are listed in PENDING, and
 *  2. accepts samples generated from the backend schema (nullable fields filled, then null).
 * Request bodies are typed from `components['schemas']` in api.ts (tsc checks them); this file checks the enums the
 * web filters on and the paths it calls. Skipped when the backend checkout is not next to this repo (fails in CI).
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import * as S from './schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Phase 6 contract');

interface OA {
  $ref?: string;
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  nullable?: boolean;
  allOf?: OA[];
  anyOf?: OA[];
  oneOf?: OA[];
  items?: OA;
  properties?: Record<string, OA>;
  required?: string[];
  additionalProperties?: OA | boolean;
  minItems?: number;
  minimum?: number;
}
const doc = available
  ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> }; paths: Record<string, Record<string, unknown>> })
  : { components: { schemas: {} }, paths: {} };
const all = doc.components.schemas;

function deref(s: OA): OA {
  if (s.$ref) return deref(all[s.$ref.split('/').pop()!]);
  if (s.allOf?.length === 1) return { ...deref(s.allOf[0]), nullable: s.nullable ?? deref(s.allOf[0]).nullable };
  return s;
}
const UUID = '7f1c2c50-6f0b-4d3e-9a39-2f0b6f0a1c11';
/** Components the spec leaves open (`{}` / free items) get a valid value of what the server really sends. */
const OPEN: Record<string, () => unknown> = { FormSchema: () => ({ schemaVersion: 1, fields: [{ key: 'name', type: 'text' }] }) };
/** Properties the spec leaves untyped (`{}`) — sampled from the component the server actually returns (GAPS). */
// §11.7.5: TransitionResult.record, EntityDetail.draft/published, PublishedEntity.definition, FormDetail.draft/published
// and PublishedForm.schema reference their named components now; nothing is untyped any more.
const UNTYPED: Record<string, Record<string, string>> = {};
function sample(raw: OA, nulls: boolean, depth = 0): unknown {
  const ref = raw.$ref?.split('/').pop();
  if (ref && OPEN[ref]) return nulls && raw.nullable ? null : OPEN[ref]();
  const s = deref(raw);
  if (nulls && (s.nullable || (Array.isArray(s.type) && s.type.includes('null')))) return null;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) return sample(variants.map(deref).filter((v) => v.type !== 'null')[0] ?? {}, nulls, depth + 1);
  if (s.enum) return s.enum.find((x) => x !== null) ?? null;
  const type = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type;
  switch (type) {
    case 'string':
      return s.format === 'uuid' ? UUID : s.format === 'date' ? '2026-12-16' : '2026-12-16T10:00:00.000Z';
    case 'integer':
      return Math.max(1, s.minimum ?? 1);
    case 'number':
      return 1.5;
    case 'boolean':
      return true;
    case 'array':
      return depth > 8 ? [] : [sample(s.items ?? {}, nulls, depth + 1)];
    default: {
      if (s.properties) return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sample(v, nulls, depth + 1)]));
      if (s.allOf?.length) return Object.assign({}, ...s.allOf.map((x) => sample(x, nulls, depth + 1)));
      return {};
    }
  }
}

/** Web schema → backend component (responses the screens parse). */
const PAIRS: [string, z.ZodType][] = [
  ['MasterList', S.masterListSchema],
  ['MasterValue', S.masterValueSchema],
  ['MasterListDetail', S.masterListDetailSchema],
  ['MasterImportResult', S.masterImportResultSchema],
  ['MasterOption', S.masterOptionSchema],
  ['MasterOptions', S.masterOptionsSchema],
  ['TerminologyResponse', S.terminologySchema],
  ['MeTerminologyResponse', S.meTerminologySchema],
  ['EntitySummary', S.entitySummarySchema],
  ['EntityDetail', S.entityDetailSchema],
  ['EntityPublishResult', S.publishResultSchema],
  ['WorkflowSummary', S.workflowSummarySchema],
  ['WorkflowDetail', S.workflowDetailSchema],
  ['WorkflowPublishResult', S.workflowPublishResultSchema],
  ['FormSummary', S.formSummarySchema],
  ['FormDetail', S.formDetailSchema],
  ['PublishedForm', S.publishedFormSchema],
  ['FormSubmission', S.formSubmissionSchema],
  ['ApprovalRuleSummary', S.ruleSummarySchema],
  ['ApprovalRuleDetail', S.ruleDetailSchema],
  ['ApprovalRuleTestResult', S.ruleTestResultSchema],
  ['EntityRecord', S.entityRecordSchema],
  ['EntityRelation', S.entityRelationSchema],
  ['DataJob', S.dataJobSchema],
  ['PublishedEntity', S.publishedEntitySchema],
  ['AvailableTransition', S.availableTransitionSchema],
  ['TransitionLogEntry', S.transitionLogSchema],
  ['RecordWorkflowView', S.recordWorkflowViewSchema],
  ['TransitionResult', S.transitionResultSchema],
  ['ApprovalInboxItem', S.approvalInboxItemSchema],
  ['ApprovalStepView', S.approvalStepViewSchema],
  ['ApprovalHistoryEntry', S.approvalHistorySchema],
  ['ApprovalRequestDetail', S.approvalRequestDetailSchema],
  ['ApprovalActionResult', S.approvalActionResultSchema],
  ['ApprovalBulkResult', S.bulkResultSchema],
  ['ApprovalDelegation', S.delegationSchema],
  ['ApprovalSettings', S.approvalSettingsSchema],
  ['CustomFieldsView', S.customFieldsViewSchema],
  ['ApprovalInboxCount', S.approvalInboxCountSchema],
];

/** Properties the web reads (optionally) before the server declares them. Keep empty unless a GAPS row says why. */
// §11.7.3: the inbox / request detail label fields are on the server now.
/** PHASE9_CONTRACT §9: inbox rows gain period / amount / subject (backend module pending). */
/** `positionsHidden`: declared by the server from beatplan_back f1884d9 on (GAPS "Web: fields of the server's security fixes"). */
const PENDING: Record<string, string[]> = { RecordWorkflowView: ['positionsHidden'] };

const shapeKeys = (schema: z.ZodType): string[] | null => {
  let inner: unknown = schema;
  for (let i = 0; i < 5; i++) {
    const def = (inner as { _def?: { getter?: () => unknown; schema?: unknown; innerType?: unknown; in?: unknown } })._def;
    if ((inner as { shape?: unknown }).shape) break;
    inner = def?.getter?.() ?? def?.schema ?? def?.innerType ?? def?.in ?? inner;
  }
  const shape = (inner as { shape?: Record<string, unknown> }).shape;
  return shape ? Object.keys(shape).sort() : null;
};
const present = PAIRS.filter(([n]) => Boolean(all[n]));
const missing = PAIRS.filter(([n]) => !all[n]).map(([n]) => n);

describe.skipIf(!available)('Phase 6 web ↔ backend contract (docs/openapi.json)', () => {
  it('declares every Phase 6 component the web reads', () => {
    expect(missing).toEqual([]);
  });
  it.each(present)('%s: the web reads only server fields', (name, schema) => {
    const keys = shapeKeys(schema);
    expect(keys, `${name}: not an object schema`).not.toBeNull();
    const server = Object.keys(deref(all[name]).properties ?? {});
    const extra = keys!.filter((k) => !server.includes(k) && !(PENDING[name] ?? []).includes(k));
    expect(extra).toEqual([]);
  });
  const top = (name: string, nulls: boolean) => {
    const v = sample(all[name], nulls) as Record<string, unknown>;
    for (const [k, comp] of Object.entries(UNTYPED[name] ?? {})) {
      expect(
        Object.keys(deref(all[name]).properties?.[k] ?? { x: 1 }).filter((x) => x !== 'nullable'),
        `${name}.${k} is typed now: drop it from UNTYPED`,
      ).toEqual([]);
      v[k] = OPEN[comp] ? OPEN[comp]() : sample(all[comp], nulls);
    }
    return v;
  };
  it.each(present)('%s: a server sample (nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(top(name, false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it.each(present)('%s: a server sample (nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(top(name, true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });

  it('approval enums the inbox filters on match the server', () => {
    const item = deref(all.ApprovalInboxItem);
    expect([...(deref(item.properties!.status).enum ?? [])].sort()).toEqual([...S.APPROVAL_STATUSES].sort());
    const act = deref(all.ApprovalActionRequest);
    expect([...(deref(act.properties!.action).enum ?? [])].sort()).toEqual([...S.APPROVAL_ACTIONS].sort());
  });

  it('request bodies: the fields the web sends exist and the required ones are sent', () => {
    const props = (n: string) => Object.keys(deref(all[n]).properties ?? {});
    const req = (n: string) => [...(deref(all[n]).required ?? [])].sort();
    expect(props('TransitionRequest')).toEqual(expect.arrayContaining(['transition', 'operationId', 'version', 'comment', 'evidence', 'formValues']));
    expect(req('TransitionRequest')).toEqual(['operationId', 'transition', 'version']);
    const gps = deref(deref(all.TransitionEvidence).properties!.gps);
    expect([...(gps.required ?? [])].sort()).toEqual(['accuracy', 'capturedAt', 'lat', 'lng']);
    expect(props('ApprovalActionRequest').sort()).toEqual(['action', 'comment', 'delegateToUserId', 'itemAdjustments', 'operationId', 'version']); // itemAdjustments: PHASE9 §11.8 (claims are adjusted on the claim screen)
    expect(props('ApprovalBulkRequest').sort()).toEqual(['action', 'comment', 'items']);
  });

  it('every Phase 6 path the web calls exists with its method', () => {
    const calls: [string, string][] = [
      ['get', '/entities'],
      ['get', '/entities/{key}'],
      ['get', '/entities/{key}/records'],
      ['post', '/entities/{key}/records'],
      ['get', '/entities/{key}/records/{id}'],
      ['patch', '/entities/{key}/records/{id}'],
      ['get', '/entities/{key}/records/{id}/workflow'],
      ['post', '/entities/{key}/records/{id}/transitions'],
      ['get', '/approvals/inbox'],
      ['get', '/approvals/inbox/count'],
      ['get', '/approvals/requests/{id}'],
      ['post', '/approvals/requests/{id}/actions'],
      ['post', '/approvals/bulk'],
      ['get', '/masters/{key}/values'],
      ['get', '/me/terminology'],
    ];
    for (const [m, path] of calls) expect(doc.paths[`/api/v1${path}`]?.[m], `${m.toUpperCase()} ${path}`).toBeTruthy();
  });
});
