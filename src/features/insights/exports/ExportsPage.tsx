/**
 * Phase 11 §6 / §9 / §13.B7b (W4): my exports (`/org/reports/exports`). Each job shows its state, progress, rows,
 * size, filters, when it was asked for and until when its file is kept, and what can be done with it: cancel while it
 * waits or runs, download when ready (a link of 5 minutes, asked at the click), create it again once it ended.
 *
 * - The list is asked again every 3 s while a job waits or runs, every 30 s otherwise, after an error with growing
 *   waits, never while the tab is hidden, and at once when it is shown or the window gets focus (useExportList).
 * - A job that becomes ready or fails while the page is open is said once: a toast and a polite live region.
 * - States: loading, empty (with the way to a list that can be exported), error with Retry, no permission, module
 *   off, plan without exports (the list of older jobs stays).
 * - Built as a list of cards, not a wide table, so it reads the same on a phone, by keyboard and by screen reader.
 */
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Ban, Download, FileSpreadsheet, RefreshCcw } from 'lucide-react';
import { hasMessage, t, tn, type MessageKey } from '@/i18n';
import { fmtBytesKb, fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from '@/store/toast';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, PageHeader, Progress } from '@/components/ui';
import type { Tone } from '@/types';
import { errorMessage } from '@/features/platform/errors';
import { useAttemptKey } from '@/features/platform/ui';
import { useOrgFormat } from '@/features/orgcore/ui';
import { useAsync } from '@/auth/hooks';
import { InsightAnswer } from '../InsightAnswer';
import { exportsApi } from './api';
import { actionsOf, isActive, progressOf, stageOf, type ExportStage } from './model';
import { useExportList } from './useExportList';
import type { ExportJob } from './schemas';
import { reasonText } from './texts';

const STAGE_TONE: Record<ExportStage, Tone> = { UNKNOWN: 'neutral', QUEUED: 'neutral', RUNNING: 'blue', BUSY: 'amber', BUILDING: 'amber', READY: 'green', EXPIRED: 'neutral', FAILED: 'red', CANCELLED: 'neutral' };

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
  const fmt = useOrgFormat();
  // The monthly rows and file days: asked on opening and again only after a request, a cancel or the end of a job —
  // not with every poll, where a slow answer would be overtaken by the next ask and the number would stay old.
  const opts = useAsync(() => exportsApi.options(), []);
  const options = opts.data ?? null;
  // The polite live region: a new node for every message, so the same words twice are said twice (review P9).
  const [said, setSaid] = useState({ n: 0, text: '' });
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const pressing = useRef(new Set<string>());
  const sameName = useRef(new Map<string, number>());
  const attemptKey = useAttemptKey();

  /** A toast that is not swallowed by an equal one still on screen: the second file of a name says it is another. */
  const announce = (tone: 'success' | 'warning', title: string, body: string) => {
    const n = (sameName.current.get(title) ?? 0) + 1;
    sameName.current.set(title, n);
    const description = n > 1 ? t('insights.export.toastAnother', { text: body, n: String(n) }) : body;
    if (tone === 'success') toast.success(title, description);
    else toast.warning(title, description);
    return `${title}. ${description}`;
  };
  const { jobs, error, now, refresh } = useExportList((list, before) => {
    const words: string[] = [];
    let ended = false;
    // Said once: a job seen waiting or running on this page that is now ready or failed.
    for (const j of list) {
      const was = before.get(j.id);
      if (was !== 'QUEUED' && was !== 'RUNNING') continue;
      if (j.status !== 'QUEUED' && j.status !== 'RUNNING') ended = true;
      const name = j.fileName ?? j.title;
      if (j.status === 'READY')
        words.push(announce('success', t('insights.export.readyToast', { name }), tn('insights.export.readyToastBody', j.rows, { rows: fmtNumber(j.rows), time: fmt.dateTime(j.createdAt) })));
      else if (j.status === 'FAILED') words.push(announce('warning', t('insights.export.failedToast', { name }), reasonText(j)));
    }
    if (words.length) setSaid((x) => ({ n: x.n + 1, text: words.join(' ') }));
    if (ended) opts.reload();
  });

  const act = async (id: string, run: () => Promise<void>) => {
    // One press at a time per job (a double press sends nothing twice); other jobs stay usable (review P5).
    if (pressing.current.has(id)) return;
    pressing.current.add(id);
    setBusy(new Set(pressing.current));
    try {
      await run();
    } catch (e) {
      toast.error(errorMessage(e));
      refresh();
    } finally {
      pressing.current.delete(id);
      setBusy(new Set(pressing.current));
    }
  };
  const cancel = (j: ExportJob) =>
    act(j.id, async () => {
      await exportsApi.cancel(j.id);
      toast.info(t('insights.export.cancelled'));
      // The Cancel button goes away: focus stays in the card, on its title (review P11).
      document.getElementById(titleIdOf(j))?.focus();
      refresh();
      opts.reload();
    });
  const download = (j: ExportJob) =>
    act(j.id, async () => {
      const link = await exportsApi.download(j.id);
      openLink(link.url, link.fileName);
    });
  const repeat = (j: ExportJob) =>
    act(j.id, async () => {
      // One key per job and attempt: "Create it again" on two jobs makes two files, a lost answer sent again makes one.
      const r = await exportsApi.repeat(j.id, attemptKey('export.repeat', j.id, null));
      if (r.replayed) toast.info(t('save.replayed.title'), t('save.replayed'));
      else toast.success(t('insights.export.repeated'));
      refresh();
      opts.reload();
    });

  const monthly = options?.monthlyRows;
  return (
    <>
      <PageHeader icon={Download} title={t('insights.nav.exports')} description={options ? t('insights.export.subtitle', { days: String(options.keepDays) }) : t('insights.export.subtitleNoDays')} />
      <div className="sr-only" role="status" aria-live="polite" data-testid="exports-said">
        <span key={said.n}>{said.text}</span>
      </div>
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
        onRetry={refresh}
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
          <Callout
            tone="warning"
            className="mb-3"
            action={
              <Button size="sm" variant="ghost" onClick={refresh} data-testid="exports-retry">
                {t('common.retry')}
              </Button>
            }
          >
            <span data-testid="exports-stale">{t('insights.export.stale', { why: errorMessage(error) })}</span>
          </Callout>
        )}
        <ul aria-label={t('insights.export.listLabel')} className="space-y-3" data-testid="exports-list">
          {(jobs ?? []).map((j) => (
            <JobCard key={j.id} job={j} now={now} busy={busy.has(j.id)} onCancel={() => void cancel(j)} onDownload={() => void download(j)} onRepeat={() => void repeat(j)} />
          ))}
        </ul>
      </InsightAnswer>
    </>
  );
}

