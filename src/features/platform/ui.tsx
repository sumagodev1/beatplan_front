/**
 * Shared building blocks of the Phase 3 screens: loading / empty / error (with retry) / permission-denied states,
 * page-numbered lists, reason dialogs, preflight results and a before/after diff table.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInRouterContext, useSearchParams } from 'react-router';
import { AlertTriangle, CalendarX2, ChevronLeft, ChevronRight, Download, Hourglass, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { type DownloadResult } from '@/api/http';
import { openKeyFor } from '@/api/keyMemory';
import { toast } from '@/store/toast';
import { isMockMode, platformAuth } from '@/auth';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge, Button, Callout, Dialog, EmptyState, Field, IconButton, Select, ServerFieldErrors, Spinner, StatusBadge, Textarea, useClaimedFieldPaths, useOverlayClose, type ButtonProps, type IconButtonProps } from '@/components/ui';
import { ApiError, isAlreadySaved, reloadAll } from '@/api';
import { diffRows } from '@/features/org-admin/JsonDiff';
import { codeLabel, featureName, isForbidden, isMissingEndpoint, isSubscriptionExpired, platformErrorView, yearRangeOf } from './errors';
import { EXPORT_MAX_ROWS, type OverridePreflight, type PlanPreflight, type TenantListRow } from './schemas';
import { platformApi, type PageResult } from './api';

/* ---------------- states ---------------- */
export function LoadingState({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink-3" role="status" aria-live="polite" aria-busy="true">
      <Spinner /> {label ?? t('common.loading')}
    </div>
  );
}

/** 403: says which permission is missing (Phase 4 `details.permission`) or that the action belongs to the other channel. */
export function ForbiddenState({ compact, error }: { compact?: boolean; error?: unknown }) {
  const d = (error as { details?: { permission?: unknown; tree?: unknown } } | undefined)?.details;
  const specific = error !== undefined && (typeof d?.permission === 'string' || typeof d?.tree === 'string' || (error as { code?: string }).code === 'CHANNEL_NOT_ALLOWED');
  const v = specific ? platformErrorView(error) : null;
  return (
    <div data-testid="forbidden-state" data-code={(error as { code?: string } | undefined)?.code ?? 'FORBIDDEN'}>
      <EmptyState icon={Lock} title={v?.title ?? t('p.forbidden.title')} description={v?.message ?? t('p.forbidden.body')} compact={compact} />
    </div>
  );
}

/**
 * D7: 403 SUBSCRIPTION_EXPIRED is its own state — the subscription is not active (not a permission problem).
 * `audience` picks the hint: the organization contacts its provider; the platform team renews or extends.
 */
export function SubscriptionExpiredState({ compact, audience = 'org' }: { compact?: boolean; audience?: 'org' | 'platform' }) {
  return (
    <div data-testid="subscription-expired">
      <EmptyState icon={CalendarX2} title={t('p.subExpired.title')} description={audience === 'org' ? t('p.subExpired.org') : t('p.subExpired.platform')} compact={compact} />
    </div>
  );
}

/**
 * A close-out view (PHASE3_CLOSEOUT_CONTRACT) whose endpoint the connected backend does not serve yet (404): said
 * plainly instead of an error, so the rest of the console keeps working until the backend lands.
 */
export function PendingBackendState({ compact }: { compact?: boolean }) {
  return (
    <div data-testid="pending-backend">
      <EmptyState icon={Hourglass} title={t('p.pending.title')} description={t('p.pending.body')} compact={compact} />
    </div>
  );
}

export function ErrorState({ error, onRetry, title, compact, missingAsPending }: { error: unknown; onRetry?: () => void; title?: string; compact?: boolean; missingAsPending?: boolean }) {
  const inRouter = useInRouterContext();
  if (missingAsPending && isMissingEndpoint(error)) return <PendingBackendState compact={compact} />;
  if (isSubscriptionExpired(error)) return <SubscriptionExpiredState compact={compact} />;
  if (isForbidden(error)) return <ForbiddenState compact={compact} error={error} />;
  const range = yearRangeOfError(error);
  if (inRouter && range) return <AddressDateState error={error} range={range} compact={compact} onRetry={onRetry} title={title} />;
  return <PlainErrorState error={error} onRetry={onRetry} title={title} compact={compact} />;
}

