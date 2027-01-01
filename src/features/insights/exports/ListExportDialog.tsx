/**
 * Phase 11 §6.9 / §13.B7b 3 (W4): export a list with the filters in force. The screen gives the list, its filters (as
 * sent to the server and as words), the number of rows (`pagination.total`) and its direct download.
 *
 * - Up to `syncMaxRows` rows (from GET /reports/exports/options, never a constant here) the file is downloaded at once
 *   by the list's direct route; above it a background job is started (POST /reports/exports) and appears in my exports.
 * - The direct route is used above `syncMaxRows` too when the person cannot start a job (no `report.export.run`, the
 *   module reports off, the plan without exports, or the list not exportable to them), up to its own limit
 *   (`DIRECT_ROUTE_MAX_ROWS`); above that the dialog says so before the start and the button stays off.
 * - Format: the formats the options name when a background export is possible, each with its own row limit (PDF:
 *   always a background export, up to its own `maxRows`); else the direct route's CSV and Excel, and PDF is shown as
 *   not available. A format whose limit is below the rows cannot be chosen. The file has the same columns as the
 *   direct export.
 * - The monthly export rows of the organization, and a warning when this export needs more than is left (the request
 *   decides: 409 QUOTA_EXCEEDED).
 * - Starting carries one key per page, list and content (`useAttemptKey`), so a second press or a lost answer makes
 *   no second file; after the start the dialog says where the file will be and moves focus there.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Download, FileDown } from 'lucide-react';
import { ApiError, type DownloadResult } from '@/api';
import { useAsync } from '@/auth/hooks';
import { t, tn, type MessageKey } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { toast } from '@/store/toast';
import { Button, Callout, Dialog, Radio } from '@/components/ui';
import { ActionError, saveDownload, useAttemptKey } from '@/features/platform/ui';
import { platformErrorView } from '@/features/platform/errors';
import { EXPORT_MAX_ROWS } from '@/features/platform/schemas';
import { mayHaveBeenSaved } from '@/api/errors';
import { exportsApi } from './api';
import { DIRECT_ROUTE_MAX_ROWS, knownFormats, LIST_RIGHTS, quotaOf } from './model';
import { useActor } from '@/features/rbac/hooks';
import { grantWithin } from '@/features/rbac/channel';
import type { CustomerExportFilters, ExportFormat, ExportList, ExportListRequest } from './schemas';

/**
 * Whether the list's total is exactly the file's rows: everything the person may see is inside what they may export
 * (`grantWithin`, DATA_SCOPE_RULES §4 — ORG, the same kind no deeper, or seeing only one's own). Otherwise the total is
 * only an upper bound (review: "up to") — a reporting line and a territory never contain each other (review of 83b947a
 * N4). Without per-permission scopes (an older server, the browser sample) one scope stands for every permission, as for
 * giving roles (`grants.ts` actorGrant): the rows are exact. Per-permission scopes without one of the two: not exact.
 */
function useExportRowsExact(list: ExportList): boolean {
  const actor = useActor();
  if (!actor.scopes) return true;
  const r = LIST_RIGHTS[list];
  const view = actor.scopes[r.view];
  const exp = actor.scopes[r.export];
  if (!view || !exp) return false;
  return grantWithin(view, exp);
}

/** Answers that mean "this person cannot start a background export": the direct download is the way then. */
const NO_JOB = new Set(['FORBIDDEN', 'MODULE_NOT_ENABLED', 'FEATURE_NOT_INCLUDED', 'CHANNEL_NOT_ALLOWED']);
type DirectFormat = Exclude<ExportFormat, 'PDF'>;
const DIRECT_FORMATS: DirectFormat[] = ['CSV', 'XLSX'];
const isDirect = (f: ExportFormat): f is DirectFormat => (DIRECT_FORMATS as ExportFormat[]).includes(f);

