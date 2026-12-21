/**
 * Adapters for the backend's Phase 8 review additions (PHASE8_CONTRACT §11.9, pending — the backend lands them in
 * parallel; `pnpm gen:api` runs once it is final). Each one reads the new field / calls the new endpoint and falls back
 * to the §11.1–§11.7 behaviour when an older server does not have it, so the screens work against both:
 *
 * - transactional plan edit `POST /admin/plans/:id/edit { version, reason, remove, update, add, sequences[{date, itemIds
 *   (id | "add:<index>")}] }` (one write, with the reason);
 *   older server → the per-step item calls, each with the reason, reloading and naming the applied steps on failure;
 * - `PlanImpact.policy` (`allowDuplicateVisits`, `maxVisitsPerDay`, `carryForwardEscalateAfter`);
 * - `ExceptionDetail.availableActions[{action, labels, reasonRequired, dateRequired, userRequired}]` (what the caller
 *   may do now) and `.policy.carryForwardEscalateAfter`;
 * - the published `plan` workflow states for filters `GET /admin/plans/states` (older server → Studio's workflow when
 *   readable, else the states seen on the loaded rows);
 * - open exception counts `GET /admin/exceptions/counts` (older server → one list total per kind);
 * - `TargetDetail.myShare.allocationId` (manager-anchored view; older server → the caller's primary reporting node).
 *
 * The core schemas (./schemas) stay exactly the server's §11.1–§11.7 shapes (contract test); the additive fields are
 * read here from the `loose()` objects.
 */
import { z } from 'zod';
import { ApiError } from '@/api';
import { newIdempotencyKey } from '@/api/http';
import { tenantAuth } from '@/auth';
import { workflowsApi } from '@/features/studio/api';
import { exceptionsApi, plansApi } from './api';
import { EXCEPTION_ACTIONS, EXCEPTION_KINDS, planDetailWebSchema, type ExceptionAction, type ExceptionKind, type PlanDetailWeb, type PlanImpact, type PlanItemInput, type PlanItemPatch, type TargetDetail } from './schemas';

const n = z.number();
const s = z.string();
const isMissingRoute = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405 || e.code === 'NOT_FOUND');

/* ---------------- policy on the impact / exception ---------------- */
export const impactPolicySchema = z
  .object({ allowDuplicateVisits: z.boolean().nullish(), maxVisitsPerDay: n.nullish(), carryForwardEscalateAfter: n.nullish() })
  .loose();
export type ImpactPolicy = { allowDuplicateVisits: boolean | null; maxVisitsPerDay: number | null; carryForwardEscalateAfter: number | null };
/** The server's planning policy on a PlanImpact (null fields = not sent: the preview then warns, never blocks). */
export function impactPolicyOf(impact: PlanImpact | null | undefined): ImpactPolicy {
  const raw = (impact as unknown as { policy?: unknown; allowDuplicateVisits?: unknown } | null | undefined) ?? null;
  const p = impactPolicySchema.safeParse(raw?.policy ?? {});
  const top = typeof raw?.allowDuplicateVisits === 'boolean' ? raw.allowDuplicateVisits : null;
  return {
    allowDuplicateVisits: (p.success ? p.data.allowDuplicateVisits : null) ?? top,
    maxVisitsPerDay: p.success ? (p.data.maxVisitsPerDay ?? null) : null,
    carryForwardEscalateAfter: p.success ? (p.data.carryForwardEscalateAfter ?? null) : null,
  };
}

const actionKeys = (raw: unknown): string[] | null => {
  if (!Array.isArray(raw)) return null;
  return raw.map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { action?: unknown }).action === 'string' ? (x as { action: string }).action : '')).filter(Boolean);
};
/**
 * The actions the caller may take on an exception now, as the server lists them (`allowedActions`, or `nextActions`),
 * or null when the server does not send them (older server: the screen falls back to the master `exception_action`).
 */
export function allowedExceptionActions(detail: unknown): ExceptionAction[] | null {
  const d = (detail ?? {}) as { allowedActions?: unknown; nextActions?: unknown; availableActions?: unknown };
  const keys = actionKeys(d.availableActions) ?? actionKeys(d.allowedActions) ?? actionKeys(d.nextActions);
  return keys ? keys.filter((k): k is ExceptionAction => (EXCEPTION_ACTIONS as readonly string[]).includes(k)) : null;
}
/** One of the server's `availableActions` (labels and what it needs), or null. */
export function exceptionActionOption(detail: unknown, action: string): { labels: Record<string, string>; reasonRequired?: boolean; dateRequired?: boolean; userRequired?: boolean } | null {
  const list = (detail as { availableActions?: unknown } | null | undefined)?.availableActions;
  if (!Array.isArray(list)) return null;
  const o = list.find((x) => x && typeof x === 'object' && (x as { action?: unknown }).action === action) as Record<string, unknown> | undefined;
  return o ? { labels: (o.labels ?? {}) as Record<string, string>, reasonRequired: o.reasonRequired as boolean | undefined, dateRequired: o.dateRequired as boolean | undefined, userRequired: o.userRequired as boolean | undefined } : null;
}
/** `planning.carryForwardEscalateAfter` as the server sent it on an exception / impact (0 = never), else null. */
export function escalateAfterOf(...sources: unknown[]): number | null {
  for (const src of sources) {
    const v = (src as { policy?: { carryForwardEscalateAfter?: unknown }; carryForwardEscalateAfter?: unknown } | null | undefined) ?? null;
    const x = v?.policy?.carryForwardEscalateAfter ?? v?.carryForwardEscalateAfter;
    if (typeof x === 'number' && x >= 0) return x;
  }
  return null;
}
/**
 * Default action set of an exception from the master `exception_action` (metadata `enabled`, `kinds`): the fallback
 * while the server does not list the actions. `planItemId` null = nothing to move (only CLOSE / ESCALATE-like actions
 * whose metadata allows the kind).
 */
