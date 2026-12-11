/** Report exports: CSV is a real client-side download; XLSX / PDF generation is simulated. */
import type { ExportJob } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { nowISO } from '@/lib/time';
import { downloadText, slugify, toCsv, uid } from '@/lib/utils';
import type { ColumnDef, Row } from './datasets';
import { csvValue } from './query';

export type ExportFormat = ExportJob['format'];

export function downloadCsv(name: string, rows: Row[], columns: ColumnDef[]) {
  const data = rows.map((r) => Object.fromEntries(columns.map((c) => [c.key, csvValue(r[c.key], c.type)])));
  downloadText(`${slugify(name) || 'report'}.csv`, '﻿' + toCsv(data, columns.map((c) => ({ key: c.key, label: c.label }))), 'text/csv;charset=utf-8');
}

export function runExport(opts: { name: string; format: ExportFormat; rows: Row[]; columns: ColumnDef[]; requestedBy: string }) {
  const { name, format, rows, columns, requestedBy } = opts;
  const sizeKb = Math.max(1, Math.round((rows.length * columns.length * (format === 'PDF' ? 28 : format === 'XLSX' ? 14 : 11)) / 1024));
  const id = uid('exp');
  if (format === 'CSV') {
    downloadCsv(name, rows, columns);
    mutateWs(
      (d) => {
        d.exports.unshift({ id, reportName: `${name} (CSV)`, format, requestedBy, at: nowISO(), status: 'READY', rows: rows.length, sizeKb });
      },
      { quiet: true, audit: { module: 'Reports', action: 'report.exported', target: `${name} (CSV)`, after: { rows: rows.length } } },
    );
    toast.success('CSV downloaded', `${rows.length} rows · ${name}`);
    return;
  }
  const ok = mutateWs(
    (d) => {
      d.exports.unshift({ id, reportName: `${name} (${format})`, format, requestedBy, at: nowISO(), status: 'QUEUED', rows: rows.length, sizeKb });
    },
    { audit: { module: 'Reports', action: 'report.export_requested', target: `${name} (${format})`, after: { rows: rows.length, simulated: true } } },
  );
  if (!ok) return;
  toast.info(`${format} export queued (simulated)`, 'In production a background job renders the file. This demo records the export job only — no file is generated.');
  setTimeout(() => {
    mutateWs(
      (d) => {
        const j = d.exports.find((x) => x.id === id);
        if (j) j.status = 'READY';
      },
      { quiet: true },
    );
  }, 1500);
}
