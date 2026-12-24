/**
 * Phase 11 §6 / §13.B7b (W4): the pure rules of the exports screens — which stage a job is in, its progress, what the
 * person may do with it, how often the list is asked again, and what is left of the organization's monthly rows. The
 * server stays the judge (cancel of a finished job → 409, download → EXPORT_NOT_READY / EXPORT_EXPIRED /
 * EXPORT_SCOPE_CHANGED); these rules only decide what is offered.
 *
 * "Waiting on a busy database" (BUSY) is shown only when the job says so (`waiting: 'DATABASE_BUSY'`); the web never
 * guesses it from a row count that does not move.
 */
import type { ExportJob, ExportOptions } from './schemas';

export type ExportStage = 'QUEUED' | 'RUNNING' | 'BUSY' | 'READY' | 'EXPIRED' | 'FAILED' | 'CANCELLED';

/** §13.B7b 5: ask the list again every 3 to 5 s while a job waits or runs; every 30 s otherwise (§9). */
export const POLL_ACTIVE_MS = 3_000;
export const POLL_IDLE_MS = 30_000;

const expired = (j: Pick<ExportJob, 'status' | 'expiresAt'>, now: number) => j.status === 'READY' && j.expiresAt !== null && Date.parse(j.expiresAt) <= now;
export const isActive = (j: Pick<ExportJob, 'status'>) => j.status === 'QUEUED' || j.status === 'RUNNING';

export function stageOf(j: ExportJob, now: number): ExportStage {
  if (expired(j, now)) return 'EXPIRED';
  if (isActive(j) && j.waiting === 'DATABASE_BUSY') return 'BUSY';
  return j.status;
}

export const pollDelay = (jobs: readonly Pick<ExportJob, 'status'>[]) => (jobs.some(isActive) ? POLL_ACTIVE_MS : POLL_IDLE_MS);

export interface Progress {
  /** Whole percent of the counted rows (at most 99 while not finished); null without a total. */
  pct: number | null;
  rows: number | null;
  total: number | null;
  /** The total is the database's estimate (it can be wrong both ways). */
  estimated: boolean;
}
export function progressOf(j: Pick<ExportJob, 'rows' | 'totalRows' | 'totalEstimated'>): Progress {
  const total = j.totalRows;
  const rows = j.rows;
  const pct = total && total > 0 && rows !== null ? Math.min(99, Math.floor((rows * 100) / total)) : null;
  return { pct, rows, total, estimated: j.totalEstimated };
}

export function actionsOf(j: ExportJob, now: number): { cancel: boolean; download: boolean; repeat: boolean } {
  return { cancel: isActive(j), download: j.status === 'READY' && !expired(j, now), repeat: !isActive(j) && j.canRepeat };
}

export interface Quota {
  unlimited: boolean;
  used: number;
  limit: number | null;
  left: number | null;
  /** `rows` fit into what is left (the request still decides: 409 QUOTA_EXCEEDED). */
  enough: boolean;
}
export function quotaOf(m: ExportOptions['monthlyRows'], rows: number | null): Quota {
  if (m.limit === null) return { unlimited: true, used: m.used, limit: null, left: null, enough: true };
  const left = Math.max(0, m.limit - m.used);
  return { unlimited: false, used: m.used, limit: m.limit, left, enough: rows === null || rows <= left };
}
