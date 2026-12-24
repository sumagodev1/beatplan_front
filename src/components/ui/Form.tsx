import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '@/i18n';
import { completeDateText } from '@/lib/time';

const control =
  'w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-4 shadow-xs transition-colors hover:border-brand-300 focus:border-brand-500 focus:ring-3 focus:ring-brand-100 focus:outline-none disabled:bg-slate-50 disabled:text-ink-3';

/** Set by <Field>: the control inside it points `aria-describedby` at the field's error / hint and marks itself invalid. */
const FieldContext = createContext<{ describedBy?: string; invalid: boolean; controlId?: string } | null>(null);
/** The surrounding Field's error / hint id and invalid state, for composite controls (file pickers, pads). */
export function useFieldContext() {
  return useContext(FieldContext);
}

/**
 * aria props for a control inside a Field (explicit props win). The Field's label is tied to the control through
 * `id` (only for the first control that claims it, and never when the control has its own id or aria-label).
 */
function useFieldAria(props: { id?: string; 'aria-label'?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling' }, invalid?: boolean) {
  const ctx = useContext(FieldContext);
  return {
    id: props.id ?? (props['aria-label'] ? undefined : ctx?.controlId),
    'aria-describedby': props['aria-describedby'] ?? ctx?.describedBy,
    'aria-invalid': props['aria-invalid'] ?? (invalid || ctx?.invalid ? true : undefined),
  };
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
  inputSize?: 'sm' | 'md';
  /**
   * date / datetime-local / month only: called on blur (or Enter) when the person left the value unfinished — a year still being
   * typed (Chromium reports 0002, 0020, 0202 before 2027) or a segment left empty (`text` is then ''). Without it the
   * field goes back to the last complete value and says so under the field.
   */
  onIncomplete?: (text: string) => void;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ className, invalid, inputSize = 'md', onIncomplete, ...rest }, ref) {
  const aria = useFieldAria(rest, invalid);
  const cls = cn(control, inputSize === 'sm' ? 'h-8 text-[13px]' : 'h-9', invalid && 'border-red-400 focus:border-red-500 focus:ring-red-100', className);
  if ((rest.type === 'date' || rest.type === 'datetime-local' || rest.type === 'month') && typeof rest.value === 'string' && rest.onChange)
    return <DateTextInput ref={ref} className={cls} onIncomplete={onIncomplete} {...rest} {...aria} value={rest.value} onChange={rest.onChange} />;
  return <input ref={ref} className={cls} {...rest} {...aria} />;
});

/**
 * Phase 10 review: a controlled date / datetime-local / month input keeps what the person types. A year typed by keyboard
 * passes through 0002, 0020 and 0202 before 2027, and a cleared segment makes the value '' while the other segments are
 * still filled (`validity.badInput`): neither reaches the screen's onChange, so the stored value is not emptied, not
 * replaced by year 2 and no filter is sent with it. Only a complete value, or a field the person really emptied, is
 * passed on. When the value changes from outside, the typed text follows it.
 */
const DateTextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { value: string; onChange: NonNullable<InputHTMLAttributes<HTMLInputElement>['onChange']>; onIncomplete?: (text: string) => void }>(function DateTextInput(
  { value, onChange, onIncomplete, onBlur, onKeyDown, ...rest },
  ref,
) {
  const [text, setText] = useState(value);
  const [outside, setOutside] = useState(value);
  const [reverted, setReverted] = useState(false);
  // '' while other segments are still filled (validity.badInput): a cleared segment, not an emptied field
  const [partial, setPartial] = useState(false);
  if (value !== outside) {
    setOutside(value);
    setText(value);
    // a value written from outside fills every segment; '' leaves a partly cleared field as it is
    if (value) setPartial(false);
  }
  // Clearing the last segment of a partly cleared field leaves the value at '' with no event React reports, so the
  // field's own state is read when the person leaves it.
  const own = useRef<HTMLInputElement | null>(null);
  const settle = () => {
    const el = own.current;
    if (!text && partial && el && el.value === '' && !el.validity.badInput) {
      // every segment cleared: the person emptied the field
      setPartial(false);
      setReverted(false);
      onChange({ target: el, currentTarget: el } as unknown as Parameters<typeof onChange>[0]);
      return;
    }
    const unfinished = text ? !completeDateText(text) : partial;
    if (!unfinished) return;
    if (onIncomplete) return onIncomplete(text);
    setText(value);
    // React does not write '' over '' — clear the half-typed segments of an empty field itself
    if (!value && own.current) own.current.value = '';
    setPartial(false);
    setReverted(true);
  };
  return (
    <>
      <input
        ref={(el) => {
          own.current = el;
          if (typeof ref === 'function') ref(el);
          else if (ref) ref.current = el;
        }}
        {...rest}
        value={text}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          setReverted(false);
          const cut = v === '' && e.target.validity.badInput;
          setPartial(cut);
          if (v === '' ? !cut : completeDateText(v)) onChange(e);
        }}
        onBlur={(e) => {
          settle();
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') settle();
          onKeyDown?.(e);
        }}
      />
      {reverted && (
        <p className="mt-1 text-xs text-amber-800" role="status" data-testid="date-reverted">
          {t('ui.date.reverted')}
        </p>
      )}
    </>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ className, invalid, rows = 3, ...rest }, ref) {
  const aria = useFieldAria(rest, invalid);
  return <textarea ref={ref} rows={rows} className={cn(control, 'py-2 leading-5', invalid && 'border-red-400', className)} {...rest} {...aria} />;
});

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export const Select = forwardRef<
  HTMLSelectElement,
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> & { options: (SelectOption | string)[]; onChange?: (value: string) => void; placeholder?: string; invalid?: boolean; selectSize?: 'sm' | 'md' }
>(function Select({ options, onChange, placeholder, className, invalid, selectSize = 'md', value, ...rest }, ref) {
  // Filter selects often have no <label>; fall back to the placeholder / first option as the accessible name.
  const first = options[0];
  const aria = useFieldAria(rest, invalid);
  const fallbackName = rest['aria-label'] ?? (aria.id || rest['aria-labelledby'] ? undefined : placeholder || (typeof first === 'string' ? first : first?.label));
  return (
    <div className={cn('relative', className)}>
      <select
        ref={ref}
        aria-label={fallbackName}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        className={cn(control, 'appearance-none pr-8', selectSize === 'sm' ? 'h-8 text-[13px]' : 'h-9', invalid && 'border-red-400', value === '' && placeholder && 'text-ink-4')}
        {...rest}
        {...aria}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => {
          const opt = typeof o === 'string' ? { value: o, label: o } : o;
          return (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          );
        })}
      </select>
      <ChevronDown size={15} className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-4" aria-hidden />
    </div>
  );
});

export function Checkbox({
  checked,
  onChange,
  label,
  description,
  disabled,
  className,
  indeterminate,
  'aria-label': ariaLabel,
  'data-testid': testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  'data-testid'?: string;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
  indeterminate?: boolean;
  'aria-label'?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate && !checked);
  }, [indeterminate, checked]);
  return (
    <label className={cn('inline-flex min-h-6 min-w-6 items-start gap-2 text-sm', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer', className)}>
      <input
        ref={ref}
        data-testid={testId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong accent-[var(--brand)]"
      />
      {(label || description) && (
        <span className="min-w-0">
          {label && <span className="block leading-5 text-ink">{label}</span>}
          {description && <span className="block text-xs text-ink-3">{description}</span>}
        </span>
      )}
    </label>
  );
}

export function Radio({ checked, onChange, label, description, name, disabled }: { checked: boolean; onChange: () => void; label: ReactNode; description?: ReactNode; name?: string; disabled?: boolean }) {
  return (
    <label className={cn('inline-flex items-start gap-2 text-sm', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand)]" />
      <span>
        <span className="block leading-5">{label}</span>
        {description && <span className="block text-xs text-ink-3">{description}</span>}
      </span>
    </label>
  );
}

export function Switch({ checked, onChange, label, description, disabled, size = 'md', 'aria-label': ariaLabel }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode; disabled?: boolean; size?: 'sm' | 'md'; 'aria-label'?: string }) {
  const labelId = useId();
  const btn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ? undefined : ariaLabel}
      aria-labelledby={label ? labelId : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        // A 28 px tall touch area around the track (Phase 9 UI review L7) without changing the layout.
        "relative inline-flex shrink-0 items-center rounded-full transition-colors before:absolute before:-inset-x-1 before:-inset-y-1.5 before:content-[''] disabled:cursor-not-allowed disabled:opacity-50",
        size === 'sm' ? 'h-4 w-7' : 'h-5 w-9',
        checked ? 'bg-brand-600' : 'bg-slate-300',
      )}
    >
      <span className={cn('inline-block rounded-full bg-white shadow transition-transform', size === 'sm' ? 'h-3 w-3' : 'h-4 w-4', checked ? (size === 'sm' ? 'translate-x-3.5' : 'translate-x-4.5') : 'translate-x-0.5')} />
    </button>
  );
  if (!label && !description) return btn;
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        {label && (
          <div id={labelId} className="text-sm leading-5 font-medium text-ink">
            {label}
          </div>
        )}
        {description && <div className="text-xs text-ink-3">{description}</div>}
      </div>
      {btn}
    </div>
  );
}

