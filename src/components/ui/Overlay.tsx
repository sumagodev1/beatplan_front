import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

function useLockScroll(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [active]);
}

function useEscape(active: boolean, onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') ref.current();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [active]);
}

function useAutoFocus(active: boolean, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active || !ref.current) return;
    const el = ref.current.querySelector<HTMLElement>('[data-autofocus], input:not([type=hidden]):not([disabled]), textarea, select, button:not([data-close])');
    el?.focus({ preventScroll: true });
  }, [active, ref]);
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  icon?: LucideIcon;
  tone?: 'default' | 'danger';
  bodyClassName?: string;
}

const DIALOG_W = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl', '2xl': 'max-w-6xl' };

export function Dialog({ open, onClose, title, description, children, footer, size = 'md', icon: Icon, tone = 'default', bodyClassName }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLockScroll(open);
  useEscape(open, onClose);
  useAutoFocus(open, ref);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className={cn('relative flex max-h-[92vh] w-full animate-fade-in flex-col rounded-t-2xl bg-surface shadow-pop sm:rounded-xl', DIALOG_W[size])}
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          {Icon && (
            <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', tone === 'danger' ? 'bg-red-50 text-red-600' : 'bg-brand-50 text-brand-700')}>
              <Icon size={17} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-base leading-6 font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
          </div>
          <button data-close type="button" onClick={onClose} className="-mr-1 rounded-md p-1 text-ink-4 hover:bg-slate-100 hover:text-ink" aria-label="Close dialog">
            <X size={18} />
          </button>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', bodyClassName)}>{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: 'sm' | 'md' | 'lg' | 'xl';
  headerExtra?: ReactNode;
}

const DRAWER_W = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' };

export function Drawer({ open, onClose, title, description, children, footer, width = 'md', headerExtra }: DrawerProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLockScroll(open);
  useEscape(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} aria-hidden />
      <aside ref={ref} role="dialog" aria-modal="true" className={cn('relative flex h-full w-full min-w-0 animate-slide-in flex-col overflow-hidden bg-surface shadow-pop', DRAWER_W[width])}>
        <div className="border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-base leading-6 font-semibold">{title}</h2>
              {description && <div className="mt-0.5 text-[13px] text-ink-3">{description}</div>}
            </div>
            <button type="button" onClick={onClose} className="-mr-1 rounded-md p-1 text-ink-4 hover:bg-slate-100 hover:text-ink" aria-label="Close panel">
              <X size={18} />
            </button>
          </div>
          {headerExtra && <div className="mt-3">{headerExtra}</div>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-5 py-3">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: ReactNode;
  icon?: LucideIcon;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  divider?: boolean;
}

/** Dropdown menu anchored to its trigger; positioned with fixed coordinates so it escapes overflow containers. */
export function Menu({ trigger, items, align = 'end', width = 220, header }: { trigger: (props: { onClick: () => void; 'aria-expanded': boolean }) => ReactNode; items: MenuItem[]; align?: 'start' | 'end'; width?: number; header?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    const left = align === 'end' ? Math.max(8, r.right - width) : Math.min(r.left, window.innerWidth - width - 8);
    const estH = Math.min(items.length * 36 + 16 + (header ? 48 : 0), 400);
    const top = r.bottom + 4 + estH > window.innerHeight ? Math.max(8, r.top - estH - 4) : r.bottom + 4;
    setPos({ top, left });
  }, [open, align, width, items.length, header]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (panel.current?.contains(e.target as Node) || anchor.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', () => setOpen(false), { once: true });
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);
  return (
    <>
      <span ref={anchor} className="inline-flex">
        {trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open })}
      </span>
      {open &&
        pos &&
        createPortal(
          <div ref={panel} role="menu" style={{ top: pos.top, left: pos.left, width }} className="fixed z-[80] max-h-[400px] animate-fade-in overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-pop">
            {header && <div className="border-b border-line px-2.5 pt-1.5 pb-2">{header}</div>}
            {items.map((it, i) =>
              it.divider ? (
                <div key={i} className="my-1 border-t border-line" />
              ) : (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  disabled={it.disabled}
                  onClick={() => {
                    setOpen(false);
                    it.onClick?.();
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] disabled:cursor-not-allowed disabled:opacity-50',
                    it.danger ? 'text-red-600 hover:bg-red-50' : 'text-ink hover:bg-slate-50',
                  )}
                >
                  {it.icon && <it.icon size={15} className={it.danger ? 'text-red-500' : 'text-ink-3'} aria-hidden />}
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.hint && <span className="text-xs text-ink-4">{it.hint}</span>}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Lightweight anchored popover (click to toggle). */
export function Popover({ trigger, children, align = 'end', width = 320, open: controlled, onOpenChange }: { trigger: (props: { onClick: () => void; 'aria-expanded': boolean }) => ReactNode; children: ReactNode | ((close: () => void) => ReactNode); align?: 'start' | 'end'; width?: number; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  const [inner, setInner] = useState(false);
  const open = controlled ?? inner;
  const setOpen = (o: boolean) => (onOpenChange ? onOpenChange(o) : setInner(o));
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    const w = Math.min(width, window.innerWidth - 16);
    const left = align === 'end' ? Math.max(8, r.right - w) : Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    setPos({ top: r.bottom + 6, left });
  }, [open, align, width]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (panel.current?.contains(e.target as Node) || anchor.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <span ref={anchor} className="inline-flex min-w-0 max-w-full">
        {trigger({ onClick: () => setOpen(!open), 'aria-expanded': open })}
      </span>
      {open &&
        pos &&
        createPortal(
          <div ref={panel} style={{ top: pos.top, left: pos.left, width: Math.min(width, window.innerWidth - 16) }} className="fixed z-[75] max-h-[75vh] animate-fade-in overflow-y-auto rounded-xl border border-line bg-surface shadow-pop">
            {typeof children === 'function' ? children(() => setOpen(false)) : children}
          </div>,
          document.body,
        )}
    </>
  );
}
