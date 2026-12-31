/**
 * Phase 11 §8.2b (v2.1): the one filter picker of every insights screen (node, territory node, team, employee,
 * customer), fed by `GET /insights/filter-options` — never by the management lookups, which check other keys.
 *
 * - `available: false` → the picker is left out (no empty picker without a reason);
 * - a choice from the address is checked with `ids` first: when the server does not offer it any more it is removed,
 *   the picker says "This filter is no longer available", and only then `onChecked` lets the screen ask for figures;
 * - search in code and name (1–80 characters), 20 per page, "Show more" (also ArrowDown past the last option);
 * - inactive options (only with `includeInactive`) are marked; never phone, e-mail or position (the server sends none).
 * An ARIA combobox like UserPicker: input + listbox, the states as a sibling status.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge, Button, Field } from '@/components/ui';
import { checkChoice, type ChoiceCheck } from './states';
import type { FilterFor, FilterKind, FilterOption, FilterOptions, FilterOptionsQuery } from './types';

export type FetchFilterOptions = (q: FilterOptionsQuery) => Promise<FilterOptions>;
const PAGE_SIZE = 20;
const MAX_Q = 80;

export interface FilterPickerProps {
  id: string;
  /** Label of the filter in the organization's words (e.g. the term for employee). */
  label: string;
  for: FilterFor;
  /** KPI codes (comma), template key, report code or dataset key; none for CALENDAR and MAP. */
  filterKey?: string;
  kind: FilterKind;
  includeInactive?: boolean;
  value: string | null;
  onChange: (id: string | null) => void;
  fetchOptions: FetchFilterOptions;
  /** Called once the choice from the address is checked (and removed when no longer offered). */
  onChecked?: (result: ChoiceCheck) => void;
  /** The name of the choice once it is known (null: nothing chosen), e.g. for the words of an export. */
  onName?: (name: string | null) => void;
  className?: string;
}

