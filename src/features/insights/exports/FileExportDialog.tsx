/**
 * Phase 11 §6.1 (W4): a file of a report, of a saved view or of the builder's query (P11-B181). Always a background
 * export: the file is made on the server and appears in my exports.
 *
 * - What goes into the file is what the caller gives (`subject`): a report with the columns, filters, order and search on
 *   screen; the builder's query as it is on screen; a saved view exactly as it is stored.
 * - The dialog says the filters in words, the rows on screen, the rows left this month and — when the person's
 *   permission to export covers a smaller area (P11-C84, `exportNarrower`) — that the file can have fewer records.
 * - Each format with its own row limit (GET /reports/exports/options): one that is too small cannot be chosen, unless the
 *   file can be smaller than the screen; then the limit is only said.
 * - One key per page and content (`useAttemptKey`): a second press or a lost answer makes no second file.
 * - States: options loading, options failed (Retry), not in the plan, no permission, refused (in words).
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { FileDown } from 'lucide-react';
import { ApiError } from '@/api';
import { mayHaveBeenSaved } from '@/api/errors';
import { useAsync } from '@/auth/hooks';
import { t, tn, type MessageKey } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { toast } from '@/store/toast';
import { Button, Callout, Dialog, Radio } from '@/components/ui';
import { platformErrorView } from '@/features/platform/errors';
import { ActionError, ForbiddenState, LoadingState, useAttemptKey } from '@/features/platform/ui';
import { exportsApi } from './api';
import { knownFormats, quotaOf } from './model';
import type { ExportCreateRequest, ExportFormat, ExportSubject } from './schemas';

export interface FileExportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Name of the report, view or query. */
  name: string;
  subject: ExportSubject;
  /** The filters in force, in words; null: they are part of the saved view. */
  filterWords: { label: string; value: string }[] | null;
  /** Rows on screen now; null: not known (the server counts). */
  rows: number | null;
  /** The file can have fewer records than the screen (`exportNarrower`). */
  narrower?: boolean;
  /** Why no file can be made of this choice (e.g. the period is too long for a file): said, and the button stays off. */
  blocked?: string | null;
  exportsPath: string;
  api?: Pick<typeof exportsApi, 'options' | 'request'>;
}

/** Answers that mean "this person can't make files at all" (not: this file was refused). */
const CLOSED = new Set(['FORBIDDEN', 'MODULE_NOT_ENABLED', 'FEATURE_NOT_INCLUDED', 'CHANNEL_NOT_ALLOWED']);