/**
 * Phase 11 §13.B0: a read refused because a date of the address (`?from=2300-01-01`, `?date=…`) is outside the server's
 * year range is no broken page: it says which date and offers the screen without it (only those dates are removed from
 * the address, the other filters stay). Without such a date in the address it is the plain error with the server's
 * words.
 */
function AddressDateState({ error, range, compact, onRetry, title }: { error: unknown; range: { min: number; max: number }; compact?: boolean; onRetry?: () => void; title?: string }) {
  const [params, setParams] = useSearchParams();
  const culprits = [...params.entries()].filter(([, v]) => {
    const y = /^(\d{4,})-\d{2}(?:-\d{2})?(?:T.*)?$/.exec(v)?.[1];
    return y !== undefined && (Number(y) < range.min || Number(y) > range.max);
  });
  if (!culprits.length) return <PlainErrorState error={error} onRetry={onRetry} title={title} compact={compact} />;
  const drop = () =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      for (const [k] of culprits) next.delete(k);
      return next;
    });
  return (
    <div className={compact ? '' : 'p-4'} data-testid="address-date-state">
      <Callout
        tone="warning"
        title={tn('p11.addressDate.title', culprits.length)}
        action={
          <Button size="xs" icon={CalendarX2} onClick={drop} data-testid="address-date-clear">
            {tn('p11.addressDate.clear', culprits.length)}
          </Button>
        }
      >
        {tn('p11.addressDate.body', culprits.length, { dates: culprits.map(([, v]) => v).join(', '), min: range.min, max: range.max })}
      </Callout>
    </div>
  );
}

/** The year range a VALIDATION_FAILED names when every one of its issues is a date outside it (§13.B0), else null. */
function yearRangeOfError(error: unknown): { min: number; max: number } | null {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED' || !Array.isArray(error.details) || !error.details.length) return null;
  const ranges = (error.details as { message?: unknown }[]).map((d) => yearRangeOf(typeof d?.message === 'string' ? d.message : null));
  return ranges.every(Boolean) ? ranges[0] : null;
}

