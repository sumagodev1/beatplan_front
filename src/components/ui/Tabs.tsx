import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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
  // Scroll cue: fade the edge(s) where more tabs are hidden (narrow screens).
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const update = () => setEdges({ left: list.scrollLeft > 2, right: list.scrollLeft + list.clientWidth < list.scrollWidth - 2 });
    update();
    list.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(list);
    return () => {
      list.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [items.length]);
  return (
    <div className={cn('relative', className)} data-scroll-left={edges.left || undefined} data-scroll-right={edges.right || undefined}>
      {edges.left && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 w-8 bg-gradient-to-r from-canvas to-transparent" />}
      {edges.right && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-10 w-8 bg-gradient-to-l from-canvas to-transparent" data-testid="tabs-more" />}
      <div ref={listRef} className="-mb-px flex gap-1 overflow-x-auto border-b border-line" role="tablist">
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
                  active ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-ink-3 hover:border-brand-200 hover:text-ink',
                )}
              >
                {it.icon && <it.icon size={15} aria-hidden />}
                {it.label}
                {it.count !== undefined && (
                  <span className={cn('rounded-full px-1.5 text-[11px] leading-4 tabular', active ? 'bg-mint-strong text-brand-700' : 'bg-slate-100 text-ink-3')}>{it.count}</span>
                )}
              </button>
            );
          })}
      </div>
    </div>
  );
}

/** Segmented control for compact view switches (list / board, day / week). */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
  className,
  size = 'md',
  ariaLabel,
  testId,
  arrowsChoose = false,
}: {
  options: { key: K; label: ReactNode; icon?: LucideIcon }[];
  value: K;
  onChange: (k: K) => void;
  className?: string;
  size?: 'sm' | 'md';
  /** The name of the group for a screen reader. */
  ariaLabel?: string;
  testId?: string;
  /**
   * Arrow keys choose the next option at once (the radio group's own way). Off by default: most choices load data,
   * reset a form or change a value, so the arrows only move the focus and Space or Enter chooses.
   */
  arrowsChoose?: boolean;
}) {
  return (
    <div className={cn('inline-flex shrink-0 rounded-xl bg-mint p-1 ring-1 ring-mint-strong ring-inset', className)} role="radiogroup" aria-label={ariaLabel} data-testid={testId}>
      {options.map((o, i) => {
        const active = o.key === value;
        // a radio group: one stop for Tab (the chosen one, else the first); arrows move to the next or previous one
        const stop = active || (i === 0 && !options.some((x) => x.key === value));
        const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
          const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          const n = (i + by + options.length) % options.length;
          if (arrowsChoose) onChange(options[n]!.key);
          (e.currentTarget.parentElement?.children[n] as HTMLElement | undefined)?.focus();
        };
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={stop ? 0 : -1}
            onKeyDown={onKeyDown}
            onClick={() => onChange(o.key)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors',
              size === 'sm' ? 'h-6 px-2 text-xs' : 'h-7 px-3 text-[13px]',
              active ? 'bg-surface text-brand-700 shadow-xs' : 'text-ink-2 hover:text-ink',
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