export function FilterPicker({ id, label, for: forScreen, filterKey, kind, includeInactive, value, onChange, fetchOptions, onChecked, onName, className }: FilterPickerProps) {
  const listId = useId();
  const base = { for: forScreen, key: filterKey, kind, includeInactive: includeInactive || undefined };
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<FilterOption[]>([]);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<FilterOption | null>(null);
  const [gone, setGone] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fetchRef = useRef(fetchOptions);
  const checkedRef = useRef(onChecked);
  const changeRef = useRef(onChange);
  const nameRef = useRef(onName);
  useLayoutEffect(() => {
    nameRef.current = onName;
    fetchRef.current = fetchOptions;
    checkedRef.current = onChecked;
    changeRef.current = onChange;
  });

  useEffect(() => {
    const h = setTimeout(() => setDebounced(query.trim().slice(0, MAX_Q)), 250);
    return () => clearTimeout(h);
  }, [query]);

  // One page of options; page 1 also says whether this kind is available at all.
  const list = useAsync(() => fetchRef.current({ ...base, q: debounced || undefined, page, pageSize: PAGE_SIZE }), [forScreen, filterKey, kind, includeInactive, debounced, page]);
  const [shown, setShown] = useState<FilterOptions | undefined>(undefined);
  if (list.data && list.data !== shown) {
    setShown(list.data);
    setItems(page === 1 ? list.data.items : [...items, ...list.data.items.filter((o) => !items.some((i) => i.id === o.id))]);
  }

  // The choice from the address: its name, or remove it when the server does not offer it any more. The answer
  // carries the value it was asked for, so an answer for an earlier value never decides about this one.
  const needsCheck = Boolean(value) && picked?.id !== value;
  const check = useAsync(
    needsCheck && value ? () => fetchRef.current({ ...base, ids: [value] }).then((answer) => ({ value, answer })) : null,
    [value, needsCheck, forScreen, filterKey, kind, includeInactive],
  );
  // refused by the server (not an id, no figure open): not a choice any more; anything else may be asked again
  const refused = (e: unknown) => e instanceof ApiError && ['VALIDATION_FAILED', 'FORBIDDEN', 'MODULE_NOT_ENABLED', 'NOT_FOUND'].includes(e.code);
  const result: ChoiceCheck | null = !value ? 'none' : !needsCheck ? 'kept' : check.data?.value === value ? checkChoice(value, check.data.answer) : !check.loading && refused(check.error) ? 'removed' : null;
  const checkFailed = needsCheck && !check.loading && !!check.error && !refused(check.error);
  if (result === 'kept' && needsCheck && check.data) setPicked(check.data.answer.items.find((o) => o.id === value) ?? null);
  if (result === 'removed' && !gone) setGone(true);
  if (result === 'kept' && gone) setGone(false);
  const reportedRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!result || reportedRef.current === value) return;
    // a removed choice is reported once, not again as "none" when the screen clears it
    reportedRef.current = result === 'removed' ? null : value;
    if (result === 'removed') changeRef.current(null);
    checkedRef.current?.(result);
  }, [result, value]);

  const chosenName = value && picked?.id === value ? picked.name : null;
  useEffect(() => nameRef.current?.(chosenName), [chosenName]);

  if ((list.data && !list.data.available) || (!list.loading && refused(list.error))) {
    return gone ? (
      <p data-testid={`${id}-gone`} role="status" className={cn('text-xs text-ink-2', className)}>
        {t('insights.filter.gone')}
      </p>
    ) : null;
  }

  const options: (FilterOption | null)[] = [null, ...items];
  const hasMore = Boolean(shown?.hasMore);
  const more = () => {
    if (hasMore && !list.loading) setPage((p) => p + 1);
  };
  const pick = (o: FilterOption | null) => {
    reportedRef.current = o?.id ?? null;
    setPicked(o);
    setGone(false);
    onChange(o?.id ?? null);
    setOpen(false);
    setQuery('');
    setPage(1);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (active >= options.length - 1) more();
      else setActive((a) => a + 1);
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
  const chosen = value && picked?.id === value ? picked : null;

  return (
    <Field label={label} htmlFor={id} className={className} hint={
        gone ? (
          <span data-testid={`${id}-gone`}>{t('insights.filter.gone')}</span>
        ) : checkFailed ? (
          <span role="alert">
            {t('insights.filter.error')}{' '}
            <Button size="sm" variant="ghost" onClick={check.reload}>
              {t('common.retry')}
            </Button>
          </span>
        ) : undefined
      }
    >
      <div className="relative" data-testid={`${id}-filter`}>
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
          autoComplete="off"
          maxLength={MAX_Q}
          value={open ? query : (chosen?.name ?? '')}
          placeholder={open ? t('insights.filter.search') : t('insights.filter.any')}
          onFocus={() => {
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => setTimeout(() => document.activeElement !== inputRef.current && setOpen(false), 150)}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKey}
          className="h-8 w-full min-w-44 rounded-lg border border-line-strong bg-surface pr-8 pl-8 text-[13px] text-ink outline-none placeholder:text-ink-4 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          data-testid={`${id}-input`}
        />
        {chosen && !open && (
          <button type="button" onClick={() => pick(null)} aria-label={t('insights.filter.clear', { label })} className="absolute top-1/2 right-1 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-3 hover:bg-slate-100">
            <X size={14} aria-hidden />
          </button>
        )}
        {open && (
          <div className="absolute z-30 mt-1 w-full min-w-64 overflow-hidden rounded-lg border border-line bg-surface shadow-pop">
            {!(list.error && !items.length) && (
              <ul id={listId} role="listbox" aria-label={label} className="max-h-72 overflow-y-auto py-1" data-testid={`${id}-options`}>
                {options.map((o, i) => (
                  <li
                    key={o?.id ?? 'all'}
                    id={optionId(i)}
                    role="option"
                    aria-selected={(o?.id ?? null) === (chosen?.id ?? null)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(o);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={cn('cursor-pointer px-3 py-1.5 text-[13px]', i === active ? 'bg-brand-50 text-ink' : 'text-ink-2')}
                  >
                    {o ? (
                      <span className="flex min-w-0 flex-col">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate">{o.name}</span>
                          {o.code && <span className="shrink-0 text-xs text-ink-3">{o.code}</span>}
                          {o.inactive && <Badge className="shrink-0">{t('insights.filter.inactive')}</Badge>}
                        </span>
                        {o.path && <span className="truncate text-xs text-ink-3">{o.path}</span>}
                      </span>
                    ) : (
                      <span className="text-ink-3">{t('insights.filter.any')}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div role="status" className="empty:hidden" data-testid={`${id}-status`}>
              {list.error && !items.length ? (
                <span className="block px-3 py-2 text-[13px] text-red-700">{t('insights.filter.error')}</span>
              ) : list.loading ? (
                <span className="block px-3 py-2 text-[13px] text-ink-3">{t('common.loading')}</span>
              ) : (
                <>
                  {shown && !items.length && <span className="block px-3 py-2 text-[13px] text-ink-3">{t('insights.filter.none')}</span>}
                  {hasMore && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        more();
                      }}
                      className="block w-full px-3 py-1.5 text-left text-xs font-medium text-brand-700 hover:bg-slate-50"
                      data-testid={`${id}-more`}
                    >
                      {t('insights.filter.more')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Field>
  );
}
