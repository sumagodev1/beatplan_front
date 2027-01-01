import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '@/i18n';
import { findIncompleteDate } from './incompleteDate';
import { OverlayCloseContext } from './overlayClose';
import { placeBeside, type Placed } from './place';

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

const FOCUSABLE = 'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute('inert') && el.getClientRects().length > 0);
}

/**
 * Open modal overlays: only the top one handles Escape and traps Tab. The top is the highest layer (dialogs sit
 * above drawers, like their z-index), then the most recently opened — so a dialog opened together with or after a
 * drawer always wins, whatever order React runs their effects in.
 */
const modalStack: { node: HTMLElement; layer: number }[] = [];
const topModal = () => modalStack.reduce<(typeof modalStack)[number] | undefined>((top, m) => (!top || m.layer >= top.layer ? m : top), undefined)?.node;

/**
 * Modal focus management (WCAG 2.4.3 / 2.1.2): on open, focus moves into the overlay (`[data-autofocus]`, else the
 * first field for dialogs, else the overlay itself); Tab / Shift+Tab cycle inside it; Escape closes the top-most
 * overlay only; on close, focus returns to the element that opened it.
 */
function useModalFocus(active: boolean, ref: React.RefObject<HTMLElement | null>, onClose: () => void, initial: 'field' | 'container', layer: number) {
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modalStack.push({ node, layer });
    const target =
      node.querySelector<HTMLElement>('[data-autofocus]') ??
      (initial === 'field' ? node.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([data-close]):not([disabled])') : null) ??
      node;
    target.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (topModal() !== node) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables(node);
      if (items.length === 0) {
        e.preventDefault();
        node.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const inside = current instanceof Node && node.contains(current);
      if (e.shiftKey && (!inside || current === first || current === node)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || current === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const i = modalStack.findIndex((m) => m.node === node);
      if (i >= 0) modalStack.splice(i, 1);
      // Restore focus to the opener when it still exists (and nothing else took focus meanwhile).
      if (opener?.isConnected && (document.activeElement === document.body || document.activeElement === null || node.contains(document.activeElement))) opener.focus({ preventScroll: true });
    };
  }, [active, ref, initial, layer]);
}

/** The footer buttons that act (save, send, delete); Cancel and Back are ghost or secondary. */
const ACTING_VARIANTS = new Set(['primary', 'danger']);
/**
 * GAPS P10-W49 (Phase 11): Chromium reports a date with only some parts cleared as '' (with `validity.badInput`), the
 * same as an empty field, so an optional date would be saved as "not given" without the person noticing. Inside a
 * dialog or drawer an acting footer button is held back while such a date is on it: the date gets the focus and the
 * footer says why. A field emptied completely is not affected. Scoped to the one overlay, never the page.
 */
