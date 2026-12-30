import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '@/i18n';
import { EmptyState } from './Feedback';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell?: (row: T, index: number) => ReactNode;
  /** Value used for sorting; defaults to row[key]. Set `sortable: false` to disable. */
  sortValue?: (row: T) => string | number | null | undefined;
  sortable?: boolean;
  align?: 'left' | 'right' | 'center';
  width?: string;
  className?: string;
  headerClassName?: string;
  /** Hide on narrow screens. */
  hideBelow?: 'sm' | 'md' | 'lg' | 'xl';
  /** Beside the header, outside its sort button (e.g. a help button: a button may not hold another one). */
  headerExtra?: ReactNode;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  /** Opens the row. Clickable rows are also keyboard rows: focusable, Enter / Space open them. */
  onRowClick?: (row: T) => void;
  /** Accessible name of a clickable row (what Enter opens), e.g. "Open Pixel 8 — Asha". */
  rowLabel?: (row: T) => string;
  selectable?: boolean;
  selected?: string[];
  onSelectedChange?: (ids: string[]) => void;
  /** A row that cannot be selected: return the reason (shown as the checkbox title); `true` / undefined = selectable. */
  rowSelectable?: (row: T) => true | string;
  pageSize?: number;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  empty?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  dense?: boolean;
  className?: string;
  rowClassName?: (row: T) => string | undefined;
  stickyHeader?: boolean;
  /** Rendered under the table (e.g. totals). */
  footer?: ReactNode;
  /**
   * Server-paged lists (UI review M8): `rows` is one page of a longer list, so sorting it here would mislead.
   * `'server'` — the header asks the caller (`sort` / `onSortChange`, e.g. kept in the URL and sent with the query);
   * only columns marked `sortable: true` sort. `'none'` — no column sorts. Default `'local'`.
   */
  sortMode?: 'local' | 'server' | 'none';
  sort?: { key: string; dir: 'asc' | 'desc' } | null;
  onSortChange?: (sort: { key: string; dir: 'asc' | 'desc' } | null) => void;
}

