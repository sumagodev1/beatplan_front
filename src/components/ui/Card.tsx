import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Card({ children, className, padded = true, as: As = 'section' }: { children: ReactNode; className?: string; padded?: boolean; as?: 'section' | 'div' | 'article' }) {
  return <As className={cn('rounded-xl border border-line bg-surface shadow-card', padded && 'p-4', className)}>{children}</As>;
}

export function CardHeader({
  title,
  description,
  actions,
  icon: Icon,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div className={cn('mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2', className)}>
      <div className="flex min-w-0 items-start gap-2">
        {Icon && <Icon size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />}
        <div className="min-w-0">
          <h3 className="text-[15px] leading-6 font-semibold">{title}</h3>
          {description && <p className="text-[13px] text-ink-3">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Card with a header strip and a flush body — for tables and lists. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  footer,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  footer?: ReactNode;
}) {
  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface shadow-card', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h3 className="text-[15px] leading-6 font-semibold">{title}</h3>}
            {description && <p className="text-[13px] text-ink-3">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={cn('min-w-0 flex-1', bodyClassName)}>{children}</div>
      {footer && <div className="border-t border-line px-4 py-2.5">{footer}</div>}
    </section>
  );
}

export interface StatCardProps {
  label: string;
  value: ReactNode;
  icon?: LucideIcon;
  hint?: ReactNode;
  delta?: { value: string; direction: 'up' | 'down'; good?: boolean } | null;
  onClick?: () => void;
  className?: string;
  footer?: ReactNode;
}

/** Compact KPI tile — a hero number with context (dataviz: "sometimes the answer is not a chart"). */
export function StatCard({ label, value, icon: Icon, hint, delta, onClick, className, footer }: StatCardProps) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface p-3.5 text-left shadow-card', onClick && 'transition-colors hover:border-brand-300', className)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-ink-3">{label}</span>
        {Icon && <Icon size={16} className="shrink-0 text-ink-4" aria-hidden />}
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="tabular text-2xl leading-8 font-semibold tracking-tight">{value}</span>
        {delta && (
          <span className={cn('inline-flex items-center text-xs font-medium', (delta.good ?? delta.direction === 'up') ? 'text-emerald-700' : 'text-red-700')}>
            {delta.direction === 'up' ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {delta.value}
          </span>
        )}
      </div>
      {hint && <div className="mt-0.5 truncate text-xs text-ink-3">{hint}</div>}
      {footer && <div className="mt-2">{footer}</div>}
    </Comp>
  );
}

export function KeyValue({ items, cols = 2, className }: { items: { label: ReactNode; value: ReactNode; full?: boolean }[]; cols?: 1 | 2 | 3 | 4; className?: string }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-3', cols === 1 && 'grid-cols-1', cols === 2 && 'grid-cols-1 sm:grid-cols-2', cols === 3 && 'grid-cols-1 sm:grid-cols-3', cols === 4 && 'grid-cols-2 lg:grid-cols-4', className)}>
      {items.map((it, i) => (
        <div key={i} className={cn('min-w-0', it.full && 'col-span-full')}>
          <dt className="text-xs font-medium text-ink-3">{it.label}</dt>
          <dd className="mt-0.5 text-sm break-words text-ink">{it.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function InfoTip({ children }: { children: ReactNode }) {
  return (
    <span className="group relative inline-flex align-middle">
      <Info size={13} className="text-ink-4" aria-hidden />
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 hidden w-60 -translate-x-1/2 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-normal text-white shadow-pop group-hover:block">
        {children}
      </span>
    </span>
  );
}