export function Field({ label, hint, error, required, children, className, htmlFor, action }: { label?: ReactNode; hint?: ReactNode; error?: string | null; required?: boolean; children: ReactNode; className?: string; htmlFor?: string; action?: ReactNode }) {
  const base = useId();
  const errorId = `${base}-error`;
  const hintId = `${base}-hint`;
  const describedBy = error ? errorId : hint ? hintId : undefined;
  // Without an explicit htmlFor the label is tied to the (single) control inside through a generated id.
  const controlId = htmlFor ? undefined : `${base}-control`;
  const labelFor = htmlFor ?? (typeof label === 'string' ? controlId : undefined);
  return (
    <FieldContext.Provider value={{ describedBy, invalid: Boolean(error), controlId: labelFor ? controlId : undefined }}>
    <div className={cn('min-w-0', className)}>
      {(label || action) && (
        <div className="mb-1 flex items-center justify-between gap-2">
          {label && (
            <label htmlFor={labelFor} className="text-[13px] font-medium text-ink-2">
              {label}
              {required && <span className="ml-0.5 text-red-600">*</span>}
            </label>
          )}
          {action}
        </div>
      )}
      {children}
      {error ? (
        <p id={errorId} className="mt-1 text-xs text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1 text-xs text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
    </FieldContext.Provider>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-4" aria-hidden />
      <input
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={cn(control, 'h-9 rounded-full pr-8 pl-9')}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-4 hover:text-ink" aria-label="Clear search">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

/** Multi-select with chips and a filterable dropdown. */
export function MultiSelect({ options, value, onChange, placeholder = 'Select…', className, maxChips = 4 }: { options: SelectOption[]; value: string[]; onChange: (v: string[]) => void; placeholder?: string; className?: string; maxChips?: number }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const selected = options.filter((o) => value.includes(o.value));
  const filtered = options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={cn(control, 'flex min-h-9 flex-wrap items-center gap-1 py-1 pr-8 text-left')}
      >
        {selected.length === 0 && <span className="text-ink-3">{placeholder}</span>}
        {selected.slice(0, maxChips).map((o) => (
          <span key={o.value} className="inline-flex items-center gap-1 rounded-md bg-mint px-1.5 py-0.5 text-xs text-ink-2">
            {o.label}
            {/* Mouse shortcut only (aria-hidden): keyboard and screen-reader users deselect in the listbox — an interactive
                element inside the trigger button would be nested-interactive (axe). */}
            <span
              aria-hidden
              onClick={(e) => {
                e.stopPropagation();
                toggle(o.value);
              }}
              className="text-ink-4 hover:text-ink"
            >
              ×
            </span>
          </span>
        ))}
        {selected.length > maxChips && <span className="text-xs text-ink-3">+{selected.length - maxChips} more</span>}
        <ChevronDown size={15} className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-4" aria-hidden />
      </button>
      {open && (
        <div id={id} role="listbox" className="absolute z-40 mt-1 w-full min-w-56 animate-fade-in rounded-xl border border-line bg-surface p-1 shadow-pop">
          {options.length > 7 && (
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="mb-1 h-8 w-full rounded-md border border-line px-2 text-[13px] focus:outline-none" />
          )}
          <div className="max-h-60 overflow-y-auto">
            {filtered.map((o) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={value.includes(o.value)}
                onClick={() => toggle(o.value)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-mint"
              >
                <span className={cn('flex h-4 w-4 items-center justify-center rounded border', value.includes(o.value) ? 'border-brand-600 bg-brand-600 text-white' : 'border-line-strong')}>
                  {value.includes(o.value) && <Check size={11} />}
                </span>
                {o.label}
              </button>
            ))}
            {filtered.length === 0 && <div className="px-2 py-3 text-center text-xs text-ink-3">No matches</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function ColorInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-11 cursor-pointer rounded-lg border border-line-strong bg-surface p-1" aria-label="Pick colour" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono uppercase" maxLength={7} />
    </div>
  );
}

/** Small numeric stepper input with unit suffix. */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  className,
  disabled,
  invalid,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  className?: string;
  disabled?: boolean;
  invalid?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Input
        type="number"
        value={value ?? ''}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        invalid={invalid}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        className={cn('tabular', unit && 'pr-12')}
      />
      {unit && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-ink-3">{unit}</span>}
    </div>
  );
}