const HIDE: Record<NonNullable<Column<unknown>['hideBelow']>, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
  xl: 'hidden xl:table-cell',
};

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  rowLabel,
  selectable,
  selected = [],
  onSelectedChange,
  rowSelectable,
  pageSize = 15,
  initialSort,
  empty,
  emptyTitle = 'Nothing to show',
  emptyDescription,
  dense,
  className,
  rowClassName,
  stickyHeader,
  footer,
  sortMode = 'local',
  sort: serverSort,
  onSortChange,
}: DataTableProps<T>) {
  const [localSort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null);
  const sort = sortMode === 'server' ? (serverSort ?? null) : sortMode === 'none' ? null : localSort;
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    if (!sort || sortMode !== 'local') return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const get = col.sortValue ?? ((r: T) => (r as Record<string, unknown>)[col.key] as string | number | null | undefined);
    const out = [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === vb) return 0;
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true });
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return out;
  }, [rows, sort, columns, sortMode]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  useEffect(() => {
    if (page > pages - 1) setPage(0);
  }, [pages, page]);
  const visible = sorted.slice(page * pageSize, page * pageSize + pageSize);
  const visibleIds = visible.filter((r) => !rowSelectable || rowSelectable(r) === true).map(rowKey);
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
  const someChecked = visibleIds.some((id) => selected.includes(id));

  const nextSort = (s: { key: string; dir: 'asc' | 'desc' } | null, key: string) => (s?.key !== key ? { key, dir: 'asc' as const } : s.dir === 'asc' ? { key, dir: 'desc' as const } : null);
  const toggleSort = (key: string) => {
    if (sortMode === 'server') onSortChange?.(nextSort(sort, key));
    else setSort((s) => nextSort(s, key));
  };

  if (rows.length === 0) {
    return <div className={cn('px-4', className)}>{empty ?? <EmptyState title={emptyTitle} description={emptyDescription} compact />}</div>;
  }

  return (
    <div className={cn('min-w-0', className)}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className={cn(stickyHeader && 'sticky top-0 z-10')}>
            <tr className="border-b border-line bg-mint/50">
              {selectable && (
                <th className="w-10 px-3 py-2">
                  <input
                    type="checkbox"
                    disabled={visibleIds.length === 0}
                    aria-label={t('table.selectAllPage')}
                    checked={allChecked}
                    ref={(el) => {
                      if (el) el.indeterminate = !allChecked && someChecked;
                    }}
                    onChange={() =>
                      onSelectedChange?.(allChecked ? selected.filter((id) => !visibleIds.includes(id)) : Array.from(new Set([...selected, ...visibleIds])))
                    }
                    className="h-4 w-4 accent-[var(--brand)]"
                  />
                </th>
              )}
              {columns.map((c) => {
                const canSort = sortMode === 'server' ? c.sortable === true : sortMode === 'local' && c.sortable !== false && (c.sortValue || typeof c.header === 'string');
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    style={{ width: c.width }}
                    className={cn(
                      'px-3 py-2.5 text-xs font-semibold whitespace-nowrap text-ink-3',
                      c.align === 'right' && 'text-right',
                      c.align === 'center' && 'text-center',
                      c.hideBelow && HIDE[c.hideBelow],
                      c.headerClassName,
                    )}
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {canSort ? (
                      <button type="button" onClick={() => toggleSort(c.key)} className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}>
                        {c.header}
                        {active ? sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ChevronsUpDown size={12} className="opacity-40" />}
                      </button>
                    ) : (
                      c.header
                    )}
                    {c.headerExtra}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => {
              const id = rowKey(row);
              const isSel = selected.includes(id);
              return (
                <tr
                  key={id}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={onRowClick ? rowLabel?.(row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          // Only the row itself: Enter / Space inside a cell control keep their own meaning.
                          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                          e.preventDefault();
                          onRowClick(row);
                        }
                      : undefined
                  }
                  className={cn(
                    'border-b border-line last:border-b-0',
                    onRowClick && 'cursor-pointer hover:bg-mint/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500',
                    isSel && 'bg-mint',
                    rowClassName?.(row),
                  )}
                >
                  {selectable && (
                    <td className="w-10 px-2" onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const why = rowSelectable ? rowSelectable(row) : true;
                        return (
                          <label className={cn('inline-flex h-6 w-6 items-center justify-center', why === true ? 'cursor-pointer' : 'cursor-not-allowed')} title={why === true ? undefined : why}>
                            <input
                              type="checkbox"
                              aria-label={why === true ? t('table.selectRow') : `${t('table.selectRow')} — ${why}`}
                              checked={isSel && why === true}
                              disabled={why !== true}
                              onChange={() => onSelectedChange?.(isSel ? selected.filter((x) => x !== id) : [...selected, id])}
                              className="h-4 w-4 accent-[var(--brand)]"
                            />
                          </label>
                        );
                      })()}
                    </td>
                  )}
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-3 align-middle text-ink',
                        dense ? 'py-1.5' : 'py-2.5',
                        c.align === 'right' && 'text-right tabular',
                        c.align === 'center' && 'text-center',
                        c.hideBelow && HIDE[c.hideBelow],
                        c.className,
                      )}
                    >
                      {c.cell ? c.cell(row, page * pageSize + i) : String((row as Record<string, unknown>)[c.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footer}
      {(pages > 1 || selectable) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-ink-3">
          <span>
            {selectable && selected.length > 0 ? t('table.selectedN', { n: selected.length }) : ''}
            {t('table.range', { from: page * pageSize + 1, to: Math.min(sorted.length, (page + 1) * pageSize), total: sorted.length })}
          </span>
          {pages > 1 && (
            <div className="flex items-center gap-1">
              <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded-lg p-1 hover:bg-mint disabled:opacity-40" aria-label={t('table.prevPage')}>
                <ChevronLeft size={16} />
              </button>
              <span className="tabular px-1">
                {t('table.page', { page: page + 1, pages })}
              </span>
              <button type="button" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} className="rounded-lg p-1 hover:bg-mint disabled:opacity-40" aria-label={t('table.nextPage')}>
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
