/* Mobile UI primitives: large touch targets, stack headers, list rows and in-frame bottom sheets. */
import { createContext, useContext, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import type { LucideIcon } from 'lucide-react';
import { ChevronLeft, ChevronRight, CloudOff, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMobile } from './store';

/* ---------------- overlay host (sheets render inside the device frame) ---------------- */
export const OverlayHost = createContext<HTMLElement | null>(null);

export function Sheet({ open, onClose, title, children, footer, tall }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; tall?: boolean }) {
  const host = useContext(OverlayHost);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open || !host) return null;
  return createPortal(
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" className={cn('relative flex animate-fade-in flex-col rounded-t-2xl bg-surface shadow-pop', tall ? 'max-h-[88%]' : 'max-h-[75%]')}>
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300" aria-hidden />
        <div className="flex items-center justify-between gap-2 px-4 pt-2 pb-2">
          <h2 className="text-[16px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full text-ink-3 hover:bg-slate-100" aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
        {footer && <div className="border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    host,
  );
}

/* ---------------- buttons ---------------- */
type MVariant = 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'warning';
const MV: Record<MVariant, string> = {
  primary: 'bg-brand-600 text-brand-contrast active:bg-brand-700 disabled:bg-brand-300',
  secondary: 'bg-surface text-ink ring-1 ring-inset ring-line-strong active:bg-slate-50 disabled:text-ink-4',
  danger: 'bg-red-600 text-white active:bg-red-700 disabled:bg-red-300',
  success: 'bg-emerald-600 text-white active:bg-emerald-700 disabled:bg-emerald-300',
  warning: 'bg-amber-500 text-white active:bg-amber-600 disabled:bg-amber-300',
  ghost: 'text-brand-700 active:bg-brand-50 disabled:text-ink-4',
};

export function MButton({ variant = 'primary', icon: Icon, children, className, block = true, loading, small, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: MVariant; icon?: LucideIcon; block?: boolean; loading?: boolean; small?: boolean }) {
  return (
    <button
      type="button"
      className={cn('inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed', small ? 'h-10 px-3 text-[14px]' : 'h-12 px-4 text-[15px]', block && 'w-full', MV[variant], className)}
      {...rest}
    >
      {loading ? <Loader2 size={18} className="animate-spin" /> : Icon ? <Icon size={small ? 16 : 19} aria-hidden /> : null}
      {children}
    </button>
  );
}

/* ---------------- headers & screens ---------------- */
export function MHeader({ title, subtitle, back, right, onBack }: { title: ReactNode; subtitle?: ReactNode; back?: boolean | string; right?: ReactNode; onBack?: () => void }) {
  const navigate = useNavigate();
  return (
    <header className="flex min-h-14 shrink-0 items-center gap-1 border-b border-line bg-surface px-2">
      {back ? (
        <button
          type="button"
          onClick={() => (onBack ? onBack() : typeof back === 'string' ? navigate(back) : navigate(-1))}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-2 active:bg-slate-100"
          aria-label="Back"
        >
          <ChevronLeft size={24} />
        </button>
      ) : (
        <span className="w-2" />
      )}
      <div className="min-w-0 flex-1 py-1.5">
        <h1 className="truncate text-[17px] leading-6 font-semibold">{title}</h1>
        {subtitle && <div className="truncate text-[12px] leading-4 text-ink-3">{subtitle}</div>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-1 pr-1">{right}</div>}
    </header>
  );
}

export function OfflineStrip() {
  const offline = useMobile((s) => s.offline);
  const pending = useMobile((s) => s.queue.filter((q) => q.status === 'PENDING' || q.status === 'FAILED').length);
  const conflicts = useMobile((s) => s.conflicts.length);
  const navigate = useNavigate();
  if (!offline && !pending && !conflicts) return null;
  return (
    <button
      type="button"
      onClick={() => navigate('/m/sync')}
      className={cn('flex w-full shrink-0 items-center gap-2 px-3 py-1.5 text-left text-[12.5px] font-medium', offline ? 'bg-slate-800 text-white' : conflicts ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}
    >
      <CloudOff size={14} />
      <span className="flex-1">
        {offline ? 'Offline — changes are saved on this device' : conflicts ? `${conflicts} sync conflict${conflicts > 1 ? 's' : ''} need your attention` : 'Online — changes waiting to sync'}
        {pending > 0 && ` · ${pending} queued`}
      </span>
      <ChevronRight size={14} />
    </button>
  );
}

export function MScreen({ header, children, footer, className, bg = 'canvas' }: { header?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string; bg?: 'canvas' | 'surface' }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <OfflineStrip />
      <div className={cn('min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]', bg === 'canvas' ? 'bg-canvas' : 'bg-surface', className)}>{children}</div>
      {footer && <div className="shrink-0 border-t border-line bg-surface px-4 py-3">{footer}</div>}
    </div>
  );
}

export function MSection({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('px-4 pt-4', className)}>
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between gap-2">
          {title && <h2 className="text-[13px] font-semibold tracking-wide text-ink-3 uppercase">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function MCard({ children, className, onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp type={onClick ? 'button' : undefined} onClick={onClick} className={cn('block w-full rounded-2xl border border-line bg-surface p-4 text-left shadow-card', onClick && 'active:bg-slate-50', className)}>
      {children}
    </Comp>
  );
}

export function MRow({ title, subtitle, left, right, onClick, chevron = true, className, meta }: { title: ReactNode; subtitle?: ReactNode; left?: ReactNode; right?: ReactNode; onClick?: () => void; chevron?: boolean; className?: string; meta?: ReactNode }) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp type={onClick ? 'button' : undefined} onClick={onClick} className={cn('flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left', onClick && 'active:bg-slate-50', className)}>
      {left}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] leading-5 font-medium text-ink">{title}</div>
        {subtitle && <div className="truncate text-[13px] leading-5 text-ink-3">{subtitle}</div>}
        {meta && <div className="mt-0.5">{meta}</div>}
      </div>
      {right}
      {onClick && chevron && <ChevronRight size={18} className="shrink-0 text-ink-4" />}
    </Comp>
  );
}

