import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { LucideIcon } from 'lucide-react';
import { Check, ChevronRight } from 'lucide-react';
import type { Tone } from '@/types';
import { cn, hashString, initials } from '@/lib/utils';
import { TONE_DOT } from '@/lib/status';

const AVATAR_BG = ['bg-brand-100 text-brand-800', 'bg-emerald-100 text-emerald-800', 'bg-amber-100 text-amber-900', 'bg-violet-100 text-violet-800', 'bg-sky-100 text-sky-800', 'bg-rose-100 text-rose-800', 'bg-teal-100 text-teal-800', 'bg-slate-200 text-slate-800'];

export function Avatar({ name, size = 'md', className, ring }: { name: string; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; className?: string; ring?: boolean }) {
  const dims = { xs: 'h-5 w-5 text-[9px]', sm: 'h-7 w-7 text-[11px]', md: 'h-8 w-8 text-xs', lg: 'h-10 w-10 text-sm', xl: 'h-14 w-14 text-lg' }[size];
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none', dims, AVATAR_BG[hashString(name) % AVATAR_BG.length], ring && 'ring-2 ring-surface', className)} aria-hidden>
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ names, max = 4, size = 'sm' }: { names: string[]; max?: number; size?: 'xs' | 'sm' }) {
  return (
    <span className="inline-flex -space-x-1.5">
      {names.slice(0, max).map((n, i) => (
        <span key={i} title={n}>
          <Avatar name={n} size={size} ring />
        </span>
      ))}
      {names.length > max && <span className={cn('inline-flex items-center justify-center rounded-full bg-slate-100 font-medium text-ink-3 ring-2 ring-surface', size === 'xs' ? 'h-5 w-5 text-[9px]' : 'h-7 w-7 text-[11px]')}>+{names.length - max}</span>}
    </span>
  );
}

export interface Crumb {
  label: ReactNode;
  to?: string;
}

