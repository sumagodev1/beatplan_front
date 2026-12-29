/**
 * Phase 11 §6 / §9 / §13.B7b (W4): my exports (`/org/reports/exports`). Each job shows its state, progress, rows,
 * size, filters, when it was asked for and until when its file is kept, and what can be done with it: cancel while it
 * waits or runs, download when ready (a link of 5 minutes, asked at the click), create it again once it ended.
 *
 * - The list is asked again every 3 s while a job waits or runs, every 30 s otherwise, and when the window gets focus
 *   (the in-app notice of a finished export also brings the person here).
 * - A job that becomes ready or fails while the page is open is said once: a toast and a polite live region.
 * - States: loading, empty (with the way to a list that can be exported), error with Retry, no permission, module
 *   off, plan without exports (the list of older jobs stays).
 * - Built as a list of cards, not a wide table, so it reads the same on a phone, by keyboard and by screen reader.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Ban, Download, FileSpreadsheet, RefreshCcw } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { fmtBytesKb, fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from '@/store/toast';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, PageHeader, Progress } from '@/components/ui';
import type { Tone } from '@/types';
import { errorMessage } from '@/features/platform/errors';
import { useOperationId } from '@/features/platform/operation';
import { useOrgFormat } from '@/features/orgcore/ui';
import { useAsync } from '@/auth/hooks';
import { InsightAnswer } from '../InsightAnswer';
import { exportsApi } from './api';
import { actionsOf, isActive, pollDelay, progressOf, stageOf, type ExportStage } from './model';
import type { ExportJob } from './schemas';
import { reasonText } from './texts';

const STAGE_TONE: Record<ExportStage, Tone> = { QUEUED: 'neutral', RUNNING: 'blue', BUSY: 'amber', READY: 'green', EXPIRED: 'neutral', FAILED: 'red', CANCELLED: 'neutral' };

/** Opens the short-lived link the server gave (a file download, never shown or stored). */
function openLink(url: string, fileName: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function ExportsPage() {
  const term = useTerm();
  const [jobs, setJobs] = useState<ExportJob[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  // The monthly rows and file days; without them the page still lists the jobs.
  const options = useAsync(() => exportsApi.options(), []).data ?? null;
  const [said, setSaid] = useState('');
  // The time of the last answer: a ready file past its end is shown as expired until the next answer says so.
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const before = useRef(new Map<string, ExportJob['status']>());
  const repeatOp = useOperationId();

  const load = useCallback(async () => {
    try {
      const list = await exportsApi.list();
      // Said once: a job seen waiting or running on this page that is now ready or failed.
      for (const j of list) {
        const was = before.current.get(j.id);
        if (was && (was === 'QUEUED' || was === 'RUNNING')) {
          if (j.status === 'READY') {
            toast.success(t('insights.export.readyToast', { name: j.title }));
            setSaid(t('insights.export.readyToast', { name: j.title }));
          } else if (j.status === 'FAILED') {
            toast.warning(t('insights.export.failedToast', { name: j.title }), reasonText(j));
            setSaid(t('insights.export.failedToast', { name: j.title }));
          }
        }
      }
      before.current = new Map(list.map((j) => [j.id, j.status]));
      setJobs(list);
      setNow(Date.now());
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // §13.B7b 5: every 3 s while one waits or runs, else every 30 s; and when the person comes back to the window.
  useEffect(() => {
    if (jobs === null) return;
    const timer = window.setTimeout(() => void load(), pollDelay(jobs));
    return () => window.clearTimeout(timer);
  }, [jobs, load]);
  useEffect(() => {
    const again = () => void load();
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [load]);

  const act = async (id: string, run: () => Promise<void>) => {
    setBusy(id);
    try {
      await run();
    } catch (e) {
      toast.error(errorMessage(e));
      await load();
    } finally {
      setBusy(null);
    }
  };
  const cancel = (j: ExportJob) =>
    act(j.id, async () => {
      await exportsApi.cancel(j.id);
      toast.info(t('insights.export.cancelled'));
      await load();
    });
  const download = (j: ExportJob) =>
    act(j.id, async () => {
      const link = await exportsApi.download(j.id);
      openLink(link.url, link.fileName);
    });
  const repeat = (j: ExportJob) =>
    act(j.id, async () => {
      const payload = { repeat: j.id };
      try {
        const r = await exportsApi.repeat(j.id, repeatOp.idFor(payload));
        repeatOp.succeeded(t('insights.export.repeated'), { replayed: r.replayed });
        await load();
      } catch (e) {
        repeatOp.failed(e, payload);
        throw e;
      }
    });

  const monthly = options?.monthlyRows;
  return (
    <>
      <PageHeader icon={Download} title={t('insights.nav.exports')} description={options ? t('insights.export.subtitle', { days: String(options.keepDays) }) : t('insights.export.subtitleNoDays')} />
      <p className="sr-only" role="status" aria-live="polite" data-testid="exports-said">
        {said}
      </p>
      {options && !options.available && (
        <Callout tone="warning" className="mb-4">
          <span data-testid="exports-not-in-plan">{t('insights.export.notInPlan')}</span>
        </Callout>
      )}
      {monthly && (
        <p className="mb-4 text-sm text-ink-2" data-testid="exports-monthly">
          {monthly.limit === null
            ? t('insights.export.monthlyUnlimited', { used: fmtNumber(monthly.used) })
            : t('insights.export.monthly', { used: fmtNumber(monthly.used), limit: fmtNumber(monthly.limit) })}
        </p>
      )}
      <InsightAnswer
        loading={jobs === null && !error}
        error={jobs === null ? error : null}
        empty={jobs !== null && jobs.length === 0}
        onRetry={() => void load()}
        skeleton={<ListSkeleton />}
        emptyTitle={t('insights.export.empty')}
        emptyHint={
          <span className="flex flex-col items-center gap-2">
            <span>{t('insights.export.emptyBody', { customers: term.customers.toLocaleLowerCase() })}</span>
            <Link to="/org/customers" className="font-medium text-brand underline-offset-2 hover:underline">
              {t('insights.export.openCustomers', { customers: term.customers })}
            </Link>
          </span>
        }
      >
        {error !== null && jobs !== null && (
          <Callout tone="warning" className="mb-3">
            {errorMessage(error)}
          </Callout>
        )}
        <ul aria-label={t('insights.export.listLabel')} className="space-y-3" data-testid="exports-list">
          {(jobs ?? []).map((j) => (
            <JobCard key={j.id} job={j} now={now} busy={busy === j.id} onCancel={() => void cancel(j)} onDownload={() => void download(j)} onRepeat={() => void repeat(j)} />
          ))}
        </ul>
      </InsightAnswer>
    </>
  );
}

function ListSkeleton() {
  return (
    <ul className="space-y-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <li key={i} className="h-24 animate-pulse rounded-2xl bg-mint ring-1 ring-mint-strong ring-inset" />
      ))}
    </ul>
  );
}

function JobCard({ job: j, now, busy, onCancel, onDownload, onRepeat }: { job: ExportJob; now: number; busy: boolean; onCancel: () => void; onDownload: () => void; onRepeat: () => void }) {
  const fmt = useOrgFormat();
  const stage = stageOf(j, now);
  const can = actionsOf(j, now);
  const p = progressOf(j);
  const name = j.fileName ?? j.title;
  const titleId = `export-${j.id}-title`;
  const why = stage === 'FAILED' || stage === 'CANCELLED' || stage === 'EXPIRED' || (isActive(j) && j.reason) ? reasonText(j) : null;
  return (
    <li aria-labelledby={titleId} data-testid={`export-${j.id}`} data-stage={stage} className="rounded-2xl bg-surface p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-start gap-2">
          <FileSpreadsheet size={18} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-semibold break-words text-ink">
              {j.title}
            </h2>
            <p className="text-xs break-all text-ink-3">{[t(`insights.export.format.${j.format}` as MessageKey), j.fileName].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <Badge tone={STAGE_TONE[stage]} dot>
          <span data-testid="export-stage">{t(`insights.export.stage.${stage}` as MessageKey)}</span>
        </Badge>
      </div>

      {isActive(j) && (
        <div className="mt-3">
          {p.pct !== null && <Progress value={p.pct} label={t('insights.export.progressLabel', { name })} size="sm" />}
          <p className="mt-1 text-xs text-ink-2" data-testid="export-progress">
            {p.total !== null
              ? t(p.estimated ? 'insights.export.progressAbout' : 'insights.export.progress', { rows: fmtNumber(p.rows ?? 0), total: fmtNumber(p.total) })
              : t('insights.export.rows', { rows: fmtNumber(p.rows ?? 0) })}
          </p>
          {stage === 'BUSY' && (
            <p className="mt-1 text-xs text-ink-2" data-testid="export-busy">
              {t('insights.export.busyNote')}
            </p>
          )}
        </div>
      )}

      {why && (
        <p className={cn('mt-2 text-sm', stage === 'FAILED' ? 'text-red-700' : 'text-ink-2')} data-testid="export-reason">
          {why}
        </p>
      )}

      <div className="mt-2 grid gap-x-4 gap-y-0.5 text-xs text-ink-2 sm:grid-cols-2">
        {(j.status === 'READY' || j.status === 'EXPIRED') && j.rows !== null && (
          <p data-testid="export-rows">
            {j.sizeBytes !== null && j.status === 'READY'
              ? t('insights.export.rowsSize', { rows: fmtNumber(j.rows), size: fmtBytesKb(Math.max(1, Math.ceil(j.sizeBytes / 1024))) })
              : t('insights.export.rows', { rows: fmtNumber(j.rows) })}
          </p>
        )}
        <p>{t('insights.export.requested', { time: fmt.dateTime(j.createdAt) })}</p>
        {stage === 'READY' && j.expiresAt && <p data-testid="export-until">{t('insights.export.until', { time: fmt.dateTime(j.expiresAt) })}</p>}
        {(stage === 'FAILED' || stage === 'CANCELLED') && j.finishedAt && <p>{t('insights.export.ended', { time: fmt.dateTime(j.finishedAt) })}</p>}
        <p className="break-words sm:col-span-2" data-testid="export-filters">
          {t('insights.export.filtersLine', {
            filters: j.info.length ? j.info.map((x) => t('insights.export.filterPair', { label: x.label, value: x.value })).join(' · ') : t('insights.export.noFilters'),
          })}
        </p>
        {j.orderApplied === 'DEFAULT' && <p className="sm:col-span-2">{t('insights.export.orderDefault')}</p>}
      </div>

      {(can.cancel || can.download || can.repeat) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {can.download && (
            <Button size="sm" variant="primary" icon={Download} loading={busy} onClick={onDownload} aria-label={t('insights.export.downloadName', { name })} data-testid="export-download">
              {t('insights.export.download')}
            </Button>
          )}
          {can.cancel && (
            <Button size="sm" variant="ghost" icon={Ban} loading={busy} onClick={onCancel} aria-label={t('insights.export.cancelName', { name })} data-testid="export-cancel">
              {t('insights.export.cancel')}
            </Button>
          )}
          {can.repeat && (
            <Button
              size="sm"
              variant={can.download ? 'ghost' : 'secondary'}
              icon={RefreshCcw}
              loading={busy}
              onClick={onRepeat}
              aria-label={t('insights.export.repeatName', { name })}
              data-testid="export-repeat"
            >
              {t('insights.export.repeat')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