function PlainErrorState({ error, onRetry, title, compact }: { error: unknown; onRetry?: () => void; title?: string; compact?: boolean }) {
  const v = platformErrorView(error);
  return (
    <div className={compact ? '' : 'p-4'} data-testid="error-state" data-code={v.code}>
      <Callout
        tone={v.tone ?? 'danger'}
        title={title ?? v.title}
        action={
          onRetry ? (
            <Button size="xs" icon={RefreshCw} onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : undefined
        }
      >
        {v.message}
        {v.upgradeHint && <p className="mt-1" data-testid="upgrade-hint">{t('err.upgradeHint')}</p>}
      </Callout>
    </div>
  );
}

/** Renders loading / error / empty / content for one async resource. */
export function Async<T>({
  state,
  children,
  isEmpty,
  empty,
  errorTitle,
  missingAsPending,
}: {
  state: AsyncState<T>;
  children: (data: T) => ReactNode;
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  errorTitle?: string;
  /** A 404 means the backend does not serve this close-out view yet (PendingBackendState). */
  missingAsPending?: boolean;
}) {
  if (state.error && !state.data) return <ErrorState error={state.error} onRetry={state.reload} title={errorTitle} missingAsPending={missingAsPending} />;
  if (state.data === undefined) return <LoadingState />;
  if (isEmpty?.(state.data)) return <>{empty ?? <EmptyState title={t('p.empty')} compact />}</>;
  return <>{children(state.data)}</>;
}

/**
 * Inline action error (keeps the dialog / form open). An answer about an earlier attempt of the same action
 * (beatplan_back P11-K25 / K27) is no failure: ALREADY_SAVED closes the dialog or drawer around it (the app announces it
 * and loads the lists again, src/api/saveEvents); RESULT_UNKNOWN asks to check the list first and offers to load it.
 */
/**
 * `onAlreadySaved`: what a page-level form does when its save is answered 409 ALREADY_SAVED — what a success does
 * (reset, go on, go back to the list), so nobody presses Save again on a form that is already saved (review of
 * eeab479). In a dialog or drawer without it, the overlay closes. Run once per error.
 */
export function ActionError({ error, onAlreadySaved }: { error: unknown; onAlreadySaved?: () => void }) {
  const claimed = useClaimedFieldPaths();
  const close = useOverlayClose();
  const v = error ? platformErrorView(error) : null;
  const done = useRef<(() => void) | null>(null);
  useEffect(() => {
    done.current = onAlreadySaved ?? close ?? null;
  });
  const saved = v?.outcome === 'ALREADY_SAVED';
  useEffect(() => {
    if (saved) done.current?.();
  }, [error, saved]);
  if (!error || !v) return null;
  // §13.B0: issues a field of the form shows itself (Field `path`) are not repeated here.
  const listed = v.fields ? Object.entries(v.fields).filter(([k]) => !claimed.has(k)) : [];
  const allAtFields = Boolean(v.fields) && listed.length === 0;
  return (
    <Callout
      tone={v.tone ?? 'danger'}
      title={v.title}
      className="mt-3"
      action={
        v.outcome === 'RESULT_UNKNOWN' ? (
          <Button size="xs" icon={RefreshCw} onClick={reloadAll} data-testid="action-error-reload">
            {t('err.RESULT_UNKNOWN.reload')}
          </Button>
        ) : undefined
      }
    >
      <span data-testid="action-error" data-code={v.code} data-outcome={v.outcome}>
        {allAtFields ? t('err.checkMarkedFields') : v.message}
      </span>
      {v.upgradeHint && <p className="mt-1" data-testid="upgrade-hint">{t('err.upgradeHint')}</p>}
      {listed.length > 0 && (
        <ul className="mt-1 list-disc pl-4">
          {listed.map(([k, m]) => (
            <li key={k}>
              <span className="font-mono">{k}</span>: {m}
            </li>
          ))}
        </ul>
      )}
    </Callout>
  );
}

/**
 * Phase 11 §13.B0: a form whose last save failed with field issues shows each at its field (`Field path=…`) and lists
 * only the rest in its ActionError. Wrap the form's fields and its ActionError.
 */
export function FormErrors({ error, children }: { error: unknown; children: ReactNode }) {
  const messages = useMemo(() => (error instanceof ApiError && error.code === 'VALIDATION_FAILED' ? platformErrorView(error).fields : undefined), [error]);
  return <ServerFieldErrors messages={messages}>{children}</ServerFieldErrors>;
}

/** `value` after it has not changed for `ms` (search boxes). */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/* ---------------- URL filters ---------------- */
/**
 * Filters kept in the URL (W-M4): `get(k)` reads one, `set(k, v)` / `setMany({...})` write and go back to page 1,
 * `reset(keep)` clears every filter except the `keep` keys (e.g. the selected tab).
 */
export function useUrlFilters(pageKey = 'page') {
  const [params, setParams] = useSearchParams();
  const get = useCallback((k: string) => params.get(k) ?? '', [params]);
  const setMany = useCallback(
    (patch: Record<string, string>) =>
      setParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v) n.set(k, v);
            else n.delete(k);
          }
          n.delete(pageKey);
          return n;
        },
        { replace: true },
      ),
    [setParams, pageKey],
  );
  const set = useCallback((k: string, v: string) => setMany({ [k]: v }), [setMany]);
  const reset = useCallback(
    (keep: string[] = []) =>
      setParams(
        (prev) => {
          const n = new URLSearchParams();
          for (const k of keep) if (prev.get(k)) n.set(k, prev.get(k)!);
          return n;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { get, set, setMany, reset, params };
}

/* ---------------- exports (E8) ---------------- */
/** Saves a downloaded file in the browser (an object URL on a temporary link). */
export function saveDownload(file: DownloadResult, fallbackName: string) {
  const url = URL.createObjectURL(file.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * "Export CSV" with the screen's current filters. The cap (EXPORT_MAX_ROWS) is explained next to the button; above
 * it the server answers 400 TOO_MANY_ROWS and the message says to narrow the filters.
 */
export function ExportButton({ onExport, fileName, label, testId }: { onExport: () => Promise<DownloadResult>; fileName: string; label?: string; testId?: string }) {
  const [busy, setBusy] = useState(false);
  const hintId = useId();
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      saveDownload(await onExport(), fileName);
      toast.success(t('p.export.done'));
    } catch (e) {
      const v = platformErrorView(e);
      if (isMissingEndpoint(e)) toast.error(t('p.pending.title'), t('p.pending.body'));
      else toast.error(v.title, v.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" icon={Download} loading={busy} onClick={() => void run()} aria-describedby={hintId} data-testid={testId}>
        {label ?? t('p.export.csv')}
      </Button>
      <span id={hintId} className="hidden text-xs text-ink-3 xl:inline">
        {t('p.export.cap', { max: EXPORT_MAX_ROWS.toLocaleString('en-IN') })}
      </span>
    </span>
  );
}

/* ---------------- page-numbered lists ---------------- */
export interface PagedState<T> extends AsyncState<PageResult<T>> {
  /** The answer, only when it belongs to the filters of now (see usePagedReport). */
  current: PageResult<T> | undefined;
  page: number;
  setPage: (p: number) => void;
}

/** Page number kept in the URL (`?page=`), so a reload or a shared link opens the same page (W-M4). */
export function useUrlPage(key = 'page'): [number, (p: number) => void] {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get(key)) || 1);
  const setPage = useCallback(
    (p: number) =>
      setParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          if (p > 1) n.set(key, String(p));
          else n.delete(key);
          return n;
        },
        { replace: true },
      ),
    [key, setParams],
  );
  return [page, setPage];
}

