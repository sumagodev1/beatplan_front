/**
 * Phase 9 contract drift guard (PHASE9_CONTRACT §11): the backend lands its modules one at a time. A module counts as
 * landed once any of its components is in beatplan_back/docs/openapi.json; from then on, with zero tolerance, every
 * web schema of that module must
 *  1. declare exactly the properties the backend declares,
 *  2. not treat a server-required, non-nullable field as optional,
 *  3. accept samples generated from the backend schema (nullable fields filled, then null),
 * and every path the web calls for it must exist with its method. Modules not landed yet are listed (skipped) — the
 * in-browser mock follows §1–§10 until then.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import * as S from './schemas';
import { carryRecordSchema, exceptionRowSchema, pendingActionSchema } from '@/features/planning/schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Phase 9 contract');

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
const doc = available
  ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> }; paths: Record<string, Record<string, unknown>> })
  : { components: { schemas: {} as Record<string, OA> }, paths: {} as Record<string, Record<string, unknown>> };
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

interface Module {
  name: string;
  /** Web schema → backend component (names of PHASE9_CONTRACT §1–§10; §11 wins). */
  pairs: [string, z.ZodType][];
  /** [method, path] the web calls. */
  calls: [string, string][];
}
const MODULES: Module[] = [
  {
    name: '§11.1 files',
    pairs: [
      ['FileMeta', S.fileMetaSchema],
      ['FileDownloadTicket', S.downloadTicketSchema],
    ],
    calls: [
      ['get', '/files/{id}'],
      ['post', '/files/{id}/presign-download'],
    ],
  },
  {
    name: 'notifications',
    pairs: [
      ['NotificationItem', S.notificationItemSchema],
      ['NotificationPreferences', S.notificationPreferencesSchema],
      ['NotificationCount', S.unreadCountSchema],
      ['NotificationReadResult', S.updatedSchema],
      ['NotificationEventRow', S.adminEventSchema],
      ['NotificationTemplateRow', S.adminTemplateSchema],
      ['NotificationTemplatePreview', S.templatePreviewSchema],
      ['NotificationChannelRow', S.channelConfigSchema],
      ['NotificationTestResult', S.testSendSchema],
      ['DeliveryRow', S.deliverySchema],
    ],
    calls: [
      ['get', '/me/notifications'],
      ['get', '/me/notifications/count'],
      ['post', '/me/notifications/read'],
      ['get', '/me/notification-preferences'],
      ['put', '/me/notification-preferences'],
      ['get', '/admin/notifications/events'],
      ['patch', '/admin/notifications/events/{code}'],
      ['get', '/admin/notifications/templates'],
      ['put', '/admin/notifications/templates/{key}/{channel}/{locale}'],
      ['delete', '/admin/notifications/templates/{key}/{channel}/{locale}'],
      ['post', '/admin/notifications/templates/{key}/{channel}/{locale}/preview'],
      ['get', '/admin/notifications/channels'],
      ['patch', '/admin/notifications/channels/{channel}'],
      ['get', '/admin/notifications/deliveries'],
      ['post', '/admin/notifications/test'],
    ],
  },
  {
    name: 'attendance',
    pairs: [
      ['AttendanceRegisterRow', S.registerRowSchema],
      ['AttendanceTeamToday', S.attendanceTodaySchema],
      ['AttendanceEventRow', S.attendanceEventSchema],
      ['AttendanceRecord', S.attendanceRecordSchema],
      ['AttendanceDayDetail', S.attendanceDayDetailSchema],
      ['AttendanceCorrectionRow', S.correctionRowSchema],
      ['MyAttendance', S.myAttendanceSchema],
      ['MyAttendanceDay', S.myAttendanceDaySchema],
      ['ExportJobView', S.exportJobSchema],
    ],
    calls: [
      ['get', '/admin/attendance/register'],
      ['get', '/admin/attendance/today'],
      ['get', '/admin/attendance/days/{id}'],
      ['post', '/admin/attendance/exports'],
      ['get', '/admin/attendance/corrections'],
      ['post', '/admin/attendance/corrections'],
      ['post', '/admin/attendance/corrections/{id}/decision'],
      ['get', '/me/attendance'],
      ['get', '/me/attendance/days/{id}'],
    ],
  },
  {
    name: 'leave',
    pairs: [
      ['LeaveRequestRow', S.leaveRequestSchema],
      ['LeaveBalanceRow', S.leaveBalanceSchema],
      ['LeaveLedgerEntry', S.ledgerEntrySchema],
      ['LeaveCalendarRow', S.leaveCalendarRowSchema],
      ['LeavePreview', S.leavePreviewSchema],
      ['LeaveBalancePart', S.leaveBalancePartSchema],
      ['MobileLeave', S.myLeaveSchema],
    ],
    calls: [
      ['get', '/admin/leave/requests'],
      ['get', '/me/leave'],
      ['post', '/admin/leave/requests'],
      ['post', '/admin/leave/requests/{id}/decision'],
      ['post', '/admin/leave/requests/{id}/cancel'],
      ['get', '/admin/leave/balances'],
      ['post', '/admin/leave/balances/adjust'],
      ['get', '/admin/leave/ledger'],
      ['get', '/admin/leave/calendar'],
      ['get', '/admin/leave/preview'],
    ],
  },
  {
    name: 'tracking',
    pairs: [
      ['LivePosition', S.livePositionSchema],
      ['TrackingTimeline', S.timelineSchema],
      ['TrackingDistanceRow', S.distanceRowSchema],
      ['GeofenceEventRow', S.geofenceEventRowSchema],
      ['TrackingAlertRow', S.trackingAlertSchema],
      ['TrackingComplianceRow', S.complianceRowSchema],
      ['LocationAccessAuditRow', S.accessAuditSchema],
    ],
    calls: [
      ['get', '/admin/tracking/live'],
      ['get', '/admin/tracking/timeline'],
      ['get', '/admin/tracking/distance'],
      ['get', '/admin/tracking/geofence-events'],
      ['get', '/admin/tracking/alerts'],
      ['get', '/admin/tracking/compliance'],
      ['get', '/admin/tracking/access-audit'],
    ],
  },
  {
    name: 'visits',
    pairs: [
      ['VisitRow', S.visitRowSchema],
      ['VisitSummary', S.visitSummarySchema],
      ['VisitEventRow', S.visitEventSchema],
      ['VisitOutcomeRow', S.visitOutcomeSchema],
      ['VisitParticipantRow', S.visitParticipantSchema],
      ['VisitDetail', S.visitDetailSchema],
      ['VisitStateView', S.visitStateSchema],
    ],
    calls: [
      ['get', '/admin/visits'],
      ['get', '/admin/visits/summary'],
      ['get', '/admin/visits/{id}'],
      ['get', '/admin/visits/states'],
    ],
  },
  {
    name: 'tasks',
    pairs: [
      ['TaskRow', S.taskRowSchema],
      ['TaskDetail', S.taskDetailSchema],
      ['TaskHistoryEntry', S.taskHistorySchema],
      ['TaskEvidenceRule', S.taskEvidenceRuleSchema],
      ['TaskCreateResult', S.taskCreateResultSchema],
      ['PlanStateEntry', S.workflowStateSchema],
    ],
    calls: [
      ['get', '/admin/tasks/states'],
      ['get', '/admin/tasks'],
      ['post', '/admin/tasks'],
      ['get', '/admin/tasks/{id}'],
      ['patch', '/admin/tasks/{id}'],
      ['post', '/admin/tasks/{id}/transitions'],
      ['post', '/admin/tasks/{id}/reassign'],
      ['post', '/admin/tasks/{id}/comments'],
    ],
  },
  {
    name: 'expenses',
    pairs: [
      ['ExpenseClaimRow', S.claimRowSchema],
      ['ExpenseClaim', S.claimSchema],
      ['ExpenseClaimDetail', S.claimDetailSchema],
      ['ExpenseClaimHistoryEntry', S.claimHistorySchema],
      ['ExpenseItem', S.expenseItemSchema],
      ['ExpenseViolation', S.violationSchema],
      ['ExpensePolicyRow', S.expensePolicySchema],
      ['ExpenseExportRow', S.expenseExportRowSchema],
    ],
    calls: [
      ['get', '/admin/expense-claims/states'],
      ['get', '/admin/expense-claims'],
      ['get', '/admin/expense-claims/{id}'],
      ['post', '/admin/expense-claims/{id}/transitions'],
      ['get', '/admin/expense-policies'],
      ['post', '/admin/expense-policies'],
      ['patch', '/admin/expense-policies/{id}'],
      ['post', '/admin/expense-policies/{id}/deactivate'],
      ['post', '/admin/expense-policies/{id}/activate'],
      ['get', '/admin/expense-exports'],
      ['post', '/admin/expense-exports'],
    ],
  },
  {
    name: 'team live',
    pairs: [
      ['TeamLiveTree', S.teamLiveSchema],
      ['TeamLivePerson', S.teamPersonSchema],
    ],
    calls: [['get', '/admin/team/live']],
  },
  {
    name: 'carry-forward reassign',
    pairs: [
      ['CarryForwardRecordRow', carryRecordSchema],
      ['PendingAction', pendingActionSchema],
      ['ExceptionRow', exceptionRowSchema],
    ],
    calls: [['post', '/admin/carry-forwards/{id}/reassign']],
  },
];