export function masterExceptionActions(values: { code: string; metadata: unknown }[], kind: ExceptionKind, hasItem: boolean): ExceptionAction[] {
  const moves: readonly string[] = ['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL'];
  const fromMaster = values
    .filter((v) => (EXCEPTION_ACTIONS as readonly string[]).includes(v.code))
    .filter((v) => {
      const m = (v.metadata ?? {}) as { enabled?: unknown; kinds?: unknown };
      if (m.enabled === false) return false;
      if (Array.isArray(m.kinds) && !m.kinds.includes(kind)) return false;
      return hasItem || !moves.includes(v.code);
    })
    .map((v) => v.code as ExceptionAction);
  if (values.length) return fromMaster;
  // No master list on this server: the §11.4 actions (moves need the plan item).
  return EXCEPTION_ACTIONS.filter((a) => hasItem || !moves.includes(a));
}
/** What an action needs (master metadata wins over the §11.4 defaults). */
export function actionNeeds(meta: unknown, action: ExceptionAction): { date: boolean; user: boolean; reason: boolean } {
  const m = (meta ?? {}) as { dateRequired?: unknown; userRequired?: unknown; reasonRequired?: unknown };
  const def = { date: action === 'RESCHEDULE' || action === 'CARRY_FORWARD', user: action === 'REASSIGN', reason: action === 'CANCEL' || action === 'CLOSE' };
  return {
    date: typeof m.dateRequired === 'boolean' ? m.dateRequired : def.date,
    user: typeof m.userRequired === 'boolean' ? m.userRequired : def.user,
    reason: typeof m.reasonRequired === 'boolean' ? m.reasonRequired : def.reason,
  };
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
/** Steps the interim (older server) save applied before it failed — named to the user, then the plan reloads. */
export class PartialSaveError extends Error {
  constructor(
    readonly applied: ('remove' | 'update' | 'add' | 'sequence')[],
    readonly cause: unknown,
  ) {
    super('The plan was saved only in part');
    this.name = 'PartialSaveError';
  }
}
let editRoute: boolean | null = null;
/** Test hook: forget whether the server has the edit endpoint. */
export const resetEditRouteProbe = () => {
  editRoute = null;
};
/**
 * Saves a direct edit in one transaction (`POST /admin/plans/:id/edit`, Idempotency-Key per attempt). On an older
 * server (no such route) the §11.1 calls run in order (the reason goes with the added items, the only interim write
 * that takes one); a failure after the first write throws
 * PartialSaveError naming what was applied (the caller reloads), and a day whose order cannot be matched is an error,
 * never skipped.
 */
export async function savePlanEdit(plan: PlanDetailWeb, body: PlanEditBody, key: string = newIdempotencyKey()): Promise<PlanDetailWeb> {
  const order = body.sequences.map((d) => ({ date: d.date, keys: d.itemIds.map((x) => (x.startsWith('add:') ? null : x)) }));
  if (editRoute !== false) {
    try {
      const r = await tenantAuth.client.post(`/admin/plans/${encodeURIComponent(plan.id)}/edit`, body, { schema: planDetailWebSchema, headers: { 'Idempotency-Key': key } });
      editRoute = true;
      return r.data;
    } catch (e) {
      if (editRoute === true || !isMissingRoute(e)) throw e;
      // 404 on the edit route while the plan itself loads: an older server.
      try {
        await plansApi.get(plan.id);
      } catch {
        throw e;
      }
      editRoute = false;
    }
  }
  const applied: PartialSaveError['applied'] = [];
  let cur = plan;
  const reason = body.reason || undefined;
  try {
    if (body.remove.length) {
      cur = await plansApi.removeItems(plan.id, { itemIds: body.remove, version: cur.version });
      applied.push('remove');
    }
    const plain = body.update.map((u) => ({ id: u.id, patch: Object.fromEntries(Object.entries(u.patch).filter(([k]) => k !== 'sequence')) as PlanItemPatch })).filter((u) => Object.keys(u.patch).length);
    if (plain.length) {
      cur = await plansApi.updateItems(plan.id, { items: plain, version: cur.version });
      applied.push('update');
    }
    if (body.add.length) {
      cur = await plansApi.addItems(plan.id, { items: body.add, version: cur.version, ...(reason ? { reason } : {}) });
      applied.push('add');
    }
    const known = new Set(plan.items.map((i) => i.id));
    for (const day of order) {
      const fresh = cur.items.filter((i) => i.date === day.date && i.itemType === 'VISIT' && !known.has(i.id)).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      let k = 0;
      const ids = day.keys.map((id) => id ?? fresh[k++]?.id ?? null);
      const now = cur.items.filter((i) => i.date === day.date && i.itemType === 'VISIT').sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)).map((i) => i.id);
      if (ids.some((x) => !x) || ids.length !== now.length || new Set(ids).size !== ids.length || now.some((x) => !ids.includes(x)))
        throw new ApiError({ code: 'CONFLICT', status: 409, message: 'The order of a day could not be matched', details: { reason: 'SEQUENCE_MISMATCH', date: day.date } });
      if (ids.join('|') !== now.join('|')) {
        cur = await plansApi.sequence(plan.id, { date: day.date, itemIds: ids as string[], version: cur.version });
        applied.push('sequence');
      }
    }
    return cur;
  } catch (e) {
    if (applied.length) throw new PartialSaveError(applied, e);
    throw e;
  }
}

