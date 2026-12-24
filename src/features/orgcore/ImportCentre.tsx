/**
 * OA-05 Bulk import centre and the shared import wizard (PHASE7_CONTRACT §11.1 import framework): download the
 * versioned template → upload CSV / XLSX (raw body) → the server validates in the background (QUEUED → VALIDATING →
 * PREVIEW_READY, polled) → review row errors (download the error report) → commit all or only the valid rows
 * (IMPORTING → DONE). Re-import is idempotent by the kind's key column (UPDATED / UNCHANGED, never a duplicate).
 * Used for employees, customers, holidays and beats.
 */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FileSpreadsheet, History, Upload, XCircle } from 'lucide-react';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, Card, Checkbox, DataTable, Dialog, EmptyState, PageHeader, Progress, SavingFieldset, Tabs, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, usePaged } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { yearRangeOf } from '@/features/platform/errors';
import { labelOf, invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { importsApi } from './api';
import { IMPORT_BUSY, useImportJob as useJob } from './useImportJob';
import { IMPORT_KINDS, type ImportKind } from './perms';
import type { ImportJob, ImportRow } from './schemas';
import { DownloadButton, useOrgFormat, useP7 } from './ui';

/**
 * A row problem in words: `p7.import.rowError.<CODE>.<column>`, else `p7.import.rowError.<CODE>`, else the server's
 * message (§11.9.9: `{column: status, code: FORBIDDEN}` = an active ↔ inactive move without customer.record.deactivate).
 */
function rowErrorText(e: { column?: string | null; code?: string | null; message?: string | null }): string {
  // §13.B0: a date whose year is outside the server's range — the range from the server's own text.
  if (e.code === 'DATE_OUT_OF_RANGE') {
    const years = yearRangeOf(e.message);
    return years ? t('p7.import.rowError.DATE_OUT_OF_RANGE', years) : t('p11.import.dateOutOfRange');
  }
  if (e.code && e.column && hasMessage(`p7.import.rowError.${e.code}.${e.column}`)) return t(`p7.import.rowError.${e.code}.${e.column}` as MessageKey);
  if (e.code && hasMessage(`p7.import.rowError.${e.code}`)) return t(`p7.import.rowError.${e.code}` as MessageKey);
  return e.message ?? e.code ?? '—';
}

export function useKindLabel() {
  const term = useTerm();
  return (kind: string) => (kind === 'EMPLOYEE' ? term.employees : kind === 'CUSTOMER' ? term.customers : kind === 'BEAT' ? term.beats : t('p7.import.kind.HOLIDAY'));
}
const BUSY = IMPORT_BUSY;
const statusLabel = (s: string) => t(`p7.import.status.${s}` as MessageKey);
/** A failed job's `error` code in words (UI review M11); an unknown code falls back to the generic message. */
const jobError = (code: string | null) => (code && hasMessage(`p7.import.error.${code}`) ? t(`p7.import.error.${code}` as MessageKey) : t('p7.import.failed'));
const statusTone = (s: string) => (s === 'DONE' || s === 'CREATED' || s === 'VALID' ? 'green' : s === 'FAILED' || s === 'INVALID' ? 'red' : s === 'PREVIEW_READY' || s === 'UPDATED' ? 'blue' : 'neutral');

export function ImportWizard({ kind, onCompleted, testId = 'import' }: { kind: ImportKind; onCompleted?: (job: ImportJob) => void; testId?: string }) {
  const tpl = useStudioCached(`p7-import-tpl:${kind}`, () => importsApi.template(kind));
  const [file, setFile] = useState<File | null>(null);
  const [partial, setPartial] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const live = useJob(jobId);
  const job = live.job;
  const reset = () => {
    setJobId(null);
    setFile(null);
    setError(null);
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const j = await importsApi.upload(kind, file, { fileName: file.name, partial });
      setJobId(j.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  // Once per finished job (code review L12: the latest callback via a ref instead of a hand-picked dependency list).
  const onCompletedRef = useRef(onCompleted);
  const firedFor = useRef<string | null>(null);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
  });
  useEffect(() => {
    if (job?.status === 'DONE' && firedFor.current !== job.id) {
      firedFor.current = job.id;
      invalidateStudio();
      onCompletedRef.current?.(job);
    }
  }, [job]);
  return (
    <div className="space-y-4" data-testid={testId}>
      <ol className="space-y-3">
        <li className="rounded-xl border border-line p-3">
          <p className="text-[13px] font-semibold text-ink-1">{t('p7.import.step1')}</p>
          {tpl.error && !tpl.data ? (
            <ErrorState error={tpl.error} onRetry={tpl.reload} compact />
          ) : (
            <>
              <p className="mt-1 text-xs text-ink-3">
                {tpl.data ? t('p7.import.templateInfo', { version: tpl.data.version, key: tpl.data.keyColumn, max: tpl.data.maxRows.toLocaleString() }) : t('common.loading')}
              </p>
              {tpl.data && (
                <p className="mt-1 text-xs text-ink-2" data-testid={`${testId}-columns`}>
                  {tpl.data.columns.map((c) => `${labelOf(c.labels, c.key)}${c.required ? ' *' : ''}`).join(' · ')}
                </p>
              )}
              {tpl.data && <p className="mt-1 text-xs text-ink-3">{t('p7.import.updateNote', { key: tpl.data.keyColumn })}</p>}
              <DownloadButton size="sm" className="mt-2" run={() => importsApi.templateFile(kind, 'csv')} fileName={`${kind.toLowerCase()}-template.csv`} label={t('p7.import.template')} testId={`${testId}-template`} />
            </>
          )}
        </li>
        <li className="rounded-xl border border-line p-3">
          <p className="text-[13px] font-semibold text-ink-1">{t('p7.import.step2')}</p>
          {!job ? (
            <div className="mt-2 space-y-3">
              <label htmlFor={`${testId}-file`} className="block text-xs text-ink-3">
                {t('p7.import.fileHint')}
              </label>
              <SavingFieldset busy={busy} className="space-y-3">
                <input id={`${testId}-file`} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block min-h-8 text-[13px]" data-testid={`${testId}-file`} />
                <Checkbox checked={partial} onChange={setPartial} label={t('p7.import.partial')} description={t('p7.import.partialHint')} />
              </SavingFieldset>
              <Button variant="primary" size="sm" icon={Upload} disabled={!file} loading={busy} onClick={upload} data-testid={`${testId}-upload`}>
                {t('p7.import.validate')}
              </Button>
              {/* Already saved: the job was created by the first attempt; it is in the history below, loaded again. */}
              <ActionError error={error} onAlreadySaved={reset} />
            </div>
          ) : (
            <p className="mt-1 text-xs text-ink-3">{job.fileName}</p>
          )}
        </li>
      </ol>
      {live.error !== null && !job && <ErrorState error={live.error} onRetry={live.reload} compact />}
      {job && <JobPanel job={job} onChange={live.set} onRefresh={live.reload} onNew={reset} testId={testId} />}
    </div>
  );
}

export function JobPanel({ job, onChange, onRefresh, onNew, testId }: { job: ImportJob; onChange: (j: ImportJob) => void; onRefresh: () => void; onNew: () => void; testId: string }) {
  const [view, setView] = useState<'INVALID' | 'ALL'>('INVALID');
  const [cursor, setCursor] = useState<number[]>([0]);
  const [partial, setPartial] = useState(job.partial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ready = job.status === 'PREVIEW_READY';
  const working = BUSY.includes(job.status);
  const rowsKey = `${job.id}:${job.status}:${view}:${cursor[cursor.length - 1]}`;
  const rows = useStudioCached(`p7-import-rows:${rowsKey}`, () => importsApi.rows(job.id, { status: view === 'INVALID' ? (job.status === 'DONE' ? 'FAILED' : 'INVALID') : undefined, cursor: cursor[cursor.length - 1], limit: 50 }), !working);
  const commit = async () => {
    setBusy(true);
    setError(null);
    try {
      onChange(await importsApi.commit(job.id, { partial }));
      onRefresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      onChange(await importsApi.cancel(job.id));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const cols: Column<ImportRow>[] = [
    { key: 'row', header: t('p7.import.row'), cell: (r) => <span className="font-mono text-[13px]">{r.rowNo}</span> },
    { key: 'status', header: t('p7.status'), cell: (r) => <Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge> },
    { key: 'key', header: t('p7.import.key'), cell: (r) => <span className="font-mono text-[12px]">{r.rowKey ?? '—'}</span> },
    {
      key: 'errors',
      header: t('p7.import.problems'),
      sortable: false,
      cell: (r) =>
        r.errors.length ? (
          <ul className="space-y-0.5 text-[12px] text-red-700">
            {r.errors.map((e, i) => (
              <li key={i}>
                {e.column && <span className="font-mono">{e.column}: </span>}
                {rowErrorText(e)}
              </li>
            ))}
          </ul>
        ) : (
          '—'
        ),
    },
  ];
  const problems = job.invalidRows + job.failedCount;
  return (
    <section data-testid={`${testId}-job`} data-status={job.status} aria-label={t('p7.import.step3')} className="rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <FileSpreadsheet size={16} aria-hidden className="text-brand-700" />
        <h3 className="mr-auto text-[15px] font-semibold text-ink-1">{t('p7.import.step3')}</h3>
        <Badge tone={statusTone(job.status)} data-testid={`${testId}-status`}>
          {statusLabel(job.status)}
        </Badge>
      </div>
      {working && (
        <div className="mt-3" role="status" aria-live="polite">
          <Progress value={job.totalRows ? Math.round((job.processedRows / job.totalRows) * 100) : 0} label={t('p7.import.progress', { done: job.processedRows, total: job.totalRows })} />
        </div>
      )}
      {!working && (
        <p className="mt-2 text-sm text-ink-2" data-testid={`${testId}-counts`}>
          {job.status === 'DONE'
            ? t('p7.import.result', { created: job.createdCount, updated: job.updatedCount, unchanged: job.unchangedCount, failed: job.failedCount })
            : t('p7.import.counts', { total: job.totalRows, valid: job.validRows, invalid: job.invalidRows })}
        </p>
      )}
      {job.committedBy && (
        <p className="mt-1 text-xs text-ink-3" data-testid={`${testId}-committed-by`}>
          {t('p7.import.committedBy', { name: job.committedBy.name || '—' })}
        </p>
      )}
      {job.status === 'FAILED' && <Callout tone="danger" className="mt-2">{job.error === 'INVALID_ROWS' ? t('p7.import.failedInvalid') : jobError(job.error)}</Callout>}
      {!working && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Tabs
              size="sm"
              value={view}
              onChange={(v) => {
                setView(v);
                setCursor([0]);
              }}
              items={[
                { key: 'INVALID', label: t('p7.import.onlyProblems'), count: problems },
                { key: 'ALL', label: t('p7.import.allRows'), count: job.totalRows },
              ]}
            />
            {problems > 0 && (
              <DownloadButton size="sm" variant="ghost" className="ml-auto" run={() => importsApi.errorReport(job.id)} fileName={`${job.kind.toLowerCase()}-errors.csv`} label={t('p7.import.errorReport')} testId={`${testId}-errors`} />
            )}
          </div>
          <div className="mt-2">
            {rows.error && !rows.data ? (
              <ErrorState error={rows.error} onRetry={rows.reload} compact />
            ) : !rows.data ? (
              <LoadingState />
            ) : rows.data.rows.length === 0 ? (
              <EmptyState compact title={view === 'INVALID' ? t('p7.import.noProblems') : t('p7.import.noRows')} />
            ) : (
              <>
                <DataTable rows={rows.data.rows} columns={cols} rowKey={(r) => String(r.rowNo)} pageSize={100} />
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="xs" variant="ghost" disabled={cursor.length < 2} onClick={() => setCursor((c) => c.slice(0, -1))}>
                    {t('p7.prev')}
                  </Button>
                  <Button size="xs" variant="ghost" disabled={!rows.data.hasMore} onClick={() => setCursor((c) => [...c, rows.data!.nextCursor ?? 0])}>
                    {t('p7.next')}
                  </Button>
                </div>
              </>
            )}
          </div>
        </>
      )}
      {ready && (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          {job.invalidRows > 0 && <Checkbox checked={partial} onChange={setPartial} label={t('p7.import.partialCommit', { n: job.validRows })} description={t('p7.import.partialCommitHint')} />}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={Upload} loading={busy} disabled={job.validRows === 0 || (!partial && job.invalidRows > 0)} onClick={commit} data-testid={`${testId}-commit`}>
              {t('p7.import.commit', { n: partial ? job.validRows : job.totalRows })}
            </Button>
            <Button variant="ghost" icon={XCircle} disabled={busy} onClick={cancel} data-testid={`${testId}-cancel`}>
              {t('p7.import.cancel')}
            </Button>
          </div>
        </div>
      )}
      <ActionError
        error={error}
        onAlreadySaved={() => {
          setError(null);
          onRefresh();
        }}
      />
      {['DONE', 'FAILED', 'CANCELLED'].includes(job.status) && (
        <Button size="sm" variant="ghost" className="mt-3" onClick={onNew} data-testid={`${testId}-again`}>
          {t('p7.import.another')}
        </Button>
      )}
    </section>
  );
}

/** A past job opened from the history (UI review M10): its rows and errors, and commit / cancel while it waits. */
function HistoryJob({ id, onClose }: { id: string; onClose: () => void }) {
  const live = useJob(id);
  return (
    <Dialog open onClose={onClose} title={live.job?.fileName ?? t('p7.import.step3')} size="xl">
      {live.error !== null && !live.job ? <ErrorState error={live.error} onRetry={live.reload} compact /> : !live.job ? <LoadingState /> : <JobPanel job={live.job} onChange={live.set} onRefresh={live.reload} onNew={onClose} testId="p7-import-history-job" />}
    </Dialog>
  );
}

export function ImportHistory({ kind }: { kind?: ImportKind }) {
  const kindLabel = useKindLabel();
  const fmt = useOrgFormat();
  const [open, setOpen] = useState<string | null>(null);
  const list = usePaged((pg) => importsApi.list({ kind, page: pg, pageSize: 20 }), [kind, open]);
  const cols: Column<ImportJob>[] = [
    { key: 'when', header: t('p7.import.when'), cell: (j) => fmt.dateTime(j.createdAt) },
    { key: 'kind', header: t('p7.import.kind'), cell: (j) => kindLabel(j.kind) },
    { key: 'file', header: t('p7.import.file'), cell: (j) => <span className="break-all">{j.fileName}</span> },
    { key: 'by', header: t('p7.import.by'), cell: (j) => j.createdBy.name || '—', hideBelow: 'md' },
    { key: 'status', header: t('p7.status'), cell: (j) => <Badge tone={statusTone(j.status)}>{statusLabel(j.status)}</Badge> },
    { key: 'counts', header: t('p7.import.rows'), cell: (j) => t('p7.import.short', { created: j.createdCount, updated: j.updatedCount, failed: j.invalidRows + j.failedCount }), hideBelow: 'md' },
    {
      key: 'open',
      header: '',
      sortable: false,
      cell: (j) => (
        <Button size="xs" variant="ghost" onClick={() => setOpen(j.id)} aria-label={`${t('p7.import.open')}: ${j.fileName}`} data-testid="p7-import-history-open">
          {t('p7.import.open')}
        </Button>
      ),
    },
  ];
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <LoadingState />;
  if (!list.data.rows.length) return <EmptyState compact icon={History} title={t('p7.import.noHistory')} />;
  return (
    <div data-testid="p7-import-history">
      <DataTable rows={list.data.rows} columns={cols} rowKey={(j) => j.id} pageSize={100} sortMode="none" onRowClick={(j) => setOpen(j.id)} />
      {open && <HistoryJob id={open} onClose={() => setOpen(null)} />}
      <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
    </div>
  );
}

/** OA-05: one tab per import kind the caller may run, then the history of their imports. */
export default function ImportCentrePage() {
  const p = useP7();
  const kindLabel = useKindLabel();
  const allowed = IMPORT_KINDS.filter((k) => (k === 'EMPLOYEE' ? p.employeeImport : k === 'CUSTOMER' ? p.customerImport : k === 'HOLIDAY' ? p.calendarManage : p.beatManage));
  // UI review H3: the tab is in the URL (`?kind=CUSTOMER`), so "Bulk import" on a list opens that list's importer.
  const [params, setParams] = useSearchParams();
  const asked = params.get('kind');
  const kind: ImportKind | 'HISTORY' = asked === 'HISTORY' || (allowed as string[]).includes(asked ?? '') ? (asked as ImportKind | 'HISTORY') : (allowed[0] ?? 'HISTORY');
  const setKind = (k: ImportKind | 'HISTORY') => setParams((p) => {
    const next = new URLSearchParams(p);
    next.set('kind', k);
    return next;
  }, { replace: true });
  if (!allowed.length) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'employee.record.import' } }} />;
  return (
    <>
      <PageHeader icon={Upload} title={t('p7.import.title')} description={t('p7.import.subtitle')} />
      <Tabs className="mb-4" value={kind} onChange={(k) => setKind(k)} items={[...allowed.map((k) => ({ key: k as ImportKind | 'HISTORY', label: kindLabel(k) })), { key: 'HISTORY', label: t('p7.import.history'), icon: History }]} />
      {kind === 'HISTORY' ? (
        <Card>
          <ImportHistory />
        </Card>
      ) : (
        <Card>
          <ImportWizard key={kind} kind={kind} testId="p7-import" onCompleted={(j) => toast.success(t('p7.import.doneToast', { created: j.createdCount, updated: j.updatedCount }))} />
        </Card>
      )}
    </>
  );
}
