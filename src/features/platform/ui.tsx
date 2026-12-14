/**
 * Shared building blocks of the Phase 3 screens: loading / empty / error (with retry) / permission-denied states,
 * page-numbered lists, reason dialogs, preflight results and a before/after diff table.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge, Button, Callout, Dialog, EmptyState, Field, Select, Spinner, StatusBadge, Textarea } from '@/components/ui';
import { diffRows } from '@/features/org-admin/JsonDiff';
import { codeLabel, featureName, isForbidden, platformErrorView } from './errors';
import type { OverridePreflight, PlanPreflight, TenantListRow } from './schemas';
import { platformApi, type PageResult } from './api';

/* ---------------- states ---------------- */
export function LoadingState({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink-3" role="status" aria-live="polite">
      <Spinner /> {label ?? t('common.loading')}
    </div>
  );
}

export function ForbiddenState({ compact }: { compact?: boolean }) {
  return <EmptyState icon={Lock} title={t('p.forbidden.title')} description={t('p.forbidden.body')} compact={compact} />;
}

export function ErrorState({ error, onRetry, title, compact }: { error: unknown; onRetry?: () => void; title?: string; compact?: boolean }) {
  if (isForbidden(error)) return <ForbiddenState compact={compact} />;
  const v = platformErrorView(error);
  return (
    <div className={compact ? '' : 'p-4'} data-testid="error-state" data-code={v.code}>
      <Callout
        tone="danger"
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
      </Callout>
    </div>
  );
}

/** Renders loading / error / empty / content for one async resource. */
export function Async<T>({ state, children, isEmpty, empty, errorTitle }: { state: AsyncState<T>; children: (data: T) => ReactNode; isEmpty?: (data: T) => boolean; empty?: ReactNode; errorTitle?: string }) {
  if (state.error && !state.data) return <ErrorState error={state.error} onRetry={state.reload} title={errorTitle} />;
  if (state.data === undefined) return <LoadingState />;
  if (isEmpty?.(state.data)) return <>{empty ?? <EmptyState title={t('p.empty')} compact />}</>;
  return <>{children(state.data)}</>;
}

/** Inline action error (keeps the dialog / form open). */
export function ActionError({ error }: { error: unknown }) {
  if (!error) return null;
  const v = platformErrorView(error);
  return (
    <Callout tone="danger" title={v.title} className="mt-3">
      <span data-testid="action-error" data-code={v.code}>
        {v.message}
      </span>
      {v.fields && (
        <ul className="mt-1 list-disc pl-4">
          {Object.entries(v.fields).map(([k, m]) => (
            <li key={k}>
              <span className="font-mono">{k}</span>: {m}
            </li>
          ))}
        </ul>
      )}
    </Callout>
  );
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

/* ---------------- page-numbered lists ---------------- */
export interface PagedState<T> extends AsyncState<PageResult<T>> {
  page: number;
  setPage: (p: number) => void;
}

/** Loads one page; going back to page 1 whenever `deps` (the filters) change. */
export function usePaged<T>(fetch: ((page: number) => Promise<PageResult<T>>) | null, deps: unknown[]): PagedState<T> {
  const [page, setPage] = useState(1);
  const key = JSON.stringify(deps);
  const prev = useRef(key);
  useEffect(() => {
    if (prev.current !== key) {
      prev.current = key;
      setPage(1);
    }
  }, [key]);
  const state = useAsync(fetch ? () => fetch(page) : null, [key, page]);
  return { ...state, page, setPage };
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
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  /** Minimum reason length (the backend requires 1, support access 10). */
  minReason?: number;
  reasonLabel?: string;
  children?: ReactNode;
  /** Extra validation of the dialog's own fields; return false to keep the button disabled. */
  canConfirm?: boolean;
  onClose: () => void;
  /** Throw to show the error inside the dialog. */
  onConfirm: (reason: string) => Promise<void>;
}

export function ReasonDialog({ open, title, description, confirmLabel, tone = 'primary', minReason = 1, reasonLabel, children, canConfirm = true, onClose, onConfirm }: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const id = useId();
  const ok = reason.trim().length >= minReason && reason.trim().length <= 500 && canConfirm;
  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      setReason('');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (busy) return;
    setReason('');
    setError(null);
    onClose();
  };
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
          <Button variant="ghost" onClick={close} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} disabled={!ok} loading={busy} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      <Field className="mt-3" label={reasonLabel ?? t('p.reason')} required htmlFor={id} hint={minReason > 1 ? t('p.reasonMin', { n: minReason }) : t('confirm.reasonHint')}>
        <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} aria-required="true" />
      </Field>
      <ActionError error={error} />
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
            <li key={v.featureKey} className="flex items-start gap-2 text-red-800">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                {v.kind === 'MODULE'
                  ? t('p.preflight.moduleData', { module: featureName(v.featureKey), used: v.used })
                  : t('p.preflight.limit', { feature: featureName(v.featureKey), used: v.used, limit: v.newLimit ?? t('p.unlimited') })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {preflight.modulesLost.length > 0 && (
        <p>
          <span className="font-medium">{t('p.preflight.lost')}</span> {preflight.modulesLost.map(featureName).join(', ')}
        </p>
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
              <td className="px-2.5 py-1.5 align-top break-all text-red-800">{r.before ?? '—'}</td>
              <td className="px-2.5 py-1.5 align-top break-all text-emerald-800">{r.after ?? '—'}</td>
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
