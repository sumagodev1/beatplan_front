import type { Visit, Workspace } from '@/types';
import { fmtDuration, fmtShortDate, fmtTime } from '@/lib/time';
import { useTerm } from '@/hooks';
import { Badge, DataTable, StatusBadge, type Column } from '@/components/ui';
import { PersonCell, empName } from '@/components/domain/Common';
import { CLASS_TONE } from './helpers';

/** Shared visit list (org / manager / employee). */
export function VisitsTable({ ws, rows, onOpen, showEmployee = true, pageSize = 15, emptyTitle }: { ws: Workspace; rows: Visit[]; onOpen: (v: Visit) => void; showEmployee?: boolean; pageSize?: number; emptyTitle?: string }) {
  const term = useTerm();
  const cust = (id: string) => ws.customers.find((c) => c.id === id);
  const columns: Column<Visit>[] = [
    {
      key: 'date',
      header: 'Date',
      sortValue: (v) => v.date + (v.checkInAt ?? ''),
      cell: (v) => (
        <div className="whitespace-nowrap">
          <div>{fmtShortDate(v.date)}</div>
          <div className="text-xs text-ink-3">{v.checkInAt ? fmtTime(v.checkInAt) : '—'}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: term.customer,
      sortValue: (v) => cust(v.customerId)?.name ?? '',
      cell: (v) => {
        const c = cust(v.customerId);
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-medium">{c?.name ?? '—'}</span>
              {c && <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>}
            </div>
            <div className="font-mono text-xs text-ink-3">{v.code}</div>
          </div>
        );
      },
    },
    ...(showEmployee ? [{ key: 'employee', header: term.employee, sortValue: (v: Visit) => empName(ws, v.employeeId), hideBelow: 'md' as const, cell: (v: Visit) => <PersonCell name={empName(ws, v.employeeId)} size="xs" /> }] : []),
    {
      key: 'type',
      header: 'Type',
      sortValue: (v) => (v.planned ? 0 : 1),
      hideBelow: 'lg',
      cell: (v) => (
        <span className="flex flex-wrap gap-1">
          <Badge tone={v.planned ? 'sky' : 'violet'}>{v.planned ? 'Planned' : 'Unplanned'}</Badge>
          {v.jointWithUserId && <Badge tone="teal">Joint</Badge>}
        </span>
      ),
    },
    { key: 'status', header: 'Status', sortValue: (v) => v.status, cell: (v) => <StatusBadge status={v.status} /> },
    {
      key: 'distance',
      header: 'Check-in distance',
      align: 'right',
      sortValue: (v) => v.distanceFromCustomerM ?? -1,
      hideBelow: 'md',
      cell: (v) =>
        v.distanceFromCustomerM === undefined ? (
          <span className="text-ink-4">—</span>
        ) : (
          <span className="inline-flex items-center justify-end gap-1.5">
            {v.distanceFromCustomerM} m{v.flagged && v.withinRadius === false && <Badge tone="amber">out of radius</Badge>}
            {v.mockLocation && <Badge tone="red">mock</Badge>}
          </span>
        ),
    },
    { key: 'duration', header: 'Duration', align: 'right', sortValue: (v) => v.durationMin ?? -1, hideBelow: 'xl', cell: (v) => fmtDuration(v.durationMin) },
    { key: 'outcome', header: 'Outcome', sortValue: (v) => v.outcome ?? v.missedReason ?? '', hideBelow: 'lg', cell: (v) => <span className="line-clamp-1 text-ink-2">{v.outcome ?? v.missedReason ?? (v.flagReason && v.status === 'SCHEDULED' ? v.flagReason : '—')}</span> },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(v) => v.id} onRowClick={onOpen} pageSize={pageSize} initialSort={{ key: 'date', dir: 'desc' }} emptyTitle={emptyTitle ?? `No ${term.visits.toLowerCase()} match`} />;
}
