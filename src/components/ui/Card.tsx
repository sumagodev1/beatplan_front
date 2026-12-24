import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Card({
  children,
  className,
  padded = true,
  as: As = 'section',
  'data-testid': testId,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
  as?: 'section' | 'div' | 'article';
  'data-testid'?: string;
}) {
  return (
    // data-date-scope: a save button in the card checks its date fields (GAPS P10-W49)
    <As className={cn('rounded-2xl border border-line/70 bg-surface shadow-card', padded && 'p-5', className)} data-testid={testId} data-date-scope="">
      {children}
    </As>
  );
}

/** Dark brand feature card (white text) — hero summaries and promotional panels. */
export function HeroCard({ children, className, as: As = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'aside' }) {
  return <As className={cn('on-dark relative overflow-hidden rounded-3xl bg-hero p-6 text-white shadow-soft', className)}>{children}</As>;
}

/** Rounded icon chip: teal line icon on a mint tile (or white-on-hero with tone="hero"). */
export function IconChip({ icon: Icon, size = 'md', tone = 'mint', className }: { icon: LucideIcon; size?: 'sm' | 'md' | 'lg'; tone?: 'mint' | 'surface' | 'hero'; className?: string }) {
  const dims = size === 'sm' ? 'h-8 w-8 rounded-lg' : size === 'lg' ? 'h-11 w-11 rounded-2xl' : 'h-9 w-9 rounded-xl';
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center',
        dims,
        tone === 'mint' && 'bg-mint text-brand-700',
        tone === 'surface' && 'bg-surface text-brand-700 shadow-card',
        tone === 'hero' && 'bg-white/12 text-white',
        className,
      )}
      aria-hidden
    >
      <Icon size={size === 'sm' ? 15 : size === 'lg' ? 20 : 17} strokeWidth={1.9} />
    </span>
  );
}

export function CardHeader({ title, description, actions, icon: Icon, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; icon?: LucideIcon; className?: string }) {
  return (
    <div className={cn('mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2', className)}>
      <div className="flex min-w-0 items-start gap-2">
        {Icon && <IconChip icon={Icon} size="sm" className="-mt-0.5" />}
        <div className="min-w-0">
          <h3 className="text-[15px] leading-6 font-semibold">{title}</h3>
          {description && <p className="text-[13px] text-ink-3">{description}</p>}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2" data-date-scope="toolbar">
          {actions}
        </div>
      )}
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
    <section className={cn('flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line/70 bg-surface shadow-card', className)} data-date-scope="">
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] leading-6 font-semibold">{title}</h2>}
            {description && <p className="text-[13px] text-ink-3">{description}</p>}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2" data-date-scope="toolbar">
              {actions}
            </div>
          )}
        </div>
      )}
      <div className={cn('min-w-0 flex-1', bodyClassName)}>{children}</div>
      {footer && <div className="border-t border-line px-5 py-2.5">{footer}</div>}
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
      className={cn(
        'flex min-w-0 flex-col rounded-2xl bg-mint p-4 text-left ring-1 ring-mint-strong ring-inset',
        onClick && 'transition-[box-shadow,background-color] hover:bg-mint-strong/60 hover:shadow-soft',
        className,
      )}
    >
      {Icon && <IconChip icon={Icon} size="sm" tone="surface" className="mb-2.5" />}
      <span className="min-w-0 truncate text-[13px] font-medium text-ink-2">{label}</span>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="tabular text-2xl leading-8 font-bold tracking-tight text-ink">{value}</span>
        {delta && (
          <span className={cn('inline-flex items-center text-xs font-medium', (delta.good ?? delta.direction === 'up') ? 'text-emerald-700' : 'text-red-700')}>
            {delta.direction === 'up' ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {delta.value}
          </span>
        )}
      </div>
      {hint && <div className="mt-0.5 truncate text-xs text-ink-2">{hint}</div>}
      {footer && <div className="mt-2">{footer}</div>}
    </Comp>
  );
}

export function KeyValue({ items, cols = 2, className }: { items: { label: ReactNode; value: ReactNode; full?: boolean }[]; cols?: 1 | 2 | 3 | 4; className?: string }) {
  return (
    <dl
      className={cn(
        'grid gap-x-6 gap-y-3',
        cols === 1 && 'grid-cols-1',
        cols === 2 && 'grid-cols-1 sm:grid-cols-2',
        cols === 3 && 'grid-cols-1 sm:grid-cols-3',
        cols === 4 && 'grid-cols-2 lg:grid-cols-4',
        className,
      )}
    >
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
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 hidden w-60 -translate-x-1/2 rounded-lg bg-hero px-2.5 py-1.5 text-xs font-normal text-white shadow-pop group-hover:block"
      >
        {children}
      </span>
    </span>
  );
}
