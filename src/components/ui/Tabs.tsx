import { useEffect, useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface TabItem<K extends string = string> {
  key: K;
  label: ReactNode;
  icon?: LucideIcon;
  count?: number;
  hidden?: boolean;
}

/** Underline tabs for page sections. */
export function Tabs<K extends string>({ items, value, onChange, className, size = 'md' }: { items: TabItem<K>[]; value: K; onChange: (k: K) => void; className?: string; size?: 'sm' | 'md' }) {
  const listRef = useRef<HTMLDivElement>(null);
  // Keep the active tab visible when the tab strip scrolls horizontally (narrow screens).
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !active) return;
    const l = active.offsetLeft - list.offsetLeft;
    if (l < list.scrollLeft) list.scrollLeft = l - 8;
    else if (l + active.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = l + active.offsetWidth - list.clientWidth + 8;
  }, [value]);
  return (
    <div ref={listRef} className={cn('-mb-px flex gap-1 overflow-x-auto border-b border-line', className)} role="tablist">
      {items
        .filter((i) => !i.hidden)
        .map((it) => {
          const active = it.key === value;
          return (
            <button
              key={it.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(it.key)}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 font-medium whitespace-nowrap transition-colors',
                size === 'sm' ? 'h-9 text-[13px]' : 'h-10 text-sm',
                active ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-3 hover:border-line-strong hover:text-ink',
              )}
            >
              {it.icon && <it.icon size={15} aria-hidden />}
              {it.label}
              {it.count !== undefined && (
                <span className={cn('rounded-full px-1.5 text-[11px] leading-4 tabular', active ? 'bg-brand-100 text-brand-700' : 'bg-slate-100 text-ink-3')}>{it.count}</span>
              )}
            </button>
          );
        })}
    </div>
  );
}

/** Segmented control for compact view switches (list / board, day / week). */
export function Segmented<K extends string>({ options, value, onChange, className, size = 'md' }: { options: { key: K; label: ReactNode; icon?: LucideIcon }[]; value: K; onChange: (k: K) => void; className?: string; size?: 'sm' | 'md' }) {
  return (
    <div className={cn('inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5', className)} role="radiogroup">
      {options.map((o) => {
        const active = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.key)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors',
              size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-3 text-[13px]',
              active ? 'bg-surface text-ink shadow-card' : 'text-ink-3 hover:text-ink',
            )}
          >
            {o.icon && <o.icon size={14} aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
