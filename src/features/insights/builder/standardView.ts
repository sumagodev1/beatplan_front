/**
 * Phase 11 §5.4 (W5): a saved view of a standard report and the address of its page. The report page keeps everything a
 * run depends on in its address, so such a view opens as that page with the view's columns, filters and order.
 */
import { periodToSearch } from '../period';
import { REPORT_PICKERS } from '../reports/useReportState';
import type { ReportRunRequest } from '../reports/schemas';
import type { Period } from '../types';
import type { StandardViewQuery } from './schemas';

export function searchOfStandardView(raw: unknown, viewId?: string): string {
  const q = (raw && typeof raw === 'object' ? raw : {}) as Partial<StandardViewQuery>;
  const { period, includeInactive, ...rest } = (q.filters ?? {}) as Record<string, unknown>;
  let s = new URLSearchParams();
  if (period && typeof period === 'object') s = periodToSearch(period as Period, s);
  if (includeInactive === true) s.set('inactive', '1');
  const pickers = new Set<string>(REPORT_PICKERS.map((p) => p.param));
  for (const [k, v] of Object.entries(rest)) {
    if (v === undefined || v === null) continue;
    s.set(pickers.has(k) ? k : `f.${k}`, Array.isArray(v) ? v.join(',') : String(v));
  }
  if (q.columns?.length) s.set('cols', q.columns.join(','));
  if (q.sort) s.set('sort', `${q.sort.key}:${q.sort.dir}`);
  if (viewId) s.set('view', viewId);
  return s.toString();
}

/** What a view of a standard report keeps of a run: columns, filters and order (no search, page or opened row). */
export const standardQueryOf = (r: ReportRunRequest): StandardViewQuery => ({ filters: r.filters, ...(r.columns ? { columns: r.columns } : {}), ...(r.sort ? { sort: r.sort } : {}) });