export function MList({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card', className)}>{children}</div>;
}

export function IconTile({ icon: Icon, tone = 'brand', size = 40 }: { icon: LucideIcon; tone?: 'brand' | 'green' | 'amber' | 'red' | 'slate' | 'violet' | 'sky'; size?: number }) {
  const cls = {
    brand: 'bg-brand-50 text-brand-700',
    green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
    slate: 'bg-slate-100 text-slate-600',
    violet: 'bg-violet-50 text-violet-700',
    sky: 'bg-sky-50 text-sky-700',
  }[tone];
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-xl', cls)} style={{ width: size, height: size }}>
      <Icon size={Math.round(size * 0.48)} aria-hidden />
    </span>
  );
}

export function MEmpty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <IconTile icon={Icon} tone="slate" size={52} />
      <p className="mt-3 text-[15px] font-semibold">{title}</p>
      {text && <p className="mt-1 text-[13px] text-ink-3">{text}</p>}
      {action && <div className="mt-4 w-full max-w-[260px]">{action}</div>}
    </div>
  );
}

/** Two-up chips selector with large targets. */
export function ChipGroup<T extends string>({ options, value, onChange, className }: { options: { key: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn('flex gap-2 overflow-x-auto [scrollbar-width:none]', className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={o.key === value}
          onClick={() => onChange(o.key)}
          className={cn('inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[14px] font-medium', o.key === value ? 'border-brand-600 bg-brand-600 text-brand-contrast' : 'border-line-strong bg-surface text-ink-2')}
        >
          {o.label}
          {o.count !== undefined && <span className={cn('rounded-full px-1.5 text-[11px] leading-4', o.key === value ? 'bg-white/25' : 'bg-slate-100')}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SimTag({ children = 'Simulated' }: { children?: ReactNode }) {
  return <span className="inline-flex items-center rounded-md border border-dashed border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">{children}</span>;
}

export function KV({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-[14px]">
      <span className="text-ink-3">{label}</span>
      <span className="text-right font-medium text-ink">{value}</span>
    </div>
  );
}

/* ---------------- large form controls ---------------- */
const INPUT_CLS = 'w-full rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-4 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none disabled:bg-slate-50 disabled:text-ink-3';

export function MInput({ className, invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input className={cn(INPUT_CLS, 'h-12', invalid && 'border-red-400', className)} {...rest} />;
}

export function MTextarea({ className, invalid, rows = 3, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea rows={rows} className={cn(INPUT_CLS, 'py-2.5', invalid && 'border-red-400', className)} {...rest} />;
}

export function MSelect({ className, options, placeholder, invalid, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[]; placeholder?: string; invalid?: boolean }) {
  return (
    <select className={cn(INPUT_CLS, 'h-12 pr-8', invalid && 'border-red-400', className)} {...rest}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function MField({ label, required, error, hint, children, className }: { label: ReactNode; required?: boolean; error?: string | null; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="mb-1.5 text-[13.5px] font-medium text-ink-2">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </div>
      {children}
      {error ? <div className="mt-1 text-[12.5px] text-red-600">{error}</div> : hint ? <div className="mt-1 text-[12.5px] text-ink-3">{hint}</div> : null}
    </div>
  );
}

/** Full-width switch row with a large touch target. */
export function MSwitchRow({ checked, onChange, label, description, disabled, icon: Icon }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean; icon?: LucideIcon }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-slate-50 disabled:opacity-50">
      {Icon && <Icon size={20} className="shrink-0 text-ink-3" aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-5 font-medium text-ink">{label}</span>
        {description && <span className="block text-[12.5px] leading-4 text-ink-3">{description}</span>}
      </span>
      <span className={cn('relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors', checked ? 'bg-brand-600' : 'bg-slate-300')}>
        <span className={cn('inline-block h-5.5 w-5.5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[23px]' : 'translate-x-[3px]')} />
      </span>
    </button>
  );
}

/** Option buttons (radio-like) with ≥44px targets. */
export function MOptions({ options, value, onChange, cols = 1 }: { options: string[]; value: string; onChange: (v: string) => void; cols?: 1 | 2 }) {
  return (
    <div className={cn('grid gap-2', cols === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)} className={cn('flex min-h-11 items-center rounded-xl border px-3 py-2 text-left text-[14px] leading-5', value === o ? 'border-brand-600 bg-brand-50 font-medium text-brand-800' : 'border-line-strong bg-surface text-ink-2')}>
          {o}
        </button>
      ))}
    </div>
  );
}
