import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { holdForIncompleteDate } from './incompleteDate';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle' | 'link' | 'success';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-brand-contrast hover:bg-brand-700 shadow-xs disabled:bg-brand-300',
  secondary: 'bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-mint hover:ring-brand-200 shadow-xs disabled:text-ink-4',
  ghost: 'text-ink-2 hover:bg-mint hover:text-ink disabled:text-ink-4',
  danger: 'bg-red-600 text-white hover:bg-red-700 shadow-xs disabled:bg-red-300',
  // emerald-700: white text needs 4.5:1 (emerald-600 is only 3.6:1).
  success: 'bg-emerald-700 text-white hover:bg-emerald-800 shadow-xs disabled:bg-emerald-300',
  subtle: 'bg-mint text-brand-700 hover:bg-mint-strong disabled:text-brand-300',
  link: 'text-brand-700 hover:underline underline-offset-2 px-0 h-auto disabled:text-ink-4',
};

/** Buttons that save, submit or decide (the ones a half-cleared date holds back). */
const ACTING: ReadonlySet<ButtonVariant> = new Set(['primary', 'danger', 'success']);

const SIZE: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-xs gap-1 rounded-md',
  sm: 'h-8 px-2.5 text-[13px] gap-1.5 rounded-md',
  md: 'h-9 px-4 text-sm gap-2 rounded-lg',
  lg: 'h-11 px-5 text-sm gap-2 rounded-xl',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  loading?: boolean;
  block?: boolean;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, iconRight: IconRight, loading, block, className, children, type = 'button', disabled, onClick, ...rest },
  ref,
) {
  const iconSize = size === 'xs' ? 13 : size === 'sm' ? 14 : 16;
  return (
    <button
      ref={ref}
      type={type}
      data-variant={variant}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed',
        VARIANT[variant],
        variant !== 'link' && SIZE[size],
        variant === 'link' && 'text-sm gap-1',
        block && 'w-full',
        className,
      )}
      {...rest}
      onClick={(e) => {
        // GAPS P10-W49: a save / submit next to a date cleared only in part is held back (one place for every form)
        if ((ACTING.has(variant) || type === 'submit') && holdForIncompleteDate(e.currentTarget)) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {loading ? <Loader2 size={iconSize} className="animate-spin" /> : Icon ? <Icon size={iconSize} aria-hidden /> : null}
      {children}
      {IconRight && <IconRight size={iconSize} aria-hidden />}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'ghost' | 'secondary' | 'danger' | 'primary';
  badge?: number | boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, label, size = 'md', variant = 'ghost', badge, className, type = 'button', ...rest },
  ref,
) {
  const dims = size === 'xs' ? 'h-6 w-6' : size === 'sm' ? 'h-8 w-8' : 'h-9 w-9';
  const iconSize = size === 'xs' ? 13 : size === 'sm' ? 15 : 17;
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        dims,
        variant === 'ghost' && 'text-ink-3 hover:bg-mint hover:text-brand-700',
        variant === 'secondary' && 'bg-surface text-ink-2 ring-1 ring-inset ring-line-strong hover:bg-mint hover:text-brand-700',
        variant === 'danger' && 'text-red-600 hover:bg-red-50',
        variant === 'primary' && 'bg-brand-600 text-brand-contrast hover:bg-brand-700',
        className,
      )}
      {...rest}
    >
      <Icon size={iconSize} aria-hidden />
      {badge ? (
        <span className="absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] leading-4 font-semibold text-white ring-2 ring-surface">
          {typeof badge === 'number' ? (badge > 99 ? '99+' : badge) : ''}
        </span>
      ) : null}
    </button>
  );
});
