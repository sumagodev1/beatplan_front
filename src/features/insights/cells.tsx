import type { Column } from '@/components/ui';
import { StatusBadge } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ColumnDef, Row } from './datasets';
import { formatValue } from './query';

const RIGHT = new Set(['number', 'money', 'percent', 'duration', 'km']);

export function CellValue({ value, type, currency }: { value: unknown; type: ColumnDef['type']; currency: string }) {
  if (value === null || value === undefined || value === '') return <span className="text-ink-4">—</span>;
  if (type === 'status') return <StatusBadge status={String(value)} />;
  if (type === 'boolean') return <span className={cn('text-xs font-medium', value ? 'text-ink' : 'text-ink-3')}>{value ? 'Yes' : 'No'}</span>;
  return <span className={cn(RIGHT.has(type) && 'tabular')}>{formatValue(value, type, currency)}</span>;
}

/** DataTable column definitions from dataset column metadata. */
export function tableColumns(columns: ColumnDef[], currency: string): Column<Row>[] {
  return columns.map((c) => ({
    key: c.key,
    header: c.label,
    align: RIGHT.has(c.type) ? ('right' as const) : undefined,
    sortValue: (r: Row) => {
      const v = r[c.key];
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v as string | number | null | undefined;
    },
    cell: (r: Row) => <CellValue value={r[c.key]} type={c.type} currency={currency} />,
    className: c.type === 'text' ? 'max-w-[260px] truncate' : 'whitespace-nowrap',
  }));
}