const shapeOf = (schema: z.ZodType): Record<string, z.ZodType> => {
  const inner = (schema as unknown as { _def?: { getter?: () => z.ZodType } })._def?.getter?.() ?? schema;
  return (inner as unknown as { shape?: Record<string, z.ZodType> }).shape ?? {};
};
/** The options of a zod enum behind optional / nullable / default / transform wrappers (array → its element). */
function enumOf(schema: z.ZodType | undefined, el = false): string[] | null {
  let cur = schema as unknown as { _def?: Record<string, unknown> } | undefined;
  for (let i = 0; cur?._def && i < 12; i++) {
    const d = cur._def as { type?: string; innerType?: unknown; in?: unknown; element?: unknown; entries?: Record<string, string> };
    if (d.type === 'enum') return Object.values(d.entries ?? {}).map(String);
    // openCode: takes every code, and names the ones this web has words for
    const known = (cur as unknown as z.ZodType).meta?.()?.known;
    if (Array.isArray(known)) return known.map(String);
    if (d.type === 'array') {
      if (el) return null;
      cur = d.element as typeof cur;
      el = true;
      continue;
    }
    const next = d.innerType ?? d.in;
    if (!next) return null;
    cur = next as typeof cur;
  }
  return null;
}
/** The server enum of a property (array → its items). */
function serverEnumOf(raw: OA | undefined): string[] | null {
  if (!raw) return null;
  const p = deref(raw);
  // `true` only (z.literal(true), "or it is missing") is a boolean to the reader, not a list of values
  if (p.enum) return p.enum.every((v) => typeof v === 'boolean') ? null : p.enum.map(String);
  if (p.type === 'array' && p.items) {
    const it = deref(p.items);
    return it.enum ? it.enum.map(String) : null;
  }
  return null;
}
/** The zod object behind optional / nullable / transform / array wrappers, or null. */
function objectOf(schema: z.ZodType | undefined): Record<string, z.ZodType> | null {
  let cur = schema as unknown as { _def?: Record<string, unknown>; shape?: Record<string, z.ZodType> } | undefined;
  for (let i = 0; cur && i < 12; i++) {
    if (cur.shape && typeof cur.shape === 'object') return cur.shape;
    const d = (cur._def ?? {}) as { innerType?: unknown; in?: unknown; element?: unknown; getter?: () => unknown };
    const next = d.innerType ?? d.in ?? d.element ?? d.getter?.();
    if (!next) return null;
    cur = next as typeof cur;
  }
  return null;
}
/** Zero tolerance one level down and further: every nested object the web models has exactly the server's keys. */
function nestedDiffs(raw: OA, schema: z.ZodType, path: string, depth = 0): string[] {
  const s = deref(raw);
  const node = s.type === 'array' && s.items ? deref(s.items) : s;
  const props = node.properties;
  const shape = objectOf(schema);
  if (!props || !shape || depth > 4) return [];
  const out: string[] = [];
  if (depth > 0) {
    const sk = Object.keys(props).sort().join();
    const wk = Object.keys(shape).sort().join();
    if (sk !== wk) out.push(`${path}: server [${sk}] web [${wk}]`);
  }
  for (const [k, v] of Object.entries(props)) if (shape[k]) out.push(...nestedDiffs(v, shape[k], `${path}.${k}`, depth + 1));
  return out;
}
const keysOf = (name: string) => Object.keys(deref(all[name] ?? {}).properties ?? {});
const hasPath = (method: string, path: string) => Boolean(doc.paths[`/api/v1${path}`]?.[method]);
/** Landed: any component (or, for a module without components, any path) is on the server. */
const landed = (m: Module) => (m.pairs.length ? m.pairs.some(([n]) => Boolean(all[n])) : m.calls.some(([mt, p]) => hasPath(mt, p)));

