import { useEffect, useId, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, CheckCircle2, Info, Inbox, Loader2, X, XCircle } from 'lucide-react';
import type { Tone } from '@/types';
import { cn } from '@/lib/utils';
import { useConfirmStore, useToasts } from '@/store/toast';
import { Button } from './Button';
import { Dialog } from './Overlay';
import { Field, Textarea } from './Form';
import { t } from '@/i18n';
import { onSaveEvent } from '@/api/saveEvents';

/** `heading`: render the title as a heading (e.g. 'h1' when the state replaces a whole page). */
export function EmptyState({ icon: Icon = Inbox, title, description, action, compact, className, heading }: { icon?: LucideIcon; title: string; description?: ReactNode; action?: ReactNode; compact?: boolean; className?: string; heading?: 'h1' | 'h2' }) {
  const Title = heading ?? 'p';
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'py-8' : 'py-14', className)}>
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-mint text-brand-700 ring-1 ring-mint-strong ring-inset">
        <Icon size={21} strokeWidth={1.8} aria-hidden />
      </span>
      <Title className="text-sm font-medium text-ink">{title}</Title>
      {description && <p className="mt-1 max-w-sm text-[13px] text-ink-3">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const CALLOUT: Record<'info' | 'warning' | 'danger' | 'success' | 'neutral', { cls: string; icon: LucideIcon }> = {
  info: { cls: 'border-sky-200 bg-sky-50 text-sky-900', icon: Info },
  warning: { cls: 'border-amber-200 bg-amber-50 text-amber-900', icon: AlertTriangle },
  danger: { cls: 'border-red-200 bg-red-50 text-red-900', icon: XCircle },
  success: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-900', icon: CheckCircle2 },
  neutral: { cls: 'border-mint-strong bg-mint text-ink-2', icon: Info },
};

export function Callout({ tone = 'info', title, children, icon, action, className, onDismiss }: { tone?: keyof typeof CALLOUT; title?: ReactNode; children?: ReactNode; icon?: LucideIcon; action?: ReactNode; className?: string; onDismiss?: () => void }) {
  const meta = CALLOUT[tone];
  const Icon = icon ?? meta.icon;
  return (
    <div className={cn('flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[13px]', meta.cls, className)} role={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}>
      <Icon size={16} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn(title ? "mt-0.5" : undefined, "opacity-90")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100" aria-label="Dismiss">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

const BAR: Record<Tone, string> = {
  neutral: 'bg-slate-400',
  blue: 'bg-brand-600',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  violet: 'bg-violet-500',
  sky: 'bg-sky-500',
  teal: 'bg-teal-500',
};

/** Thin progress / quota meter. Tone auto-switches to amber ≥ warnAt and red ≥ 100 when `auto`. */
export function Progress({ value, max = 100, tone = 'blue', auto, warnAt = 80, className, size = 'md', label }: { value: number; max?: number; tone?: Tone; auto?: boolean; warnAt?: number; className?: string; size?: 'sm' | 'md'; label?: string }) {
  const pctVal = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const t: Tone = auto ? (pctVal >= 100 ? 'red' : pctVal >= warnAt ? 'amber' : 'green') : tone;
  return (
    <div className={cn('w-full overflow-hidden rounded-full bg-slate-100', size === 'sm' ? 'h-1.5' : 'h-2', className)} role="progressbar" aria-valuenow={Math.round(pctVal)} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? `${Math.round(pctVal)}%`}>
      <div className={cn('h-full rounded-full transition-[width]', BAR[t])} style={{ width: `${pctVal}%` }} />
    </div>
  );
}

/** Quota meter with label "used / limit". */
export function QuotaMeter({ used, limit, label, className }: { used: number; limit: number | null; label?: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        {label && <span className="truncate text-ink-2">{label}</span>}
        <span className={cn('tabular font-medium', limit !== null && used >= limit ? 'text-red-700' : 'text-ink-2')}>
          {used} / {limit ?? '∞'}
        </span>
      </div>
      {limit !== null ? <Progress value={used} max={limit} auto size="sm" /> : <div className="h-1.5 rounded-full bg-slate-100" />}
    </div>
  );
}

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return <Loader2 className={cn('animate-spin text-ink-3', className)} size={18} aria-label={label} />;
}

/* ---------------- Toaster & confirm host (mounted once at the app root) ---------------- */
const TOAST_ICON = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
const TOAST_CLS = { success: 'text-emerald-600', error: 'text-red-600', info: 'text-brand-600', warning: 'text-amber-600' };

export function Toaster() {
  const { items, dismiss, push } = useToasts();
  // beatplan_back P11-K25 / d18d853: a write answered from its first attempt, or already saved — said once for the app.
  useEffect(
    () =>
      onSaveEvent((e) => {
        if (e.kind === 'REPLAYED') push({ tone: 'info', title: t('save.replayed.title'), description: t('save.replayed') });
        if (e.kind === 'ALREADY_SAVED') push({ tone: 'success', title: t('save.alreadySaved.title'), description: t('save.alreadySaved') });
      }),
    [push],
  );
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      {items.map((t) => {
        const Icon = TOAST_ICON[t.tone];
        return (
          <div key={t.id} className="pointer-events-auto flex animate-fade-in items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 shadow-pop">
            <Icon size={17} className={cn('mt-0.5 shrink-0', TOAST_CLS[t.tone])} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-ink">{t.title}</div>
              {t.description && <div className="mt-0.5 text-xs text-ink-3">{t.description}</div>}
            </div>
            <button type="button" onClick={() => dismiss(t.id)} className="rounded p-0.5 text-ink-4 hover:text-ink" aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmHost() {
  const { open, close } = useConfirmStore();
  const [reason, setReason] = useState('');
  const reasonId = useId();
  if (!open) return null;
  const needReason = Boolean(open.requireReason);
  const done = (ok: boolean) => {
    const r = reason.trim();
    setReason('');
    close(ok ? (needReason ? r : 'ok') : false);
  };
  return (
    <Dialog
      open
      onClose={() => done(false)}
      title={open.title}
      size="sm"
      icon={open.tone === 'danger' ? AlertTriangle : Info}
      tone={open.tone === 'danger' ? 'danger' : 'default'}
      footer={
        <>
          <Button onClick={() => done(false)}>{open.cancelLabel ?? t('common.cancel')}</Button>
          <Button variant={open.tone === 'danger' ? 'danger' : 'primary'} disabled={needReason && reason.trim().length < 3} onClick={() => done(true)}>
            {open.confirmLabel ?? t('common.confirm')}
          </Button>
        </>
      }
    >
      {open.message && <p className="text-[13px] text-ink-2">{open.message}</p>}
      {needReason && (
        <Field className="mt-3" label={open.requireReason} required htmlFor={reasonId} hint={open.reasonHint ?? t('confirm.reasonHint')}>
          <Textarea id={reasonId} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder={t('common.required')} aria-required="true" />
        </Field>
      )}
    </Dialog>
  );
}
