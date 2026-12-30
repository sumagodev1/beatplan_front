/**
 * Phase 8 contract drift guard (PHASE8_CONTRACT §11.0–§11.6): every web schema of planning periods, plans, plan items,
 * versions, change requests, generation / bulk results, impact, candidates, templates, recurrences, daily plans and
 * targets (rows, allocations, history, achievement), exceptions (rows, actions, carry-forward chain, bulk results),
 * absence replanning, issues and the week closure / summary must
 *  1. declare exactly the properties the backend declares (beatplan_back/docs/openapi.json),
 *  2. not treat a server-required, non-nullable field as optional,
 *  3. accept samples generated from the backend schema — once with every nullable field filled, once with nulls,
 * and every path, query parameter and request field the web sends must exist on the server.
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
requireSpecInCi(available, OPENAPI, 'Phase 8 contract');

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
  ['PlanningPeriod', S.periodSchema],
  ['WorkPlanRow', S.planRowSchema],
  ['WorkPlanDetail', S.planDetailSchema],
  ['PlanAction', S.planActionSchema],
  ['PlanItem', S.planItemSchema],
  ['PlanItemOrigin', S.planItemOriginSchema],
  ['PlanVersionEntry', S.planVersionSchema],
  ['PlanChangeRequestRow', S.changeRequestSchema],
  // §11.2
  ['GenerationSkip', S.generationSkipSchema],
  ['PlanGenerateResult', S.planBulkResultSchema],
  ['PlanBulkResult', S.planBulkResultSchema],
  ['PlanImpact', S.planImpactSchema],
  ['PlanCandidate', S.candidateSchema],
  ['PlanTemplateItem', S.templateItemSchema],
  ['PlanTemplate', S.templateSchema],
  ['PlanRecurrence', S.recurrenceSchema],
  ['DailyGenerateResult', S.dailyGenerateResultSchema],
  ['DailyPublishResult', S.dailyPublishResultSchema],
  // §11.3
  ['TargetTypeInfo', S.targetTypeSchema],
  ['TargetAchievement', S.targetAchievementSchema],
  ['TargetRow', S.targetRowSchema],
  ['TargetAllocation', S.targetAllocationSchema],
  ['TargetDetail', S.targetDetailSchema],
  ['TargetHistoryEntry', S.targetHistorySchema],
  ['AchievementResult', S.achievementResultSchema],
  // §11.4
  ['ExceptionRow', S.exceptionRowSchema],
  ['ExceptionActionEntry', S.exceptionActionEntrySchema],
  ['CarryForwardRecordRow', S.carryRecordSchema],
  ['ExceptionDetail', S.exceptionDetailSchema],
  // §11.5
  ['ReplanningEventRow', S.replanEventSchema],
  ['ReplanningEventDetail', S.replanDetailSchema],
  ['IssueSummary', S.issueRowSchema],
  ['IssueDetail', S.issueDetailSchema],
  // §11.6
  ['WeekClosureRow', S.weekClosureRowSchema],
  // §11.9 P8-B4
  ['PlanItemsMoveResult', S.planItemsMoveResultSchema],
  ['WeekSummary', S.weekSummarySchema],
];

const shapeOf = (schema: z.ZodType): Record<string, z.ZodType> => {
  const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
  return (inner as unknown as { shape?: Record<string, z.ZodType> }).shape ?? {};
};
const keysOf = (name: string) => Object.keys(deref(all[name] ?? {}).properties ?? {});
const op = (method: string, path: string) => doc.paths[`/api/v1${path}`]?.[method];
const params = (method: string, path: string) => (op(method, path)?.parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name);
const bodyKeys = (method: string, path: string) => {
  const b = op(method, path)?.requestBody?.content?.['application/json']?.schema;
  return b ? Object.keys(deref(b).properties ?? {}) : [];
};

describe.skipIf(!available)('Phase 8 web ↔ backend contract, §11.1–§11.6 (docs/openapi.json)', () => {
  it('declares every Phase 8 component the web reads', () => {
    expect(PAIRS.filter(([n]) => !all[n]).map(([n]) => n)).toEqual([]);
  });
  /**
   * Optional fields the web reads before the server branch that sends them is merged (contract §3.3, P11-B98: B4b
   * `plannedReason` and `reason` of a target's achievement). Against a server that has them they are simply its fields.
   */
  const AHEAD: Record<string, string[]> = { TargetAchievement: ['plannedReason', 'reason'] };
  it.each(PAIRS)('%s: the web schema declares exactly the server fields', (name, schema) => {
    const server = keysOf(name);
    expect(Object.keys(shapeOf(schema)).sort()).toEqual([...new Set([...server, ...(AHEAD[name] ?? [])])].sort());
    for (const k of AHEAD[name] ?? []) expect(shapeOf(schema)[k]?.safeParse(undefined).success, `${name}.${k} must stay optional until the server sends it`).toBe(true);
  });
  it.each(PAIRS)('%s: every non-nullable field the server requires is required by the web too', (name, schema) => {
    const s = deref(all[name]);
    const required = (s.required ?? []).filter((k) => !deref(s.properties?.[k] ?? {}).nullable && !(s.properties?.[k] && Object.keys(s.properties[k]).length === 0));
    const shape = shapeOf(schema);
    // Server collections the web defaults to [] / {} are fine to read leniently.
    const lenient = new Set(['customData']);
    const optional = required.filter((k) => !lenient.has(k) && shape[k]?.safeParse(undefined).success);
    expect(optional, `${name}: the web treats these server-required fields as optional`).toEqual([]);
  });
  it.each(PAIRS)('%s: a server sample (nullable fields filled) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], false));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it.each(PAIRS)('%s: a server sample (nullable fields null) parses', (name, schema) => {
    const r = schema.safeParse(sample(all[name], true));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
  });
  it('PlanImpact day rows match the server fields', () => {
    const day = deref(deref(deref(all.PlanImpact).properties!.days).items!);
    expect(Object.keys(day.properties ?? {}).sort()).toEqual(['capacity', 'date', 'overCapacity', 'planned', 'reason', 'working']);
  });
  it('the builder schema still parses a server detail', () => {
    expect(S.planDetailWebSchema.safeParse(sample(all.WorkPlanDetail, true)).success).toBe(true);
    expect(S.planDetailWebSchema.safeParse(sample(all.WorkPlanDetail, false)).success).toBe(true);
  });

  it('enums match the server (kinds, item types / sources / states, change statuses)', () => {
    const p = (c: string, f: string) => deref(deref(all[c]).properties![f]);
    expect(p('PlanningPeriod', 'kind').enum).toEqual([...S.PERIOD_KINDS]);
    expect(p('WorkPlanRow', 'kind').enum).toEqual([...S.PLAN_KINDS]);
    expect([...(p('PlanItem', 'itemType').enum ?? [])].sort()).toEqual([...S.ITEM_TYPES].sort());
    // every source the server sends has a label here; the web may already know a newer one (FOLLOW_UP, §11.9)
    expect([...(p('PlanItem', 'source').enum ?? [])].filter((x) => !(S.ITEM_SOURCES as readonly string[]).includes(String(x)))).toEqual([]);
    expect([...(p('PlanItem', 'state').enum ?? [])].sort()).toEqual([...S.ITEM_STATES].sort());
    expect([...(p('PlanChangeRequestRow', 'status').enum ?? [])].sort()).toEqual([...S.CHANGE_STATUSES].sort());
    expect([...(p('GenerationSkip', 'reason').enum ?? [])].sort()).toEqual([...S.SKIP_REASONS].sort());
    expect([...(p('PlanRecurrence', 'pattern').enum ?? [])].sort()).toEqual([...S.RECURRENCE_KINDS].sort());
    // §11.9: target status follows the published `target` workflow (a string, like plans).
    expect(p('TargetRow', 'status').enum).toBeUndefined();
    expect(p('ExceptionRow', 'kind').enum).toEqual([...S.EXCEPTION_KINDS]);
    expect(p('ExceptionRow', 'status').enum).toEqual([...S.EXCEPTION_STATUSES]);
    expect([...(p('ExceptionActionRequest', 'action').enum ?? [])].sort()).toEqual([...S.EXCEPTION_ACTIONS].sort());
    expect(p('ReplanningEventRow', 'status').enum).toEqual([...S.REPLAN_STATUSES]);
    expect(p('ReplanningTransitionRequest', 'action').enum).toEqual(['close', 'cancel']);
    expect(p('PlanItemsMoveRequest', 'action').enum).toEqual([...S.PLANNED_MOVE_ACTIONS]);
    const sug = deref(deref(deref(all.ReplanningEventDetail).properties!.suggestions).items!);
    expect([...(deref(sug.properties!.basis).enum ?? [])].sort()).toEqual([...S.SUGGESTION_BASES].sort());
    expect(p('WeekClosureRow', 'status').enum).toEqual([...S.WEEK_CLOSURE_STATUSES]);
  });

  it('every §11.1 path the web calls exists with its method', () => {
    const calls: [string, string][] = [
      ['get', '/admin/planning/periods'],
      ['post', '/admin/planning/periods/generate'],
      ['get', '/admin/plans'],
      ['post', '/admin/plans'],
      ['get', '/admin/plans/{id}'],
      ['patch', '/admin/plans/{id}'],
      ['post', '/admin/plans/{id}/items'],
      ['patch', '/admin/plans/{id}/items'],
      ['post', '/admin/plans/{id}/items/remove'],
      ['put', '/admin/plans/{id}/sequence'],
      ['post', '/admin/plans/{id}/transitions'],
      ['get', '/admin/plans/{id}/versions'],
      ['post', '/admin/plans/{id}/change-requests'],
      ['get', '/admin/plan-change-requests'],
      ['post', '/admin/plan-change-requests/{id}/decision'],
      ['post', '/admin/plan-change-requests/{id}/cancel'],
      // §11.2
      ['post', '/admin/plans/{id}/generate'],
      ['get', '/admin/plans/{id}/impact'],
      ['get', '/admin/plans/{id}/candidates'],
      ['post', '/admin/plans/{id}/copy'],
      ['post', '/admin/plans/{id}/apply-template'],
      ['get', '/admin/plan-templates'],
      ['post', '/admin/plan-templates'],
      ['patch', '/admin/plan-templates/{id}'],
      ['delete', '/admin/plan-templates/{id}'],
      ['get', '/admin/plan-recurrences'],
      ['post', '/admin/plan-recurrences'],
      ['patch', '/admin/plan-recurrences/{id}'],
      ['delete', '/admin/plan-recurrences/{id}'],
      ['post', '/admin/planning/daily/generate'],
      ['post', '/admin/planning/daily/publish'],
      // §11.3
      ['get', '/admin/targets'],
      ['post', '/admin/targets'],
      ['get', '/admin/targets/{id}'],
      ['patch', '/admin/targets/{id}'],
      ['put', '/admin/targets/{id}/allocations'],
      ['post', '/admin/targets/{id}/transitions'],
      ['get', '/admin/targets/{id}/history'],
      ['get', '/admin/targets/achievement'],
      // §11.4
      ['get', '/admin/exceptions'],
      ['get', '/admin/exceptions/{id}'],
      ['post', '/admin/exceptions/{id}/actions'],
      ['post', '/admin/exceptions/bulk-actions'],
      ['get', '/admin/carry-forwards'],
      // §11.5
      ['get', '/admin/replanning-events'],
      ['post', '/admin/replanning-events'],
      ['get', '/admin/replanning-events/{id}'],
      ['post', '/admin/replanning-events/{id}/transitions'],
      ['get', '/admin/issues'],
      ['post', '/admin/issues'],
      ['get', '/admin/issues/{id}'],
      ['post', '/admin/issues/{id}/comments'],
      ['post', '/admin/issues/{id}/transitions'],
      ['post', '/admin/issues/{id}/escalate'],
      // §11.6
      ['post', '/admin/planning/weeks/close'],
      ['get', '/admin/planning/week-closures'],
      ['get', '/admin/planning/weeks/summary'],
    ];
    for (const [m, path] of calls) expect(op(m, path), `${m.toUpperCase()} ${path}`).toBeTruthy();
  });

  it('query parameters the web sends exist on the server', () => {
    const checks: [string, string[]][] = [
      ['/admin/planning/periods', ['kind', 'from', 'to', 'status', 'containing', 'page', 'pageSize']],
      ['/admin/plans', ['kind', 'periodId', 'from', 'to', 'status', 'ownerUserId', 'nodeId', 'q', 'page', 'pageSize']],
      ['/admin/plan-change-requests', ['status', 'planId', 'page', 'pageSize']],
      ['/admin/plans/{id}/candidates', ['date', 'q', 'beatId', 'territoryNodeId', 'category', 'customerClass', 'dueOnly', 'bbox', 'polygon', 'page', 'pageSize']],
      ['/admin/plan-templates', ['ownerUserId', 'q', 'page', 'pageSize']],
      ['/admin/plan-recurrences', ['ownerUserId', 'customerId', 'active', 'page', 'pageSize']],
      ['/admin/targets', ['periodId', 'periodKind', 'date', 'nodeId', 'typeCode', 'status', 'page', 'pageSize']],
      ['/admin/targets/achievement', ['periodId', 'periodKind', 'date', 'nodeId', 'userId']],
      ['/admin/exceptions', ['kind', 'status', 'userId', 'ownerUserId', 'mine', 'from', 'to', 'replanningEventId', 'page', 'pageSize']],
      ['/admin/carry-forwards', ['userId', 'customerId', 'originItemId', 'from', 'to', 'page', 'pageSize']],
      ['/admin/replanning-events', ['status', 'userId', 'from', 'to', 'page', 'pageSize']],
      ['/admin/issues', ['status', 'typeCode', 'ownerUserId', 'raisedByUserId', 'mine', 'open', 'overdue', 'page', 'pageSize']],
      ['/admin/planning/week-closures', ['from', 'to', 'page', 'pageSize']],
      ['/admin/planning/weeks/summary', ['periodId', 'date', 'nodeId', 'userId', 'page', 'pageSize']],
    ];
    for (const [path, keys] of checks) for (const k of keys) expect(params('get', path), `${path}?${k}`).toContain(k);
    expect(params('delete', '/admin/plan-templates/{id}')).toContain('version');
    expect(params('delete', '/admin/plan-recurrences/{id}')).toContain('version');
    const share = deref(deref(deref(all.TargetAllocateRequest).properties!.allocations).items!);
    expect(Object.keys(share.properties ?? {}).sort()).toEqual(['nodeId', 'userId', 'value']);
  });

  it('request bodies the web builds carry only server fields', () => {
    const checks: [string, string, string[]][] = [
      ['post', '/admin/plans', ['kind', 'periodId', 'date', 'ownerUserId', 'nodeId', 'title', 'notes', 'items', 'generate']],
      ['patch', '/admin/plans/{id}', ['version', 'title', 'notes', 'reason']],
      ['post', '/admin/plans/{id}/items', ['version', 'items', 'reason']],
      ['patch', '/admin/plans/{id}/items', ['version', 'items']],
      ['post', '/admin/plans/{id}/items/remove', ['version', 'itemIds']],
      ['put', '/admin/plans/{id}/sequence', ['version', 'date', 'itemIds']],
      ['post', '/admin/plans/{id}/transitions', ['action', 'version', 'comment']],
      ['post', '/admin/plans/{id}/change-requests', ['version', 'reason', 'add', 'remove', 'update']],
      ['post', '/admin/plan-change-requests/{id}/decision', ['decision', 'version', 'comment']],
      ['post', '/admin/plan-change-requests/{id}/cancel', ['version', 'comment']],
      ['post', '/admin/plans/{id}/generate', ['version']],
      ['post', '/admin/plans/{id}/copy', ['version', 'sourcePlanId', 'reason']],
      ['post', '/admin/plans/{id}/apply-template', ['version', 'templateId']],
      ['post', '/admin/plan-templates', ['name', 'labels', 'ownerUserId', 'items', 'fromPlanId']],
      ['patch', '/admin/plan-templates/{id}', ['version', 'name', 'labels', 'items']],
      [
        'post',
        '/admin/plan-recurrences',
        ['ownerUserId', 'customerId', 'pattern', 'weekday', 'intervalWeeks', 'dayOfMonth', 'startDate', 'endDate', 'purposeCode', 'priorityCode', 'timeFrom', 'timeTo'],
      ],
      [
        'patch',
        '/admin/plan-recurrences/{id}',
        ['version', 'active', 'pattern', 'weekday', 'intervalWeeks', 'dayOfMonth', 'startDate', 'endDate', 'purposeCode', 'priorityCode', 'timeFrom', 'timeTo'],
      ],
      ['post', '/admin/planning/daily/generate', ['date', 'ownerUserIds']],
      ['post', '/admin/planning/daily/publish', ['date', 'planIds', 'ownerUserIds']],
      ['post', '/admin/targets', ['periodKind', 'date', 'periodId', 'nodeId', 'typeCode', 'value', 'notes']],
      ['patch', '/admin/targets/{id}', ['version', 'value', 'notes', 'reason']],
      ['put', '/admin/targets/{id}/allocations', ['version', 'parentAllocationId', 'allocations', 'reason']],
      ['post', '/admin/targets/{id}/transitions', ['action', 'version', 'comment']],
      ['post', '/admin/exceptions/{id}/actions', ['version', 'action', 'date', 'userId', 'reason', 'remark']],
      ['post', '/admin/exceptions/bulk-actions', ['items', 'action', 'date', 'userId', 'reason', 'remark']],
      ['post', '/admin/replanning-events', ['userId', 'fromDate', 'toDate', 'reason', 'remark']],
      ['post', '/admin/replanning-events/{id}/transitions', ['action', 'version', 'comment']],
      ['post', '/admin/issues', ['title', 'description', 'typeCode', 'toUserId', 'customerId', 'visitId']],
      ['post', '/admin/issues/{id}/comments', ['body']],
      ['post', '/admin/issues/{id}/transitions', ['action', 'version', 'comment']],
      ['post', '/admin/issues/{id}/escalate', ['version', 'comment']],
      ['post', '/admin/planning/weeks/close', ['periodId', 'date']],
      // §11.9 P8-B4
      ['post', '/admin/plans/{id}/items/move', ['version', 'action', 'itemIds', 'date', 'userId', 'reason', 'remark']],
    ];
    for (const [m, path, keys] of checks) for (const k of keys) expect(bodyKeys(m, path), `${m.toUpperCase()} ${path} .${k}`).toContain(k);
    const input: (keyof S.PlanItemInput)[] = [
      'itemType',
      'customerId',
      'beatId',
      'date',
      'endDate',
      'sequence',
      'timeFrom',
      'timeTo',
      'purposeCode',
      'priorityCode',
      'expectedOutcome',
      'metricCode',
      'value',
      'title',
    ];
    for (const k of input) expect(keysOf('PlanItemInput'), `PlanItemInput.${k}`).toContain(k);
    for (const k of input.filter((x) => x !== 'itemType')) expect(keysOf('PlanItemPatch'), `PlanItemPatch.${k}`).toContain(k);
  });

  it('bulk exception results carry a row or an error per item', () => {
    const r = S.bulkActionResultSchema.safeParse(sample(all.ExceptionBulkActionResult, false));
    expect(r.success).toBe(true);
    expect(S.bulkActionResultSchema.safeParse(sample(all.ExceptionBulkActionResult, true)).success).toBe(true);
    const item = deref(deref(all.ExceptionBulkActionResult).items!);
    expect(Object.keys(item.properties ?? {}).sort()).toEqual(['error', 'exception', 'id', 'ok']);
    const bulkItem = deref(deref(deref(all.ExceptionBulkActionRequest).properties!.items).items!);
    expect(Object.keys(bulkItem.properties ?? {}).sort()).toEqual(['id', 'version']);
  });

  it('week summary node / employee rows match the server fields', () => {
    const rowKeys = (f: string) => Object.keys(deref(deref(deref(all.WeekSummary).properties![f]).items!).properties ?? {}).sort();
    expect(rowKeys('nodes')).toEqual(Object.keys(S.weekNodeFiguresSchema.shape).sort());
    expect(rowKeys('employees')).toEqual(Object.keys(S.weekEmployeeFiguresSchema.shape).sort());
    expect(Object.keys(deref(deref(all.WeekSummary).properties!.totals).properties ?? {}).sort()).toEqual(Object.keys(S.weekFiguresSchema.shape).sort());
  });

  it('EXCEEDS_PARENT is a server error code the web knows', () => {
    expect(deref(deref(all.ErrorBody).properties!.code).enum).toContain('EXCEEDS_PARENT');
  });
});
