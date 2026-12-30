import { useMemo, useState } from 'react';
import { LogIn, LogOut, ShieldAlert } from 'lucide-react';
import type { GeofenceEvent } from '@/types';
import { addDays, fmtDateTime, todayISO } from '@/lib/time';
import { useTerm, useWorkspace } from '@/hooks';
import { PersonCell } from '@/components/domain/Common';
import { Badge, DataTable, Panel, SearchInput, Segmented, Select, type Column } from '@/components/ui';

/** Geofence enter/exit events (customer, territory and office fences) with filters. */
export function GeofenceAlerts({ employeeIds, onSelect }: { employeeIds: Set<string>; onSelect?: (employeeId: string) => void }) {
  const ws = useWorkspace();
  const term = useTerm();
  const [type, setType] = useState<'ALL' | 'ENTER' | 'EXIT'>('ALL');
  const [target, setTarget] = useState('');
  const [period, setPeriod] = useState<'today' | '7d'>('today');
  const [q, setQ] = useState('');
  const from = period === 'today' ? todayISO() : addDays(todayISO(), -6);
  const name = (id: string) => ws.employees.find((e) => e.id === id)?.fullName ?? '—';

  const rows = useMemo(
    () =>
      ws.geofenceEvents.filter(
        (g) =>
          employeeIds.has(g.employeeId) &&
          g.at.slice(0, 10) >= from &&
          (type === 'ALL' || g.type === type) &&
          (!target || g.targetType === target) &&
          (!q || name(g.employeeId).toLowerCase().includes(q.toLowerCase()) || g.targetName.toLowerCase().includes(q.toLowerCase())),
      ),
    [ws.geofenceEvents, employeeIds, from, type, target, q], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const alerts = rows.filter((g) => g.type === 'EXIT' && g.targetType === 'TERRITORY').length;

  const columns: Column<GeofenceEvent>[] = [
    { key: 'at', header: 'Time', cell: (g) => <span className="tabular whitespace-nowrap">{fmtDateTime(g.at)}</span>, sortValue: (g) => g.at },
    { key: 'employee', header: 'Employee', cell: (g) => <PersonCell name={name(g.employeeId)} size="xs" />, sortValue: (g) => name(g.employeeId) },
    {
      key: 'type',
      header: 'Event',
      cell: (g) =>
        g.type === 'EXIT' && g.targetType === 'TERRITORY' ? (
          <Badge tone="red" icon={<ShieldAlert size={11} />}>Left territory</Badge>
        ) : g.type === 'ENTER' ? (
          <Badge tone="green" icon={<LogIn size={11} />}>Enter</Badge>
        ) : (
          <Badge tone="neutral" icon={<LogOut size={11} />}>Exit</Badge>
        ),
      sortValue: (g) => g.type,
    },
    { key: 'targetType', header: 'Fence', cell: (g) => (g.targetType === 'CUSTOMER' ? term.customer : g.targetType === 'TERRITORY' ? term.territory : 'Office'), hideBelow: 'md' },
    { key: 'targetName', header: 'Target', cell: (g) => <span className="truncate">{g.targetName}</span> },
    { key: 'loc', header: 'Location', cell: (g) => <span className="tabular text-xs text-ink-3">{g.location.lat.toFixed(4)}, {g.location.lng.toFixed(4)}</span>, sortable: false, hideBelow: 'lg' },
  ];

  return (
    <Panel
      title="Geofence alerts"
      description={`Enter/exit events for ${term.customer.toLowerCase()}, ${term.territory.toLowerCase()} and office fences${alerts ? ` · ${alerts} out-of-${term.territory.toLowerCase()} alert${alerts > 1 ? 's' : ''}` : ''}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented ariaLabel="Period" size="sm" value={period} onChange={setPeriod} options={[{ key: 'today', label: 'Today' }, { key: '7d', label: '7 days' }]} />
          <Segmented ariaLabel="Event" size="sm" value={type} onChange={setType} options={[{ key: 'ALL', label: 'All' }, { key: 'ENTER', label: 'Enter' }, { key: 'EXIT', label: 'Exit' }]} />
          <Select selectSize="sm" value={target} onChange={setTarget} placeholder="All fences" options={[{ value: 'CUSTOMER', label: term.customers }, { value: 'TERRITORY', label: term.territories }, { value: 'OFFICE', label: 'Office' }]} className="w-36" />
          <SearchInput value={q} onChange={setQ} placeholder="Search" className="w-40" />
        </div>
      }
    >
      <DataTable rows={rows} columns={columns} rowKey={(g) => g.id} pageSize={8} dense onRowClick={onSelect ? (g) => onSelect(g.employeeId) : undefined} initialSort={{ key: 'at', dir: 'desc' }} emptyTitle="No geofence events" emptyDescription="Try a longer period or clear the filters." rowClassName={(g) => (g.type === 'EXIT' && g.targetType === 'TERRITORY' ? 'bg-red-50/40' : undefined)} />
    </Panel>
  );
}
