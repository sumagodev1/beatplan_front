/**
 * OA-05 Bulk import centre and the shared import wizard (PHASE7_CONTRACT §11.1 import framework): download the
 * versioned template → upload CSV / XLSX (raw body) → the server validates in the background (QUEUED → VALIDATING →
 * PREVIEW_READY, polled) → review row errors (download the error report) → commit all or only the valid rows
 * (IMPORTING → DONE). Re-import is idempotent by the kind's key column (UPDATED / UNCHANGED, never a duplicate).
 * Used for employees, customers, holidays and beats.
 */
import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, History, Upload, XCircle } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, Card, Checkbox, DataTable, EmptyState, PageHeader, Progress, Tabs, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, saveDownload, usePaged } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { labelOf, invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { importsApi } from './api';
import { IMPORT_KINDS, type ImportKind } from './perms';
import type { ImportJob, ImportRow, ImportStatus } from './schemas';
import { useP7 } from './ui';

export function useKindLabel() {
  const term = useTerm();
  return (kind: string) => (kind === 'EMPLOYEE' ? term.employees : kind === 'CUSTOMER' ? term.customers : kind === 'BEAT' ? t('p7.beats.title') : t('p7.import.kind.HOLIDAY'));
}
const BUSY: readonly ImportStatus[] = ['QUEUED', 'VALIDATING', 'IMPORTING'];
const statusLabel = (s: string) => t(`p7.import.status.${s}` as MessageKey);
const statusTone = (s: string) => (s === 'DONE' || s === 'CREATED' || s === 'VALID' ? 'green' : s === 'FAILED' || s === 'INVALID' ? 'red' : s === 'PREVIEW_READY' || s === 'UPDATED' ? 'blue' : 'neutral');

/** Polls a job while the server works on it. */
function useJob(id: string | null) {
  const [job, setJob] = useState<ImportJob | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    importsApi
      .get(id)
      .then((j) => {
        if (stop) return;
        setJob(j);
        setError(null);
        if (BUSY.includes(j.status)) setTimeout(() => !stop && setTick((x) => x + 1), 400);
      })
      .catch((e) => !stop && setError(e));
    return () => {
      stop = true;
    };
  }, [id, tick]);
  return { job: id ? job : null, error, reload: () => setTick((x) => x + 1), set: setJob };
}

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
  const doneOnce = job?.status === 'DONE';
  useEffect(() => {
    if (doneOnce && job) {
      invalidateStudio();
      onCompleted?.(job);
    }
  }, [doneOnce]); // eslint-disable-line react-hooks/exhaustive-deps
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
              <Button size="sm" className="mt-2" icon={Download} onClick={async () => saveDownload(await importsApi.templateFile(kind, 'csv'), `${kind.toLowerCase()}-template.csv`)} data-testid={`${testId}-template`}>
                {t('p7.import.template')}
              </Button>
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
              <input id={`${testId}-file`} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block min-h-8 text-[13px]" data-testid={`${testId}-file`} />
              <Checkbox checked={partial} onChange={setPartial} label={t('p7.import.partial')} description={t('p7.import.partialHint')} />
              <Button variant="primary" size="sm" icon={Upload} disabled={!file} loading={busy} onClick={upload} data-testid={`${testId}-upload`}>
                {t('p7.import.validate')}
              </Button>
              <ActionError error={error} />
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

function JobPanel({ job, onChange, onRefresh, onNew, testId }: { job: ImportJob; onChange: (j: ImportJob) => void; onRefresh: () => void; onNew: () => void; testId: string }) {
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
                {e.message}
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
      {job.status === 'FAILED' && <Callout tone="danger" className="mt-2">{job.error === 'INVALID_ROWS' ? t('p7.import.failedInvalid') : (job.error ?? t('p7.import.failed'))}</Callout>}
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
              <Button size="sm" variant="ghost" icon={Download} className="ml-auto" onClick={async () => saveDownload(await importsApi.errorReport(job.id), `${job.kind.toLowerCase()}-errors.csv`)} data-testid={`${testId}-errors`}>
                {t('p7.import.errorReport')}
              </Button>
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
      <ActionError error={error} />
      {['DONE', 'FAILED', 'CANCELLED'].includes(job.status) && (
        <Button size="sm" variant="ghost" className="mt-3" onClick={onNew} data-testid={`${testId}-again`}>
          {t('p7.import.another')}
        </Button>
      )}
    </section>
  );
}

export function ImportHistory({ kind }: { kind?: ImportKind }) {
  const kindLabel = useKindLabel();
  const list = usePaged((pg) => importsApi.list({ kind, page: pg, pageSize: 20 }), [kind]);
  const cols: Column<ImportJob>[] = [
    { key: 'when', header: t('p7.import.when'), cell: (j) => new Date(j.createdAt).toLocaleString() },
    { key: 'kind', header: t('p7.import.kind'), cell: (j) => kindLabel(j.kind) },
    { key: 'file', header: t('p7.import.file'), cell: (j) => <span className="break-all">{j.fileName}</span> },
    { key: 'by', header: t('p7.import.by'), cell: (j) => j.createdBy.name || '—', hideBelow: 'md' },
    { key: 'status', header: t('p7.status'), cell: (j) => <Badge tone={statusTone(j.status)}>{statusLabel(j.status)}</Badge> },
    { key: 'counts', header: t('p7.import.rows'), cell: (j) => t('p7.import.short', { created: j.createdCount, updated: j.updatedCount, failed: j.invalidRows + j.failedCount }), hideBelow: 'md' },
  ];
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <LoadingState />;
  if (!list.data.rows.length) return <EmptyState compact icon={History} title={t('p7.import.noHistory')} />;
  return (
    <div data-testid="p7-import-history">
      <DataTable rows={list.data.rows} columns={cols} rowKey={(j) => j.id} pageSize={100} />
      <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
    </div>
  );
}

/** OA-05: one tab per import kind the caller may run, then the history of their imports. */
export default function ImportCentrePage() {
  const p = useP7();
  const kindLabel = useKindLabel();
  const allowed = IMPORT_KINDS.filter((k) => (k === 'EMPLOYEE' ? p.employeeImport : k === 'CUSTOMER' ? p.customerImport : k === 'HOLIDAY' ? p.calendarManage : p.beatManage));
  const [kind, setKind] = useState<ImportKind | 'HISTORY'>(allowed[0] ?? 'HISTORY');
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