/**
 * Fields added in Phase 11 that a server of before does not send: the visits pages must open there too (P11-K75), so the
 * web reads them as "not moved" / "not counted". Exactly these places; everywhere else a required field stays required.
 */
const READ_FROM_OLDER_SERVERS = new Set(['VisitRow.moved', 'VisitDetail.moved', 'VisitSummary.rejected']);
/**
 * Codes the web has words for before every server sends them (B6b, joint8): the web goes live first. Exactly these; any
 * other difference stays red, and so does a server that sends the code while the web doesn't know it.
 */
const KNOWN_BEFORE_THE_SERVER: Record<string, string[]> = { 'LocationAccessAuditRow.kind': ['FORM_ANSWER'] };

describe.skipIf(!available)('Phase 9 web ↔ backend contract (docs/openapi.json, landed modules)', () => {
  it('reports which Phase 9 modules have landed', () => {
    // Informational: a module joins the strict checks below as soon as the backend publishes it.
    expect(MODULES.map((m) => m.name).length).toBe(MODULES.length);
  });
  for (const m of MODULES) {
    describe.skipIf(!landed(m))(`${m.name}`, () => {
      it('declares every component the web reads', () => {
        expect(m.pairs.filter(([n]) => !all[n]).map(([n]) => n)).toEqual([]);
      });
      if (m.pairs.length) {
        it.each(m.pairs)('%s: the web schema declares exactly the server fields', (name, schema) => {
          expect(Object.keys(shapeOf(schema)).sort()).toEqual(keysOf(name).sort());
        });
        it.each(m.pairs)('%s: every non-nullable field the server requires is required by the web too', (name, schema) => {
          const s = deref(all[name]);
          const required = (s.required ?? []).filter((k) => !deref(s.properties?.[k] ?? {}).nullable && !(s.properties?.[k] && Object.keys(s.properties[k]).length === 0));
          const shape = shapeOf(schema);
          const lenient = new Set(['customData', 'flags', 'history']);
          expect(required.filter((k) => !lenient.has(k) && !READ_FROM_OLDER_SERVERS.has(`${name}.${k}`) && shape[k]?.safeParse(undefined).success)).toEqual([]);
        });
        it.each(m.pairs)('%s: every enum the web declares has exactly the server values (and a server enum is an enum on the web)', (name, schema) => {
          const props = deref(all[name]).properties ?? {};
          const shape = shapeOf(schema);
          const diffs: string[] = [];
          for (const [k, raw] of Object.entries(props)) {
            const server = serverEnumOf(raw);
            const early = KNOWN_BEFORE_THE_SERVER[`${name}.${k}`] ?? [];
            const web = enumOf(shape[k])?.filter((x) => !early.includes(x) || !server || server.includes(x)) ?? null;
            if (!server && !web) continue;
            if (!server || !web || [...server].sort().join() !== [...web].sort().join()) diffs.push(`${k}: server ${JSON.stringify(server)} web ${JSON.stringify(web)}`);
          }
          expect(diffs).toEqual([]);
        });
        it.each(m.pairs)('%s: nested objects (and array items) declare exactly the server fields too', (name, schema) => {
          expect(nestedDiffs(all[name], schema, name)).toEqual([]);
        });
        it.each(m.pairs)('%s: a server sample (nullable fields filled) parses', (name, schema) => {
          const r = schema.safeParse(sample(all[name], false));
          expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
        });
        it.each(m.pairs)('%s: a server sample (nullable fields null) parses', (name, schema) => {
          const r = schema.safeParse(sample(all[name], true));
          expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
        });
      }
      it('every path the web calls exists with its method', () => {
        expect(m.calls.filter(([mt, p]) => !hasPath(mt, p)).map(([mt, p]) => `${mt.toUpperCase()} ${p}`)).toEqual([]);
      });
    });
  }
  it('§11.1 file statuses match the server', () => {
    if (!all.FileMeta) return;
    expect([...(deref(deref(all.FileMeta).properties!.status).enum ?? [])].sort()).toEqual([...S.FILE_STATUSES].sort());
  });
});