function useIncompleteDateGuard(ref: RefObject<HTMLElement | null>, open: boolean) {
  const [held, setHeld] = useState(false);
  if (!open && held) setHeld(false);
  const onClickCapture = (e: MouseEvent<HTMLElement>) => {
    const button = (e.target as HTMLElement).closest('button');
    if (!button || !ref.current || !ACTING_VARIANTS.has(button.dataset.variant ?? '')) return;
    const date = findIncompleteDate(ref.current);
    if (!date) {
      if (held) setHeld(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setHeld(true);
    date.focus();
  };
  const message = held ? (
    <p role="alert" className="mr-auto text-xs text-red-700" data-testid="overlay-incomplete-date">
      {t('p11.date.halfCleared')}
    </p>
  ) : null;
  return { onClickCapture, onInputCapture: () => held && setHeld(false), message };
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
  const titleId = useId();
  useLockScroll(open);
  useModalFocus(open, ref, onClose, 'field', 70);
  const dateGuard = useIncompleteDateGuard(ref, open);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onInputCapture={dateGuard.onInputCapture}
        className={cn('relative flex max-h-[92vh] outline-none w-full animate-fade-in flex-col rounded-t-3xl bg-surface shadow-pop sm:rounded-3xl', DIALOG_W[size])}
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          {Icon && (
            <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', tone === 'danger' ? 'bg-red-50 text-red-600' : 'bg-mint text-brand-700')}>
              <Icon size={17} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base leading-6 font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
          </div>
          <button data-close type="button" onClick={onClose} className="-mr-1 rounded-full p-1.5 text-ink-4 hover:bg-mint hover:text-ink" aria-label={t('common.closeDialog')}>
            <X size={18} />
          </button>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', bodyClassName)}>
          <OverlayCloseContext.Provider value={onClose}>{children}</OverlayCloseContext.Provider>
        </div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-5 py-3" onClickCapture={dateGuard.onClickCapture}>
            {dateGuard.message}
            {footer}
          </div>
        )}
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
  const titleId = useId();
  useLockScroll(open);
  useModalFocus(open, ref, onClose, 'container', 60);
  const dateGuard = useIncompleteDateGuard(ref, open);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} aria-hidden />
      <aside ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onInputCapture={dateGuard.onInputCapture} className={cn('relative flex h-full outline-none w-full min-w-0 animate-slide-in flex-col overflow-hidden bg-surface shadow-pop', DRAWER_W[width])}>
        <div className="border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-base leading-6 font-semibold">{title}</h2>
              {description && <div className="mt-0.5 text-[13px] text-ink-3">{description}</div>}
            </div>
            <button type="button" onClick={onClose} className="-mr-1 rounded-full p-1.5 text-ink-4 hover:bg-mint hover:text-ink" aria-label={t('common.closePanel')}>
              <X size={18} />
            </button>
          </div>
          {headerExtra && <div className="mt-3">{headerExtra}</div>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <OverlayCloseContext.Provider value={onClose}>{children}</OverlayCloseContext.Provider>
        </div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/60 px-5 py-3" onClickCapture={dateGuard.onClickCapture}>
            {dateGuard.message}
            {footer}
          </div>
        )}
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
          <div ref={panel} role="menu" style={{ top: pos.top, left: pos.left, width }} className="fixed z-[80] max-h-[400px] animate-fade-in overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-pop">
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
                    'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] disabled:cursor-not-allowed disabled:opacity-50',
                    it.danger ? 'text-red-600 hover:bg-red-50' : 'text-ink hover:bg-mint',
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

/**
 * Lightweight anchored popover (click to toggle): inside the window wherever its button is (./place). The keyboard goes
 * into it when it opens, and back to the button when it closes (Escape, or Tab past its end).
 */
export function Popover({ trigger, children, align = 'end', width = 320, open: controlled, onOpenChange }: { trigger: (props: { onClick: () => void; 'aria-expanded': boolean }) => ReactNode; children: ReactNode | ((close: () => void) => ReactNode); align?: 'start' | 'end'; width?: number; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  const [inner, setInner] = useState(false);
  const open = controlled ?? inner;
  const setOpen = (o: boolean) => (onOpenChange ? onOpenChange(o) : setInner(o));
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Placed | null>(null);
  // Measured before the first paint, and again when its content grows, the page scrolls or the window changes.
  useLayoutEffect(() => {
    const [node, button] = [panel.current, anchor.current];
    if (!open || !node || !button) return;
    const place = (e?: Event) => {
      if (e && e.target instanceof Node && node.contains(e.target)) return;
      const next = placeBeside(button.getBoundingClientRect(), { width, height: node.scrollHeight + 2 }, align, { width: window.innerWidth, height: window.innerHeight });
      setPos((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    place();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place());
    for (const el of [node, ...node.children]) watch?.observe(el);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      watch?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, align, width]);
  const placed = open && pos !== null;
  useEffect(() => {
    const [node, button] = [panel.current, anchor.current];
    if (!placed || !node) return;
    // a field with autoFocus keeps it; while the content still loads, the list itself waits: Tab then goes to its first line
    if (!node.contains(document.activeElement)) ((node.querySelector('[aria-busy="true"], [data-loading]') ? null : focusables(node)[0]) ?? node).focus({ preventScroll: true });
    return () => {
      // the focus went with the list; a click elsewhere or the next page has set its own
      if (document.activeElement === document.body || document.activeElement === null) button?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
    };
  }, [placed]);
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
  });
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // the list itself, not one that a field inside it has opened elsewhere
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === 'Escape') {
      e.stopPropagation(); // closes the list only, not a dialog around its button
      setOpen(false);
    } else if (e.key === 'Tab') {
      e.stopPropagation(); // a dialog around the button would take the focus to its own first field
      const items = focusables(e.currentTarget);
      const edge = e.shiftKey ? items[0] : items.at(-1);
      if (edge && document.activeElement !== edge && document.activeElement !== e.currentTarget) return;
      if (items.length && document.activeElement === e.currentTarget && !e.shiftKey) return;
      e.preventDefault();
      setOpen(false);
    }
  };
  return (
    <>
      <span ref={anchor} className="inline-flex min-w-0 max-w-full">
        {trigger({ onClick: () => setOpen(!open), 'aria-expanded': open })}
      </span>
      {open &&
        createPortal(
          <div ref={panel} tabIndex={-1} onKeyDown={onKeyDown} style={pos ?? { top: 0, left: 0, width, visibility: 'hidden' }} className="fixed z-[75] animate-fade-in overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface shadow-pop focus:outline-none">
            {typeof children === 'function' ? children(() => setOpen(false)) : children}
          </div>,
          document.body,
        )}
    </>
  );
}