/** The name of a file format; a format this web does not know is named as the server writes it. */
const formatName = (f: string) => (hasMessage(`insights.export.format.${f}`) ? t(`insights.export.format.${f}` as MessageKey) : f);
const titleIdOf = (j: Pick<ExportJob, 'id'>) => `export-${j.id}-title`;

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
  const titleId = titleIdOf(j);
  // A ready file past its end has no reason from the server yet: it is one that expired (review P3).
  const why =
    stage === 'EXPIRED' && !j.reason
      ? reasonText({ status: 'EXPIRED', reason: 'EXPIRED' })
      : stage === 'FAILED' || stage === 'CANCELLED' || stage === 'EXPIRED' || (isActive(j) && j.reason)
        ? reasonText(j)
        : null;
  return (
    <li aria-labelledby={titleId} data-testid={`export-${j.id}`} data-stage={stage} className="rounded-2xl bg-surface p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-start gap-2">
          <FileSpreadsheet size={18} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <div className="min-w-0">
            <h2 id={titleId} tabIndex={-1} className="text-sm font-semibold break-words text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand">
              {j.title}
            </h2>
            <p className="text-xs break-all text-ink-3">{[formatName(j.format), j.fileName].filter(Boolean).join(' · ')}</p>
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
              ? tn(p.estimated ? 'insights.export.progressAbout' : 'insights.export.progress', p.total, { rows: fmtNumber(p.rows), total: fmtNumber(p.total) })
              : tn('insights.export.rows', p.rows, { rows: fmtNumber(p.rows) })}
          </p>
          {(stage === 'BUSY' || stage === 'BUILDING') && (
            <p className="mt-1 text-xs text-ink-2" data-testid="export-busy">
              {t(stage === 'BUILDING' ? 'insights.export.buildingNote' : 'insights.export.busyNote')}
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
              ? tn('insights.export.rowsSize', j.rows, { rows: fmtNumber(j.rows), size: fmtBytesKb(Math.max(1, Math.ceil(j.sizeBytes / 1024))) })
              : tn('insights.export.rows', j.rows, { rows: fmtNumber(j.rows) })}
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
