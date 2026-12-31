/**
 * Phase 11 §6 / §13.B7b (W4): the pure rules of the exports screens — which stage a job is in, its progress, what the
 * person may do with it, how often the list is asked again, and what is left of the organization's monthly rows. The
 * server stays the judge (cancel of a finished job → 409, download → EXPORT_NOT_READY / EXPORT_EXPIRED /
 * EXPORT_SCOPE_CHANGED); these rules only decide what is offered.
 *
 * "Waiting on a busy database" (BUSY, `waiting: 'DATABASE_BUSY'`) and "the figures are still being prepared" (BUILDING,
 * `waiting: 'REPORT_BUILDING'`; the server makes the file again every few minutes and gives up after 12 hours) are shown
 * only when the job says so; the web never guesses it from a row count that does not move.
 */
import { EXPORT_FORMATS, EXPORT_STATUSES, type ExportFormat, type ExportJob, type ExportList, type ExportOptions, type ExportStatus } from './schemas';

/** UNKNOWN: a state this web does not know yet; the job stays in the list, nothing is offered for it. */
export type ExportStage = 'UNKNOWN' | 'QUEUED' | 'RUNNING' | 'BUSY' | 'BUILDING' | 'READY' | 'EXPIRED' | 'FAILED' | 'CANCELLED';

/** §13.B7b 5: ask the list again every 3 to 5 s while a job waits or runs; every 30 s otherwise (§9). */
export const POLL_ACTIVE_MS = 3_000;
export const POLL_IDLE_MS = 30_000;

const expired = (j: Pick<ExportJob, 'status' | 'expiresAt'>, now: number) => j.status === 'READY' && j.expiresAt !== null && Date.parse(j.expiresAt) <= now;
export const isActive = (j: Pick<ExportJob, 'status'>) => j.status === 'QUEUED' || j.status === 'RUNNING';

const isStatus = (s: string): s is ExportStatus => (EXPORT_STATUSES as readonly string[]).includes(s);
/** The formats of the options that this web can offer (a later one is not offered until it is known here). */
export const knownFormats = (list: ExportOptions['formats']) => list.filter((f): f is typeof f & { format: ExportFormat } => (EXPORT_FORMATS as readonly string[]).includes(f.format));

export function stageOf(j: ExportJob, now: number): ExportStage {
  if (expired(j, now)) return 'EXPIRED';
  if (isActive(j) && j.waiting === 'DATABASE_BUSY') return 'BUSY';
  if (isActive(j) && j.waiting === 'REPORT_BUILDING') return 'BUILDING';
  return isStatus(j.status) ? j.status : 'UNKNOWN';
}

export const pollDelay = (jobs: readonly Pick<ExportJob, 'status'>[]) => (jobs.some(isActive) ? POLL_ACTIVE_MS : POLL_IDLE_MS);

export interface Progress {
  /** Whole percent of the counted rows (at most 99 while not finished); null without a total (0 = not counted yet). */
  pct: number | null;
  rows: number;
  total: number;
  /** The total is the database's estimate (it can be wrong both ways). */
  estimated: boolean;
}
export function progressOf(j: Pick<ExportJob, 'rows' | 'totalRows' | 'totalEstimated'>): Progress {
  const total = j.totalRows;
  const rows = j.rows;
  const pct = total > 0 ? Math.min(99, Math.floor((rows * 100) / total)) : null;
  return { pct, rows, total, estimated: j.totalEstimated };
}

export function actionsOf(j: ExportJob, now: number): { cancel: boolean; download: boolean; repeat: boolean } {
  return { cancel: isActive(j), download: j.status === 'READY' && !expired(j, now), repeat: isStatus(j.status) && !isActive(j) && j.canRepeat };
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

/**
 * The most rows a list's direct download sends. Contract §13.B7b 3: "the direct route still works up to 100 000 rows"
 * (server `EXPORT_MAX`, src/customers/customers.service.ts). Used only for people who cannot start a background export:
 * no answer they get names it yet (the options route refuses them), so it is this one named figure until the server
 * sends it (GAPS, P11-W57). Above `syncMaxRows` the others get a background export instead.
 */
export const DIRECT_ROUTE_MAX_ROWS: Record<ExportList, number> = { CUSTOMERS: 100_000 };

/** The permissions behind a list's rows: seeing them and exporting them (the export covers rows the person has both for). */
export const LIST_RIGHTS: Record<ExportList, { view: string; export: string }> = {
  CUSTOMERS: { view: 'customer.record.view', export: 'customer.record.export' },
};