export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={cn('flex flex-wrap items-center gap-1 text-xs text-ink-3', className)}>
      {items.map((c, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <ChevronRight size={12} className="text-ink-4" aria-hidden />}
          {c.to ? (
            <Link to={c.to} className="hover:text-ink hover:underline">
              {c.label}
            </Link>
          ) : (
            <span className={cn(i === items.length - 1 && 'text-ink-2')}>{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({ title, description, actions, breadcrumbs, badge, className, icon: Icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; breadcrumbs?: Crumb[]; badge?: ReactNode; className?: string; icon?: LucideIcon }) {
  return (
    <header className={cn('mb-5', className)}>
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} className="mb-2" />}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          {Icon && (
            <span className="mt-0.5 hidden h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-mint text-brand-700 ring-1 ring-mint-strong ring-inset sm:flex">
              <Icon size={19} strokeWidth={1.9} aria-hidden />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] leading-8 font-bold tracking-tight">{title}</h1>
              {badge}
            </div>
            {description && <p className="mt-0.5 max-w-3xl text-[13px] text-ink-3">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** A row of filters above a table/chart (dataviz: filters live in one row above the content). */
export function FilterBar({ children, className, right }: { children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {children}
      {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export interface StepItem {
  key: string;
  label: string;
  description?: string;
}

/** `reachable`: highest step index that may be opened by clicking (default: the current one — only going back). */
export function Stepper({ steps, current, onStepClick, reachable, className }: { steps: StepItem[]; current: number; onStepClick?: (i: number) => void; reachable?: number; className?: string }) {
  const maxStep = Math.max(current, reachable ?? current);
  return (
    <ol className={cn('flex flex-col gap-1', className)}>
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.key}>
            <button
              type="button"
              disabled={!onStepClick || i > maxStep}
              aria-current={active ? 'step' : undefined}
              onClick={() => onStepClick?.(i)}
              className={cn('flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left', active && 'bg-mint', !active && onStepClick && i <= maxStep && 'hover:bg-slate-50')}
            >
              <span
                className={cn(
                  'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  done ? 'bg-brand-600 text-white' : active ? 'bg-surface text-brand-700 ring-2 ring-brand-600' : 'bg-slate-100 text-ink-3',
                )}
              >
                {done ? <Check size={13} /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn('block text-[13px] font-medium', active ? 'text-brand-800' : done ? 'text-ink' : 'text-ink-3')}>{s.label}</span>
                {s.description && <span className="block text-xs text-ink-3">{s.description}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Horizontal stepper for compact headers; with `onStepClick` the steps up to `reachable` are buttons. */
export function StepperBar({ steps, current, onStepClick, reachable, label }: { steps: string[]; current: number; onStepClick?: (i: number) => void; reachable?: number; label?: string }) {
  const maxStep = Math.max(current, reachable ?? current);
  return (
    <ol className="flex items-center gap-2 overflow-x-auto" tabIndex={0} aria-label={label}>
      {steps.map((s, i) => {
        const inner = (
          <>
            <span className={cn('flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold', i < current ? 'bg-brand-600 text-white' : i === current ? 'ring-2 ring-brand-600 text-brand-700' : 'bg-slate-100 text-ink-3')}>
              {i < current ? <Check size={11} aria-hidden /> : i + 1}
            </span>
            <span className={cn('text-xs font-medium', i === current ? 'text-ink' : 'text-ink-3')}>{s}</span>
          </>
        );
        return (
          <li key={s} className="flex shrink-0 items-center gap-2" aria-current={i === current ? 'step' : undefined}>
            {onStepClick ? (
              <button type="button" disabled={i > maxStep || i === current} onClick={() => onStepClick(i)} className="flex min-h-6 items-center gap-2 rounded-md px-1 py-0.5 hover:bg-slate-50 disabled:cursor-default disabled:hover:bg-transparent">
                {inner}
              </button>
            ) : (
              inner
            )}
            {i < steps.length - 1 && <span className="h-px w-6 bg-line-strong" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

export interface TimelineItem {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  body?: ReactNode;
  tone?: Tone;
  icon?: LucideIcon;
}

export function Timeline({ items, className }: { items: TimelineItem[]; className?: string }) {
  return (
    <ol className={cn('relative', className)}>
      {items.map((it, i) => (
        <li key={it.id} className="relative flex gap-3 pb-4 last:pb-0">
          {i < items.length - 1 && <span className="absolute top-5 bottom-0 left-[9px] w-px bg-line" aria-hidden />}
          <span className="relative z-[1] mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface ring-1 ring-line">
            {it.icon ? <it.icon size={11} className="text-ink-3" /> : <span className={cn('h-2 w-2 rounded-full', TONE_DOT[it.tone ?? 'neutral'])} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] leading-5 text-ink">{it.title}</div>
            {it.meta && <div className="text-xs text-ink-3">{it.meta}</div>}
            {it.body && <div className="mt-1 text-[13px] text-ink-2">{it.body}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Divider({ label, className }: { label?: ReactNode; className?: string }) {
  if (!label) return <hr className={cn('border-line', className)} />;
  return (
    <div className={cn('flex items-center gap-3 text-xs text-ink-3', className)}>
      <span className="h-px flex-1 bg-line" />
      {label}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** Section heading inside forms / settings pages. */
export function SectionTitle({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex flex-wrap items-end justify-between gap-2', className)}>
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <p className="text-xs text-ink-3">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** Simple list row used in side lists (approvals, notifications). */
export function ListRow({ title, subtitle, left, right, onClick, active, className }: { title: ReactNode; subtitle?: ReactNode; left?: ReactNode; right?: ReactNode; onClick?: () => void; active?: boolean; className?: string }) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn('flex w-full items-center gap-3 px-4 py-2.5 text-left', onClick && 'hover:bg-mint/60', active && 'bg-mint hover:bg-mint', className)}
    >
      {left}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-ink">{title}</div>
        {subtitle && <div className="truncate text-xs text-ink-3">{subtitle}</div>}
      </div>
      {right}
    </Comp>
  );
}
