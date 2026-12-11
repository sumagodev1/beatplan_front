import type { ReactNode } from 'react';
import { FlaskConical } from 'lucide-react';
import type { Tone } from '@/types';
import { cn } from '@/lib/utils';
import { statusLabel, statusTone, TONE_CLASS, TONE_DOT } from '@/lib/status';

export function Badge({ tone = 'neutral', children, className, dot, icon }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean; icon?: ReactNode }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs leading-4 font-medium whitespace-nowrap ring-1 ring-inset', TONE_CLASS[tone], className)}>
      {dot && <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[tone])} />}
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Status pill driven by the shared status vocabulary. */
export function StatusBadge({ status, label, className, tone }: { status?: string | null; label?: string; className?: string; tone?: Tone }) {
  return (
    <Badge tone={tone ?? statusTone(status)} dot className={className}>
      {label ?? statusLabel(status)}
    </Badge>
  );
}

export function Dot({ tone = 'neutral', pulse, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex h-2 w-2 shrink-0', className)}>
      {pulse && <span className={cn('absolute inset-0 animate-pulse-ring rounded-full', TONE_DOT[tone])} />}
      <span className={cn('relative h-2 w-2 rounded-full', TONE_DOT[tone])} />
    </span>
  );
}

/** Marks a control/screen whose effect is simulated in this frontend-only build. */
export function SimulatedBadge({ label = 'Simulated', className, title }: { label?: string; className?: string; title?: string }) {
  return (
    <span
      title={title ?? 'Frontend demo — no backend call is made. The effect is simulated in local state.'}
      className={cn('inline-flex items-center gap-1 rounded-md border border-dashed border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[11px] leading-4 font-medium text-slate-600', className)}
    >
      <FlaskConical size={11} aria-hidden />
      {label}
    </span>
  );
}

export function Tag({ children, onRemove, className }: { children: ReactNode; onRemove?: () => void; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-ink-2', className)}>
      {children}
      {onRemove && (
        <button type="button" onClick={onRemove} className="-mr-0.5 rounded text-ink-4 hover:text-ink" aria-label="Remove">
          ×
        </button>
      )}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line-strong bg-slate-50 px-1 font-mono text-[10px] text-ink-3">{children}</kbd>;
}