export function FileExportDialog({ open, onClose, name, subject, filterWords, rows, narrower = false, blocked, exportsPath, api = exportsApi }: FileExportDialogProps) {
  const options = useAsync(open ? () => api.options() : null, [open]);
  const [picked, setPicked] = useState<ExportFormat>('XLSX');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [started, setStarted] = useState<false | 'new' | 'replayed'>(false);
  const attemptKey = useAttemptKey();
  const sending = useRef(false);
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
  const closed = options.error instanceof ApiError && CLOSED.has(options.error.code);
  const formats = knownFormats(o?.formats ?? []);
  const within = (f: { maxRows: number }) => rows === null || rows <= f.maxRows;
  const fits = (f: { maxRows: number }) => narrower || within(f);
  const format = formats.find((f) => f.format === picked && fits(f)) ?? formats.find(fits);
  const quota = o ? quotaOf(o.monthlyRows, rows) : null;
  const ready = Boolean(o && o.available && format && !blocked);

  const start = async () => {
    if (sending.current || !format) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const payload = { ...subject, format: format.format } as ExportCreateRequest;
    try {
      const r = await api.request(payload, attemptKey('export.request', 'file', payload));
      if (r.replayed) {
        if (shown.current) setStarted('replayed');
        else toast.info(t('insights.export.dialog.replayed'));
      } else {
        toast.success(t('insights.export.started'), t('insights.export.startedBody'));
        if (shown.current) setStarted('new');
      }
    } catch (e) {
      if (shown.current) setError(e);
      else {
        const v = platformErrorView(e);
        toast.error(v.title, mayHaveBeenSaved(e) ? t('insights.export.dialog.mayHaveStarted') : v.message);
      }
    } finally {
      sending.current = false;
      if (shown.current) setBusy(false);
    }
  };

  const kept = o ? t('insights.export.dialog.keptDays', { days: String(o.keepDays) }) : '';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={FileDown}
      title={t('insights.export.dialog.title', { list: name })}
      footer={
        started || closed ? (
          <Button onClick={onClose} data-testid="file-export-close">
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon={FileDown} loading={busy} disabled={!ready} onClick={() => void start()} data-testid="file-export-start">
              {t('insights.export.dialog.start')}
            </Button>
          </>
        )
      }
    >
      {started ? (
        <div className="space-y-2" data-testid="file-export-started">
          <p ref={doneRef} tabIndex={-1} className="text-sm font-medium text-ink outline-none">
            {started === 'replayed' ? t('insights.export.dialog.replayed') : t('insights.export.started')}
          </p>
          {started === 'new' && <p className="text-sm text-ink-2">{t('insights.export.startedBody')}</p>}
          <Link to={exportsPath} className="text-sm font-medium text-brand underline-offset-2 hover:underline" data-testid="file-export-open-list">
            {t('insights.export.openList')}
          </Link>
        </div>
      ) : closed ? (
        <ForbiddenState compact error={options.error} />
      ) : options.error ? (
        <Callout
          tone="warning"
          action={
            <Button size="sm" variant="ghost" onClick={options.reload}>
              {t('common.retry')}
            </Button>
          }
        >
          <span data-testid="file-export-options-error">{t('insights.export.dialog.optionsError')}</span>
        </Callout>
      ) : !o ? (
        <LoadingState />
      ) : !o.available ? (
        <Callout tone="warning">
          <span data-testid="file-export-not-in-plan">{t('insights.export.notInPlan')}</span>
        </Callout>
      ) : (
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink">{t('insights.export.format')}</legend>
            <div className="flex flex-col gap-2" data-testid="file-export-formats">
              {formats.map((f) => (
                <Radio
                  key={f.format}
                  name="file-export-format"
                  checked={format?.format === f.format}
                  disabled={!fits(f)}
                  onChange={() => setPicked(f.format)}
                  label={t(`insights.export.format.${f.format}` as MessageKey)}
                  description={
                    within(f)
                      ? t(`insights.export.format.${f.format}.hint` as MessageKey)
                      : tn(fits(f) ? 'insights.export.format.maxRows' : 'insights.export.format.tooMany', f.maxRows, { n: fmtNumber(f.maxRows) })
                  }
                />
              ))}
            </div>
          </fieldset>
          {filterWords && (
            <div>
              <h3 className="text-sm font-medium text-ink">{t('insights.export.filtersHeading')}</h3>
              {filterWords.length ? (
                <ul className="mt-1 space-y-0.5 text-sm text-ink-2" data-testid="file-export-filters">
                  {filterWords.map((w) => (
                    <li key={`${w.label}-${w.value}`} className="break-words">
                      {t('insights.export.filterPair', { label: w.label, value: w.value })}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-ink-2">{t('insights.export.noFilters')}</p>
              )}
            </div>
          )}
          <div className="space-y-1 text-sm text-ink-2">
            {rows !== null && <p data-testid="file-export-rows">{tn('insights.export.dialog.rowsReport', rows, { rows: fmtNumber(rows) })}</p>}
            {narrower && <p data-testid="file-export-narrower">{t('insights.export.dialog.narrower')}</p>}
            <p>{t(filterWords ? 'insights.export.dialog.reportNote' : 'insights.export.dialog.viewNote', { days: kept })}</p>
            {quota && (
              <p data-testid="file-export-quota">
                {quota.unlimited
                  ? t('insights.export.monthlyUnlimited', { used: fmtNumber(quota.used) })
                  : t('insights.export.monthly', { used: fmtNumber(quota.used), limit: fmtNumber(quota.limit) })}
              </p>
            )}
          </div>
          {blocked && (
            <Callout tone="warning">
              <span data-testid="file-export-blocked">{blocked}</span>
            </Callout>
          )}
          {!format && (
            <Callout tone="warning">
              <span data-testid="file-export-no-format">{t('insights.export.dialog.noFormatFits')}</span>
            </Callout>
          )}
          {quota && !quota.enough && (
            <Callout tone="warning">
              <span data-testid="file-export-quota-short">{t('insights.export.dialog.quotaShort', { rows: fmtNumber(rows), left: fmtNumber(quota.left) })}</span>
            </Callout>
          )}
          {error !== null && <ActionError error={error} />}
          {error !== null && mayHaveBeenSaved(error) && (
            <Callout tone="warning">
              {t('insights.export.dialog.mayHaveStarted')}{' '}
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
