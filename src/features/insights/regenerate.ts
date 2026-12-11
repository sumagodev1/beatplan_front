/** Re-create CSV files for past exports from current data (exports only store metadata). */
import type { SavedReport, Terminology, Workspace } from '@/types';
import { REPORT_CATALOG } from '@/data/reports';
import { computeKpis } from '@/lib/kpi';
import { buildRows, datasetMeta, type ColumnDef } from './datasets';
import { DECORATED_COLUMNS, PRESETS, decorateRows, reportDatasetKey } from './presets';
import { toRange, rangeState } from './range';
import { downloadCsv } from './export';
import { decodeView, runQuery } from './savedView';

export function regenerateReportCsv(ws: Workspace, term: Terminology, reportId: string, scopeIds: Set<string> | null): boolean {
  const report = REPORT_CATALOG.find((r) => r.id === reportId);
  if (!report) return false;
  const preset = PRESETS[report.id];
  const key = reportDatasetKey(report);
  const meta = datasetMeta(ws, key, term);
  if (!meta) return false;
  const range = preset.snapshot ? { from: '2000-01-01', to: '2999-12-31' } : toRange(rangeState(preset.defaultRange === 'custom' ? '30d' : preset.defaultRange));
  let rows = decorateRows(report, buildRows(ws, key, { range, employeeIds: scopeIds, term }), ws);
  if (preset.rowFilter) rows = rows.filter(preset.rowFilter);
  const kpiRange = toRange(rangeState('30d'));
  let columns: ColumnDef[];
  if (preset.view) {
    rows = preset.view.build(rows, { ws, range: kpiRange, kpi: computeKpis(ws, { employeeIds: scopeIds }, kpiRange), term, currency: 'INR', employeeIds: scopeIds });
    columns = preset.view.columns;
  } else {
    const pool = [...meta.columns, ...(DECORATED_COLUMNS[report.id] ?? [])];
    columns = (preset.columns.length ? preset.columns : meta.defaultColumns).map((k) => pool.find((c) => c.key === k)).filter((c): c is ColumnDef => !!c);
  }
  downloadCsv(`${report.id} ${report.name}`, rows, columns);
  return true;
}

export function regenerateSavedViewCsv(ws: Workspace, term: Terminology, view: SavedReport, scopeIds: Set<string> | null): boolean {
  const res = runQuery(ws, term, decodeView(view), toRange(rangeState('30d')), scopeIds);
  if (!res) return false;
  downloadCsv(view.name, res.rows, res.columns);
  return true;
}
