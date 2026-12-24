/**
 * Readers and calls for the backend's Phase 8 review additions (PHASE8_CONTRACT §11.9, final): the transactional plan
 * edit, the plan workflow states, the owner's planning policy, the exception actions the caller may take now, exception
 * counts and the caller's share of a target. All shapes are the core schemas (./schemas, contract-tested); nothing here
 * guesses or falls back to an older server.
 */
import { tenantAuth } from '@/auth';
import {
  EXCEPTION_ACTIONS,
  EXCEPTION_KINDS,
  exceptionCountsSchema,
  planDetailWebSchema,
  type ExceptionAction,
  type ExceptionActionOption,
  type ExceptionKind,
  type ExceptionRow,
  type PlanDetailWeb,
  type PlanImpact,
  type PlanItemInput,
  type PlanItemPatch,
  type TargetDetail,
} from './schemas';
import { z } from 'zod';

/* ---------------- the owner's planning policy ---------------- */
export type ImpactPolicy = { allowDuplicateVisits: boolean | null; maxVisitsPerDay: number | null; carryForwardEscalateAfter: number | null };
/** The plan owner's effective policy from a PlanImpact (all null while the impact is loading). */
export function impactPolicyOf(impact: Pick<PlanImpact, 'policy'> | null | undefined): ImpactPolicy {
  const p = impact?.policy;
  return { allowDuplicateVisits: p?.allowDuplicateVisits ?? null, maxVisitsPerDay: p?.maxVisitsPerDay ?? null, carryForwardEscalateAfter: p?.carryForwardEscalateAfter ?? null };
}

/* ---------------- exception actions ---------------- */
const isAction = (a: string): a is ExceptionAction => (EXCEPTION_ACTIONS as readonly string[]).includes(a);
/** What the caller may do on an exception now (server `availableActions`; empty when not OPEN or approval pending). */
export function allowedExceptionActions(row: Pick<ExceptionRow, 'availableActions'> | null | undefined): ExceptionAction[] {
  return (row?.availableActions ?? []).map((o) => o.action).filter(isAction);
}
/** The server's option for one action of an exception (labels and what it needs), or null. */
export function exceptionActionOption(row: Pick<ExceptionRow, 'availableActions'> | null | undefined, action: string): ExceptionActionOption | null {
  return row?.availableActions.find((o) => o.action === action) ?? null;
}
/** Actions every selected row allows (bulk): the intersection of their `availableActions`. */
export function commonExceptionActions(rows: Pick<ExceptionRow, 'availableActions'>[]): ExceptionAction[] {
  if (!rows.length) return [];
  const [first, ...rest] = rows.map(allowedExceptionActions);
  return first.filter((a) => rest.every((l) => l.includes(a)));
}
/** What an action needs, as the server's option says (every row of a bulk action: any row that needs it). */
export function actionNeeds(options: (ExceptionActionOption | null)[]): { date: boolean; user: boolean; reason: boolean } {
  const o = options.filter((x): x is ExceptionActionOption => Boolean(x));
  return { date: o.some((x) => x.dateRequired), user: o.some((x) => x.userRequired), reason: o.some((x) => x.reasonRequired) };
}
/** `planning.carryForwardEscalateAfter` from the first source that has a policy (0 = never), else null. */
export function escalateAfterOf(...sources: ({ policy?: { carryForwardEscalateAfter: number } | null } | null | undefined)[]): number | null {
  for (const src of sources) {
    const x = src?.policy?.carryForwardEscalateAfter;
    if (typeof x === 'number' && x >= 0) return x;
  }
  return null;
}

/* ---------------- transactional plan edit ---------------- */
export interface PlanEditBody {
  version: number;
  reason: string;
  remove: string[];
  /** Patches of kept items (a move carries the new `date`). */
  update: { id: string; patch: PlanItemPatch }[];
  /** New items with their day. */
  add: PlanItemInput[];
  /** The full visit order of each changed day: kept item ids and `add:<index into add>` for new ones. */
  sequences: { date: string; itemIds: string[] }[];
}
/** Saves a direct edit in one transaction: `POST /admin/plans/:id/edit` (Idempotency-Key per attempt). */
export async function savePlanEdit(plan: Pick<PlanDetailWeb, 'id'>, body: PlanEditBody, key: string): Promise<PlanDetailWeb> {
  const r = await tenantAuth.client.post(`/admin/plans/${encodeURIComponent(plan.id)}/edit`, body, { schema: planDetailWebSchema, headers: { 'Idempotency-Key': key } });
  return r.data;
}

/* ---------------- plan workflow states (filters, tones, danger) ---------------- */
export const wfStateLiteSchema = z.object({ code: z.string(), labels: z.record(z.string(), z.string()), category: z.string(), initial: z.boolean(), terminal: z.boolean(), version: z.number() }).loose();
export type WfStateLite = { code: string; labels: Record<string, string | null | undefined>; category: string; initial?: boolean; terminal?: boolean };
/** States of the organization's published `plan` workflow (and older versions still in use): `GET /admin/plans/states`. */
export async function planWorkflowStates(): Promise<WfStateLite[]> {
  const r = await tenantAuth.client.get('/admin/plans/states', { schema: z.array(wfStateLiteSchema) });
  const seen = new Set<string>();
  return r.data.filter((x) => !seen.has(x.code) && Boolean(seen.add(x.code))).map((x) => ({ code: x.code, labels: x.labels, category: x.category, initial: x.initial, terminal: x.terminal }));
}

/* ---------------- exception counts ---------------- */
/** Exceptions per kind, escalated and mine, in my scope (one call; `status` defaults to OPEN on the server). */
export async function openExceptionCounts(): Promise<{ byKind: Record<ExceptionKind, number>; mine: number; escalated: number; total: number }> {
  const r = await tenantAuth.client.get('/admin/exceptions/counts', { schema: exceptionCountsSchema, query: { status: 'OPEN' } });
  return { byKind: Object.fromEntries(EXCEPTION_KINDS.map((k) => [k, r.data.byKind[k] ?? 0])) as Record<ExceptionKind, number>, mine: r.data.mine, escalated: r.data.escalated, total: r.data.total };
}

/* ---------------- targets: the caller's share ---------------- */
/** Where a target opens for the caller: their share's allocation (`myShare`), or null (the whole target). */
export function targetAnchorOf(target: Pick<TargetDetail, 'myShare' | 'allocations'>): string | null {
  const a = target.myShare?.allocationId ?? null;
  return a && target.allocations.some((x) => x.id === a) ? a : null;
}