/**
 * A text filter kept in the URL (W-M4): the input updates at once, the URL (and so the query) after `ms` of quiet.
 * Returns `[text, setText, applied]` — `applied` is the committed (URL) value to query with.
 */
export function useUrlText(key: string, ms = 300): [string, (v: string) => void, string] {
  const [params, setParams] = useSearchParams();
  const applied = params.get(key) ?? '';
  const [text, setText] = useState(applied);
  const debounced = useDebounced(text.trim(), ms);
  useEffect(() => {
    if (debounced === applied) return;
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (debounced) n.set(key, debounced);
        else n.delete(key);
        return n;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  // The URL changed from outside (clear filters, back / forward): follow it.
  useEffect(() => {
    if (applied !== debounced) setText(applied);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);
  return [text, setText, applied];
}

/**
 * Loads one page; going back to page 1 whenever `deps` (the filters) change. Pass `pageState` (e.g. from
 * `useUrlPage()`) to keep the page number outside (in the URL).
 */
export function usePaged<T>(fetch: ((page: number) => Promise<PageResult<T>>) | null, deps: unknown[], pageState?: [number, (p: number) => void]): PagedState<T> {
  return usePagedReport(fetch, deps, pageState);
}

/** `usePaged` for a paged result of any shape (e.g. the usage report: totals + rows + paging). */
export function usePagedReport<R>(
  fetch: ((page: number) => Promise<R>) | null,
  deps: unknown[],
  pageState?: [number, (p: number) => void],
): AsyncState<R> & {
  page: number;
  setPage: (p: number) => void;
  /** The answer, only when it belongs to the filters of now (`data` may still be the one of before): for a page whose buttons act on it. */
  current: R | undefined;
} {
  const local = useState(1);
  const [page, setPage] = pageState ?? local;
  const key = JSON.stringify(deps);
  const prev = useRef(key);
  useEffect(() => {
    if (prev.current !== key) {
      prev.current = key;
      setPage(1);
    }
  }, [key]);
  const state = useAsync(fetch ? () => fetch(page).then((answer) => ({ key, answer })) : null, [key, page]);
  return { ...state, data: state.data?.answer, current: state.data?.key === key ? state.data.answer : undefined, page, setPage };
}

export function Pager({ page, pageSize, total, hasMore, onPage, className }: { page: number; pageSize: number; total: number; hasMore: boolean; onPage: (p: number) => void; className?: string }) {
  if (page === 1 && !hasMore) return total > 0 ? <p className={cn('px-4 py-2 text-xs text-ink-3', className)}>{t('p.pager.all', { n: total })}</p> : null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label={t('p.pager.label')} className={cn('flex items-center justify-between gap-2 px-4 py-2', className)}>
      <span className="text-xs text-ink-3" aria-live="polite">
        {t('p.pager.range', { from, to, total })}
      </span>
      <span className="flex gap-1">
        <Button size="xs" variant="ghost" icon={ChevronLeft} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t('p.pager.prev')}
        </Button>
        <Button size="xs" variant="ghost" iconRight={ChevronRight} disabled={!hasMore} onClick={() => onPage(page + 1)}>
          {t('p.pager.next')}
        </Button>
      </span>
    </nav>
  );
}

/* ---------------- reason dialog ---------------- */
export interface ReasonDialogProps {
  /**
   * The confirm was answered 409 ALREADY_SAVED (the first attempt was saved): do what a success does on the page
   * behind the dialog (clear the draft, load again); the dialog then closes as after a success (review of eeab479).
   */
  onAlreadySaved?: () => void;
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  /** Minimum reason length (the backend requires 1, support access 10). */
  minReason?: number;
  reasonLabel?: string;
  /** Pre-filled reason (e.g. "Draft update" for draft saves: the audit still gets one, typing it is optional). */
  defaultReason?: string;
  children?: ReactNode;
  /** Extra validation of the dialog's own fields; false = not ready (the click explains why instead of submitting). */
  canConfirm?: boolean;
  /** Labels of the dialog's own fields that are missing or invalid — listed when the confirm button is pressed (W-M5). */
  missing?: string[];
  onClose: () => void;
  /** Throw to show the error inside the dialog. */
  onConfirm: (reason: string) => Promise<void>;
  /** The dismiss button's text (default "Cancel"); use "Go back" when the action itself is a cancellation. */
  cancelLabel?: string;
  /** A short line next to the buttons that says what the confirm button will do (e.g. the day a job runs for). */
  footerNote?: ReactNode;
}

/**
 * Confirm dialog that collects the audit reason. The confirm button stays enabled: pressing it with missing or invalid
 * fields lists them, marks the reason field and moves focus to the first problem instead of submitting.
 */
export function ReasonDialog({ open, title, description, confirmLabel, cancelLabel, tone = 'primary', minReason = 1, reasonLabel, defaultReason = '', children, canConfirm = true, missing, onClose, onConfirm, footerNote, onAlreadySaved }: ReasonDialogProps) {
  const [reason, setReason] = useState(defaultReason);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [checked, setChecked] = useState(false);
  const id = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const reasonOk = reason.trim().length >= minReason && reason.trim().length <= 500;
  const label = reasonLabel ?? t('p.reason');
  const problems = [...(missing ?? []), ...(!canConfirm && !missing?.length ? [t('p.checkFields')] : []), ...(reasonOk ? [] : [label])];
  const submit = async () => {
    if (busy) return;
    if (problems.length > 0) {
      setChecked(true);
      // Focus the first invalid control (dialog fields first, then the reason).
      requestAnimationFrame(() => {
        const root = bodyRef.current;
        const target = root?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? (reasonOk ? null : root?.querySelector<HTMLElement>(`[id="${id}"]`));
        target?.focus();
      });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      setReason(defaultReason);
      setChecked(false);
    } catch (e) {
      if (isAlreadySaved(e)) {
        // A success of the first attempt: the page behind resets, the dialog closes (the app says "Already saved").
        setReason(defaultReason);
        setChecked(false);
        onAlreadySaved?.();
        onClose();
        return;
      }
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (busy) return;
    setReason(defaultReason);
    setError(null);
    setChecked(false);
    onClose();
  };
  const reasonError = checked && !reasonOk ? (minReason > 1 ? t('p.reasonMin', { n: minReason }) : t('v.reason')) : null;
  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      description={description}
      size="md"
      tone={tone === 'danger' ? 'danger' : 'default'}
      icon={tone === 'danger' ? AlertTriangle : undefined}
      footer={
        <>
          {footerNote ? (
            <span className="mr-auto text-sm text-ink-1" aria-live="polite" data-testid="reason-footer-note">
              {footerNote}
            </span>
          ) : null}
          <Button variant="ghost" onClick={close} disabled={busy}>
            {cancelLabel ?? t('common.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} loading={busy} onClick={() => void submit()} data-testid="reason-confirm">
            {confirmLabel}
          </Button>
        </>
      }
    >
      <FormErrors error={error}>
        <div ref={bodyRef}>
          {children}
          <Field className="mt-3" label={label} required htmlFor={id} error={reasonError} hint={minReason > 1 ? t('p.reasonMin', { n: minReason }) : t('confirm.reasonHint')}>
            <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} aria-required="true" aria-invalid={reasonError ? true : undefined} />
          </Field>
          {checked && problems.length > 0 && (
            <Callout tone="danger" className="mt-3" title={t('p.missing.title')}>
              <span data-testid="dialog-missing">{t('p.missing.body', { fields: problems.join(', ') })}</span>
            </Callout>
          )}
          <ActionError error={error} />
        </div>
      </FormErrors>
    </Dialog>
  );
}

/** Small state holder for "open a reason dialog for this item". */
export function useDialog<T = true>() {
  const [item, setItem] = useState<T | null>(null);
  const open = useCallback((v: T) => setItem(v), []);
  const close = useCallback(() => setItem(null), []);
  return { item, open, close, isOpen: item !== null };
}

/* ---------------- preflight ---------------- */
export function PreflightView({ preflight }: { preflight: PlanPreflight | OverridePreflight }) {
  const plan = 'direction' in preflight ? preflight : null;
  return (
    <section aria-label={t('p.preflight.title')} data-testid="preflight" data-ok={preflight.ok} className="space-y-2 rounded-lg border border-line bg-slate-50 p-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t('p.preflight.title')}</span>
        {plan && <Badge tone={plan.direction === 'DOWNGRADE' ? 'amber' : plan.direction === 'UPGRADE' ? 'green' : 'neutral'}>{codeLabel('p.direction', plan.direction)}</Badge>}
        <Badge tone={preflight.ok ? 'green' : 'red'}>{preflight.ok ? t('p.preflight.ok') : t('p.preflight.blocked')}</Badge>
      </div>
      {preflight.violations.length > 0 && (
        <ul className="space-y-1" aria-label={t('p.preflight.violations')}>
          {preflight.violations.map((v) => (
            <li key={v.featureKey} className={cn('flex items-start gap-2', TEXT_TONE.danger)}>
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                {v.kind === 'MODULE'
                  ? t('p.preflight.moduleData', { module: featureName(v.featureKey), used: v.used })
                  : t('p.preflight.limit', {
                      feature: featureName(v.featureKey),
                      used: v.featureKey === STORAGE_KEY ? t('p10.storage.upTo', { n: v.used }) : v.used,
                      limit: v.newLimit ?? t('p.unlimited'),
                    })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {preflight.modulesLost.length > 0 && (
        <div data-testid="preflight-lost">
          <p>
            <span className="font-medium">{t('p.preflight.lost')}</span> {preflight.modulesLost.map(featureName).join(', ')}
          </p>
          <ul className="mt-1 list-disc pl-5 text-xs text-ink-2">
            <li>{t('p.preflight.lostUsers')}</li>
            <li>{t('p.preflight.lostMobile')}</li>
            <li>{t('p.preflight.lostData')}</li>
          </ul>
        </div>
      )}
      {preflight.modulesGained.length > 0 && (
        <p>
          <span className="font-medium">{t('p.preflight.gained')}</span> {preflight.modulesGained.map(featureName).join(', ')}
        </p>
      )}
      <p className="flex items-center gap-1.5 text-xs text-ink-3">
        <ShieldCheck size={13} aria-hidden /> {t('p.preflight.noDelete')}
      </p>
    </section>
  );
}

/* ---------------- badges ---------------- */
export function TenantStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} label={codeLabel('p.status', status)} />;
}
export function SubStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} label={codeLabel('p.subStatus', status)} />;
}
export function PaymentBadge({ status }: { status: string }) {
  return <StatusBadge status={status === 'NOT_REQUIRED' ? 'SKIPPED' : status === 'WAIVED' ? 'SKIPPED' : status} label={codeLabel('p.payment', status)} />;
}

/* ---------------- diff ---------------- */
export function DiffTable({ before, after, beforeLabel, afterLabel }: { before: unknown; after: unknown; beforeLabel: string; afterLabel: string }) {
  const rows = diffRows(before, after).filter((r) => r.kind !== 'same');
  if (rows.length === 0) return <p className="text-[13px] text-ink-3">{t('p.diff.none')}</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line" data-testid="diff-table">
      <table className="w-full text-left text-xs">
        <caption className="sr-only">{t('p.diff.caption')}</caption>
        <thead>
          <tr className="border-b border-line bg-slate-50 text-ink-3">
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {t('p.diff.field')}
            </th>
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {beforeLabel}
            </th>
            <th scope="col" className="px-2.5 py-1.5 font-medium">
              {afterLabel}
            </th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line last:border-0">
              <td className="px-2.5 py-1.5 align-top text-ink-2">{r.key}</td>
              <td className={cn('px-2.5 py-1.5 align-top break-all', TEXT_TONE.danger)}>{r.before ?? '—'}</td>
              <td className={cn('px-2.5 py-1.5 align-top break-all', TEXT_TONE.success)}>{r.after ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- tenant picker ---------------- */
/** Organization selector for screens that act on one organization (quotas, branding, support access). */
export function TenantPicker({ value, onChange, className, allowAll }: { value: string; onChange: (id: string) => void; className?: string; allowAll?: boolean }) {
  const list = useAsync(() => platformApi.tenants({ pageSize: 100, sort: 'name', order: 'asc' }), []);
  const rows: TenantListRow[] = list.data?.rows ?? [];
  const first = rows[0]?.id;
  useEffect(() => {
    if (!allowAll && !value && first) onChange(first);
  }, [allowAll, value, first, onChange]);
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} compact />;
  return (
    <Select
      aria-label={t('p.pickTenant')}
      value={value}
      onChange={onChange}
      placeholder={list.loading ? t('common.loading') : t('p.pickTenant')}
      options={[...(allowAll ? [{ value: '', label: t('p.allTenants') }] : []), ...rows.map((r) => ({ value: r.id, label: `${r.name} (${r.code})` }))]}
      className={className}
    />
  );
}

/** Organization id → "Name (CODE)" for screens that only carry tenant ids (first 100, by name). */
export function useTenantNames(): Map<string, string> {
  const list = useAsync(() => platformApi.tenants({ pageSize: 100, sort: 'name', order: 'asc' }), []);
  const rows = list.data?.rows;
  return useMemo(() => new Map((rows ?? []).map((r) => [r.id, `${r.name} (${r.code})`])), [rows]);
}

/** Shows one key metric with a label (small, consistent). */
export function Metric({ label, value, hint, testId }: { label: string; value: ReactNode; hint?: ReactNode; testId?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2.5">
      <div className="text-xs text-ink-3">{label}</div>
      <div className="text-lg font-semibold tabular-nums" data-testid={testId}>
        {value}
      </div>
      {hint && <div className="text-xs text-ink-3">{hint}</div>}
    </div>
  );
}

/** Format a decimal money string from the server. */
export function money(amount: string | null | undefined, currency = 'INR'): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return amount;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
}

/** `null` limits are unlimited. */
export function limitText(v: number | null | undefined): string {
  return v === null || v === undefined ? t('p.unlimited') : String(v);
}

/** The storage limit key; its `used` on quota answers is whole GB rounded up (§11.9.8: a started GB counts). */
export const STORAGE_KEY = 'storage_gb';
/** An exact storage figure in GB (`usage.storageGb`): two decimals at most; a few files read "less than 0.01 GB". */
export function fmtGb(gb: number): string {
  if (gb <= 0) return t('p10.storage.gb', { n: '0' });
  if (gb < 0.01) return t('p10.storage.underHundredth');
  return t('p10.storage.gb', { n: String(Math.round(gb * 100) / 100) });
}
/**
 * "{used} of {limit} used" for a limit. Storage: the exact figure when the screen has `usage.storageGb`, else the
 * rounded-up whole GB said as such ("up to 1 GB"), so a few files never read as a whole GB used.
 */
export function usedOfLimit(key: string, used: number, limit: number | null, exactStorageGb?: number | null): string {
  if (key !== STORAGE_KEY) return t('sa.ent.used', { used, limit: limitText(limit) });
  const shown = exactStorageGb !== undefined && exactStorageGb !== null ? fmtGb(exactStorageGb) : t('p10.storage.upTo', { n: used });
  return limit === null ? t('p10.storage.used', { used: shown }) : t('p10.storage.usedOf', { used: shown, limit: t('p10.storage.gb', { n: String(limit) }) });
}

/* ---------------- tone tokens ---------------- */
/** Text colour per semantic tone (use these instead of raw palette classes on the Phase 3 screens). */
export const TEXT_TONE = { danger: 'text-red-700', success: 'text-emerald-800', warning: 'text-amber-800', muted: 'text-ink-3' } as const;

/** Up to two initials from the first letters of the words ("Nova Consumer Products" → "NC"; "Acme" → "AC"). */
export function initials(name: string | null | undefined, fallback = 'BP'): string {
  const words = (name ?? '')
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (words.length === 0) return fallback;
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/* ---------------- platform write access (W-M1) ---------------- */
/** Changes need SUPER_ADMIN (PHASE3_CONTRACT §0); viewers and support see read-only screens. */
export function canWritePlatform(roles: string[] | null | undefined, mock = isMockMode): boolean {
  // No platform session: only the mock-mode sample persona view, which the mock treats as Super Admin.
  if (!roles) return mock;
  return roles.includes('SUPER_ADMIN');
}

export function useCanWritePlatform(): boolean {
  const roles = platformAuth.use((s) => s.user?.roles ?? null);
  return canWritePlatform(roles);
}

/** A Super Admin action button: disabled with an explanation for read-only platform roles. */
export function WriteButton({ disabled, title, ...rest }: ButtonProps) {
  const can = useCanWritePlatform();
  if (can) return <Button disabled={disabled} title={title} {...rest} />;
  return (
    <span className="inline-flex" title={t('p.readOnly.tip')}>
      <Button {...rest} disabled aria-description={t('p.readOnly.tip')} />
    </span>
  );
}

export function WriteIconButton({ disabled, ...rest }: IconButtonProps) {
  const can = useCanWritePlatform();
  if (can) return <IconButton disabled={disabled} {...rest} />;
  return (
    <span className="inline-flex" title={t('p.readOnly.tip')}>
      <IconButton {...rest} disabled aria-description={t('p.readOnly.tip')} />
    </span>
  );
}

/** Shown once at the top of the Super Admin portal for read-only platform roles. */
export function ReadOnlyNotice() {
  const can = useCanWritePlatform();
  if (can) return null;
  return (
    <Callout tone="neutral" icon={Lock} className="mb-4" title={t('p.readOnly.title')}>
      <span data-testid="sa-read-only">{t('p.readOnly.body')}</span>
    </Callout>
  );
}

/* ---------------- idempotency (D3) ---------------- */
/**
 * One Idempotency-Key per user action: the same payload on the same page (a retry of the same submit after a network
 * error, a reopened dialog, a reload) reuses the key while its outcome is open, so the server never applies it twice;
 * a changed payload gets a new key. The key lives in the open-key memory (src/api/keyMemory.ts): the HTTP client ends
 * it with the first definite answer, so after a success the same payload — "Publish all" again later, a second equal
 * payment, the same comment once more — is a new action with a new key, never the replay of the first.
 */
export function useAttemptKey() {
  // Second review of eeab479: the action and the record it is for are part of the key, so two actions with an equal
  // payload (approve / reject with the same note, the same body for two records) never share one.
  return useCallback(
    (action: string, recordId: string | null, payload: unknown) =>
      openKeyFor(`attempt ${typeof location === 'undefined' ? '' : location.pathname} ${action} ${recordId ?? '-'} ${JSON.stringify(payload ?? null)}`),
    [],
  );
}

/** IANA time zones offered in the wizard (the browser's list; a short fallback where it is not available). */
export function timeZoneOptions(current: string): { value: string; label: string }[] {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  if (zones.length === 0) zones = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
  if (current && !zones.includes(current)) zones = [current, ...zones];
  return zones.map((z) => ({ value: z, label: z.replace(/_/g, ' ') }));
}
