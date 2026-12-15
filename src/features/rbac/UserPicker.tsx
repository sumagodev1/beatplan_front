/**
 * Searchable person picker (ARIA combobox) backed by the server: GET /admin/users?search=&status=ACTIVE, one page of
 * matches per query, so organizations of any size can pick anybody in the caller's data scope. Inactive people are
 * never offered (the server refuses them as a manager: 'inactive user').
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { useAsync } from '@/auth/hooks';
import { orgAdminApi } from '@/features/platform/api';

export interface PickedUser {
  id: string;
  name: string;
  employeeCode?: string;
}

const PAGE = 20;

export function UserPicker({
  id,
  value,
  onChange,
  exclude = [],
  disabled,
  clearable,
  clearLabel,
  placeholder,
  invalid,
  describedBy,
}: {
  id: string;
  value: PickedUser | null;
  onChange: (u: PickedUser | null) => void;
  exclude?: string[];
  disabled?: boolean;
  /** Offer an empty choice (e.g. "No manager"). */
  clearable?: boolean;
  clearLabel?: string;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(h);
  }, [query]);
  const res = useAsync(open ? () => orgAdminApi.users({ search: debounced || undefined, status: 'ACTIVE', pageSize: PAGE }) : null, [open, debounced]);
  const rows = (res.data?.rows ?? []).filter((u) => !exclude.includes(u.id)).map((u) => ({ id: u.id, name: u.name, employeeCode: u.employeeCode }));
  const options: (PickedUser | null)[] = clearable ? [null, ...rows] : rows;
  const label = (u: PickedUser | null) => (u ? (u.employeeCode ? `${u.name} · ${u.employeeCode}` : u.name) : (clearLabel ?? '—'));

  const pick = (u: PickedUser | null) => {
    onChange(u);
    setOpen(false);
    setQuery('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open && options[active] !== undefined) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
  };
  const optionId = (i: number) => `${listId}-o${i}`;

  return (
    <div className="relative">
      <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" />
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && options.length ? optionId(active) : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : value ? label(value) : ''}
        placeholder={placeholder ?? (clearable ? clearLabel : t('rbac.picker.search'))}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        // A blur followed by a refocus (a modal moving focus on open) must not close the list.
        onBlur={() => setTimeout(() => document.activeElement !== inputRef.current && setOpen(false), 150)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={onKey}
        className={cn(
          'h-9 w-full rounded-lg border border-line-strong bg-surface pr-8 pl-8 text-[13px] text-ink outline-none placeholder:text-ink-4 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-3',
          invalid && 'border-red-400',
        )}
        data-testid={`${id}-picker`}
      />
      {value && clearable && !disabled && !open && (
        <button type="button" onClick={() => pick(null)} aria-label={clearLabel ?? t('rbac.picker.clear')} className="absolute top-1/2 right-1 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-ink-3 hover:bg-slate-100">
          <X size={14} aria-hidden />
        </button>
      )}
      {open && (
        // UI review H2: only role=option children inside the listbox; loading / error / none / more are a sibling status.
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-line bg-surface shadow-pop">
          {res.data && !(res.error && !res.data) && options.length > 0 && (
            <ul id={listId} role="listbox" className="max-h-64 overflow-y-auto py-1" data-testid={`${id}-options`}>
              {options.map((u, i) => (
                <li
                  key={u?.id ?? 'none'}
                  id={optionId(i)}
                  role="option"
                  aria-selected={(u?.id ?? null) === (value?.id ?? null)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(u);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn('cursor-pointer px-3 py-1.5 text-[13px]', i === active ? 'bg-brand-50 text-ink' : 'text-ink-2', !u && 'text-ink-3 italic')}
                >
                  {label(u)}
                </li>
              ))}
            </ul>
          )}
          <p role="status" className="empty:hidden" data-testid={`${id}-status`}>
            {res.error && !res.data ? (
              <span className="block px-3 py-2 text-[13px] text-red-700">{t('rbac.picker.error')}</span>
            ) : !res.data ? (
              <span className="block px-3 py-2 text-[13px] text-ink-3">{t('common.loading')}</span>
            ) : (
              <>
                {rows.length === 0 && <span className="block px-3 py-2 text-[13px] text-ink-3">{t('rbac.picker.none')}</span>}
                {res.data.hasMore && <span className="block px-3 py-1.5 text-xs text-ink-3">{t('rbac.picker.more')}</span>}
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}