export interface ListExportDialogProps {
  open: boolean;
  onClose: () => void;
  list: ExportList;
  /** The list's name in the organization's words (e.g. the term for customers). */
  listLabel: string;
  /** The filters in force, with the server's names (no page, no sort): the server's type, checked at compile time. */
  filters: CustomerExportFilters;
  /** The same filters in words, for the person. */
  filterWords: { label: string; value: string }[];
  /** Rows of the filtered list (`pagination.total`); null while unknown. */
  rows: number | null;
  /** The list's direct download in this format. */
  direct: (format: DirectFormat) => Promise<DownloadResult>;
  /** File name when the direct answer names none. */
  directFileName: (format: DirectFormat) => string;
  /** Where my exports are (organization portal). */
  exportsPath: string;
}

export function ListExportDialog({ open, onClose, list, listLabel, filters, filterWords, rows, direct, directFileName, exportsPath }: ListExportDialogProps) {
  const options = useAsync(open ? () => exportsApi.options() : null, [open]);
  const [picked, setFormat] = useState<ExportFormat>('CSV');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // 'replayed': the server already had this export (same key): one sentence for it, no "started" toast (review).
  const [started, setStarted] = useState<false | 'new' | 'replayed'>(false);
  // not exact: the rows are an upper bound — limits are said as a hint, never a block; the server decides (TOO_MANY_ROWS)
  const rowsExact = useExportRowsExact(list);
  // The key of a start follows the page, the list and the content, not this dialog: after an unclear answer, closing
  // and opening the dialog again and pressing Start sends the same key, so the server makes one file (review D1).
  const attemptKey = useAttemptKey();
  const sending = useRef(false);
  // Closed or left while an answer is on its way: a file is not saved, a refusal is still said (review D4, D5).
  const shown = useRef(true);
  useEffect(() => {
    shown.current = open;
    return () => {
      shown.current = false;
    };
  }, [open]);
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (started) doneRef.current?.focus();
  }, [started]);

  const o = options.data;
  const optionsRefused = options.error instanceof ApiError && NO_JOB.has(options.error.code);
  const optionsFailed = Boolean(options.error) && !optionsRefused;
  const canJob = Boolean(o && o.available && o.lists.includes(list));
  // P11-C84: a file of the export center is also cut by the area of `report.export.run`; the server says so
  const centerNarrower = canJob && Boolean(o?.narrower?.includes(list));
  const narrower = !rowsExact || centerNarrower;
  // Above `syncMaxRows` (the server's figure) a background export; a person who cannot start one downloads directly
  // up to the direct route's own limit (100 000 rows, review: not the 10 000 of the switch).
  const switchAt = o?.syncMaxRows ?? EXPORT_MAX_ROWS;
  const noJob = optionsRefused || (o !== undefined && !canJob);
  const directMax = canJob ? switchAt : DIRECT_ROUTE_MAX_ROWS[list];
  // The formats: those the options name when a background export is possible (PDF only then, each with its own row
  // limit `maxRows`), else the direct route's CSV and Excel. A format whose limit is below the rows cannot be chosen.
  const formatMax = new Map<ExportFormat, number>(canJob && o ? knownFormats(o.formats).map((f) => [f.format, f.maxRows]) : []);
  const formats: ExportFormat[] = canJob && o ? knownFormats(o.formats).map((f) => f.format) : DIRECT_FORMATS;
  const within = (f: ExportFormat) => rows === null || !formatMax.has(f) || rows <= (formatMax.get(f) ?? 0);
  const fits = (f: ExportFormat) => narrower || within(f);
  // A choice that is not offered or does not fit falls back to the first one that does.
  const format = formats.includes(picked) && fits(picked) ? picked : (formats.find(fits) ?? formats[0] ?? 'CSV');
  // A background export above `syncMaxRows`, and for a format the direct route does not write (PDF).
  const mode: 'direct' | 'job' = canJob && rows !== null && (rows > switchAt || !isDirect(format)) ? 'job' : 'direct';
  // No format can take this many rows: said, and the button stays off.
  const noFormatFits = mode === 'job' && !formats.some(within);
  // Said before the start, not after a refusal (review D7): more rows than the direct route sends, and no background
  // export for this person — the button stays off.
  const tooMany = mode === 'direct' && noJob && rows !== null && rows > directMax;
  const blocked = !narrower && (tooMany || noFormatFits);
  // Without exports in the plan a large list is still downloaded directly; the reason is said (no button change).
  const notInPlan = !tooMany && noJob && o !== undefined && !o.available && rows !== null && rows > switchAt;
  const quota = mode === 'job' && o ? quotaOf(o.monthlyRows, rows) : null;
  const waitingOptions = options.loading && !o;

  const start = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const payload: ExportListRequest = { source: { list }, filters, format };
    try {
      if (mode === 'direct') {
        const f = isDirect(format) ? format : 'CSV';
        const file = await direct(f);
        if (!shown.current) return;
        saveDownload(file, directFileName(f));
        toast.success(t('p7.cust.exportDone'));
        onClose();
        return;
      }
      const r = await exportsApi.request(payload, attemptKey('export.request', list, payload));
      // A replay is said once, in the dialog (or as a toast when it was closed): no "started" next to "already saved".
      if (r.replayed) {
        if (shown.current) setStarted('replayed');
        else toast.info(t('insights.export.dialog.replayed'));
      } else {
        toast.success(t('insights.export.started'), t('insights.export.startedBody'));
        if (shown.current) setStarted('new');
      }
    } catch (e) {
      if (shown.current) setError(e);
      else if (mode === 'job') {
        const v = platformErrorView(e);
        toast.error(v.title, mayHaveBeenSaved(e) ? t('insights.export.dialog.mayHaveStarted') : v.message);
      }
    } finally {
      sending.current = false;
      if (shown.current) setBusy(false);
    }
  };
  const unclear = mode === 'job' && error !== null && mayHaveBeenSaved(error);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={FileDown}
      title={t('insights.export.dialog.title', { list: listLabel })}
      footer={
        started ? (
          <Button onClick={onClose} data-testid="list-export-close">
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon={Download} loading={busy} disabled={waitingOptions || rows === null || blocked} onClick={() => void start()} data-testid="list-export-start">
              {mode === 'job' ? t('insights.export.dialog.start') : t('insights.export.download')}
            </Button>
          </>
        )
      }
    >
      {started ? (
        <div className="space-y-2" data-testid="list-export-started">
          <p ref={doneRef} tabIndex={-1} className="text-sm font-medium text-ink outline-none">
            {started === 'replayed' ? t('insights.export.dialog.replayed') : t('insights.export.started')}
          </p>
          {started === 'new' && <p className="text-sm text-ink-2">{t('insights.export.startedBody')}</p>}
          <Link to={exportsPath} className="text-sm font-medium text-brand underline-offset-2 hover:underline" data-testid="list-export-open-list">
            {t('insights.export.openList')}
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink">{t('insights.export.format')}</legend>
            <div className="flex flex-col gap-2" data-testid="list-export-formats">
              {formats.map((f) => (
                <Radio
                  key={f}
                  name="export-format"
                  checked={format === f}
                  disabled={!fits(f)}
                  onChange={() => setFormat(f)}
                  label={t(`insights.export.format.${f}` as MessageKey)}
                  description={
                    within(f)
                      ? t(`insights.export.format.${f}.hint` as MessageKey)
                      : tn(fits(f) ? 'insights.export.format.maxRows' : 'insights.export.format.tooMany', formatMax.get(f) ?? 0, { n: fmtNumber(formatMax.get(f) ?? 0) })
                  }
                />
              ))}
              {!formats.includes('PDF') && (
                <Radio name="export-format" checked={false} disabled onChange={() => undefined} label={t('insights.export.format.PDF')} description={t('insights.export.notAvailableYet')} />
              )}
            </div>
          </fieldset>

          <div>
            <h3 className="text-sm font-medium text-ink">{t('insights.export.filtersHeading')}</h3>
            {filterWords.length ? (
              <ul className="mt-1 space-y-0.5 text-sm text-ink-2" data-testid="list-export-filters">
                {filterWords.map((w) => (
                  <li key={`${w.label}-${w.value}`} className="break-words">
                    {t('insights.export.filterPair', { label: w.label, value: w.value })}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-ink-2" data-testid="list-export-filters">
                {t('insights.export.noFilters')}
              </p>
            )}
          </div>

          <div className="space-y-1 text-sm text-ink-2">
            {rows !== null ? (
              <>
                <p data-testid="list-export-rows">{tn(narrower ? 'insights.export.dialog.rowsUpTo' : 'insights.export.dialog.rows', rows, { rows: fmtNumber(rows) })}</p>
                {narrower && (
                  <p data-testid="list-export-rows-why">{t(rowsExact ? 'insights.export.dialog.narrower' : (`insights.export.dialog.rowsUpToWhy.${list}` as MessageKey))}</p>
                )}
              </>
            ) : (
              <p data-testid="list-export-rows-unknown">{t('insights.export.dialog.rowsUnknown')}</p>
            )}
            <p>{t('insights.export.dialog.columns')}</p>
            <p>{t('insights.export.dialog.order')}</p>
            {!waitingOptions && (
              <p data-testid="list-export-mode" data-mode={mode}>
                {mode === 'job'
                  ? t('insights.export.dialog.background', { days: o ? t('insights.export.dialog.keptDays', { days: String(o.keepDays) }) : '' })
                  : tn('insights.export.dialog.direct', directMax, { n: fmtNumber(directMax) })}
              </p>
            )}
            {quota && (
              <p data-testid="list-export-quota">
                {quota.unlimited
                  ? t('insights.export.monthlyUnlimited', { used: fmtNumber(quota.used) })
                  : t('insights.export.monthly', { used: fmtNumber(quota.used), limit: fmtNumber(quota.limit) })}
              </p>
            )}
          </div>

          {quota && !quota.enough && (
            <Callout tone="warning">
              <span data-testid="list-export-quota-short">{t('insights.export.dialog.quotaShort', { rows: fmtNumber(rows), left: fmtNumber(quota.left) })}</span>
            </Callout>
          )}
          {noFormatFits && (
            <Callout tone={narrower ? 'info' : 'warning'}>
              <span data-testid="list-export-no-format">{t(narrower ? 'insights.export.dialog.noFormatFitsMaybe' : 'insights.export.dialog.noFormatFits')}</span>
            </Callout>
          )}
          {(tooMany || notInPlan) && (
            <Callout tone={blocked ? 'warning' : 'info'}>
              <span data-testid="list-export-direct-only">
                {[
                  o && !o.available ? t('insights.export.notInPlan') : null,
                  tooMany ? tn(narrower ? 'insights.export.dialog.directOnlyMaybe' : 'insights.export.dialog.directOnly', directMax, { n: fmtNumber(directMax) }) : null,
                ]
                  .filter(Boolean)
                  .join(' ')}
              </span>
            </Callout>
          )}
          {optionsFailed && (
            <Callout
              tone="warning"
              action={
                <Button size="sm" variant="ghost" onClick={options.reload}>
                  {t('common.retry')}
                </Button>
              }
            >
              <span data-testid="list-export-options-error">{t('insights.export.dialog.optionsError')}</span>
            </Callout>
          )}
          {error !== null && <ActionError error={error} />}
          {unclear && (
            <Callout tone="warning">
              <span data-testid="list-export-may-have-started">{t('insights.export.dialog.mayHaveStarted')}</span>{' '}
              <Link to={exportsPath} className="font-medium text-brand underline-offset-2 hover:underline">
                {t('insights.export.openList')}
              </Link>
            </Callout>
          )}
        </div>
      )}
    </Dialog>
  );
}