/* ---------------- plan workflow states (filters, tones, danger) ---------------- */
export const wfStateLiteSchema = z.object({ code: s, labels: z.record(z.string(), z.string().nullish()).nullish(), category: s }).loose();
export type WfStateLite = { code: string; labels: Record<string, string | null | undefined>; category: string };
const planStatesSchema = z.array(wfStateLiteSchema);
/**
 * States of the organization's published `plan` workflow: `GET /admin/plans/states` (readable with plan.record.view),
 * else Studio's workflow (studio.workflow.manage), else [] (the filter then offers the states of the rows it has seen).
 */
export async function planWorkflowStates(canStudio: boolean): Promise<WfStateLite[]> {
  try {
    const r = await tenantAuth.client.get('/admin/plans/states', { schema: planStatesSchema });
    return r.data.map((x) => ({ code: x.code, labels: x.labels ?? {}, category: x.category }));
  } catch (e) {
    if (!isMissingRoute(e)) throw e;
  }
  if (!canStudio) return [];
  const wf = await workflowsApi.get('plan');
  return (wf.published?.states ?? []).map((x) => ({ code: x.code, labels: (x.labels ?? {}) as Record<string, string>, category: x.category }));
}

/* ---------------- exception counts ---------------- */
const countsSchema = z.object({ byKind: z.record(z.string(), n), mine: n }).loose();
/** Open exceptions per kind and those I own: one call, or one list total per kind on an older server. */
let countsRoute: boolean | null = null;
/** Test hook: forget whether the server has the counts endpoint. */
export const resetCountsRouteProbe = () => {
  countsRoute = null;
};
export async function openExceptionCounts(): Promise<{ byKind: Record<ExceptionKind, number>; mine: number }> {
  if (countsRoute !== false) {
    try {
      const r = await tenantAuth.client.get('/admin/exceptions/counts', { schema: countsSchema, query: { status: 'OPEN' } });
      countsRoute = true;
      return { byKind: Object.fromEntries(EXCEPTION_KINDS.map((k) => [k, r.data.byKind[k] ?? 0])) as Record<ExceptionKind, number>, mine: r.data.mine };
    } catch (e) {
      if (countsRoute === true || !isMissingRoute(e)) throw e;
      countsRoute = false; // asked once per session: the list totals from now on
    }
  }
  const total = (q: Parameters<typeof exceptionsApi.list>[0]) => exceptionsApi.list({ ...q, status: 'OPEN', page: 1, pageSize: 1 }).then((r) => r.total ?? r.rows.length);
  const [kinds, mine] = await Promise.all([Promise.all(EXCEPTION_KINDS.map((k) => total({ kind: k }))), total({ mine: true })]);
  return { byKind: Object.fromEntries(EXCEPTION_KINDS.map((k, i) => [k, kinds[i]])) as Record<ExceptionKind, number>, mine };
}

/* ---------------- targets: the manager's anchor ---------------- */
/**
 * Where a target opens for the caller: the server's `myShare.allocationId` when sent; else the allocation at the
 * caller's primary reporting node; else null (the target itself, e.g. an Org Admin at the root).
 */
export function targetAnchorOf(target: TargetDetail, myNodeId: string | null): string | null {
  const t = target as unknown as { myShare?: { allocationId?: unknown } | null; anchorAllocationId?: unknown };
  const a = t.myShare?.allocationId ?? t.anchorAllocationId;
  if (typeof a === 'string' && target.allocations.some((x) => x.id === a)) return a;
  if (!myNodeId || target.nodeId === myNodeId) return null;
  return target.allocations.find((x) => x.nodeId === myNodeId)?.id ?? null;
}
