import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock, Download, MapPinOff, Timer, TrendingUp, XCircle } from 'lucide-react';
import type { Visit } from '@/types';
import { isProductive } from '@/lib/kpi';
import { addDays, todayISO } from '@/lib/time';
import { downloadText, toCsv } from '@/lib/utils';
import { useScope, useTerm, useWorkspace } from '@/hooks';
import { toast } from '@/store/toast';
import { Button, FilterBar, Input, PageHeader, Panel, SearchInput, Segmented, Select, StatCard, Switch, Tabs } from '@/components/ui';
import { empName, custName } from '@/components/domain/Common';
import { VisitsTable } from '@/features/field/VisitsTable';
import { VisitDetailDrawer } from '@/features/field/VisitDetail';

type Preset = 'today' | '7d' | '30d' | 'custom';

export default function VisitsPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const tab = (params.get('tab') as 'all' | 'flagged' | 'missed' | 'pending') ?? 'all';
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const [preset, setPreset] = useState<Preset>('7d');
  const [from, setFrom] = useState(addDays(todayISO(), -6));
  const [to, setTo] = useState(todayISO());
  const [emp, setEmp] = useState('');
  const [status, setStatus] = useState('');
  const [outcome, setOutcome] = useState('');
  const [type, setType] = useState('');
  const [jointOnly, setJointOnly] = useState(false);
  const [q, setQ] = useState('');

  const range = preset === 'today' ? { from: todayISO(), to: todayISO() } : preset === '7d' ? { from: addDays(todayISO(), -6), to: todayISO() } : preset === '30d' ? { from: addDays(todayISO(), -29), to: todayISO() } : { from, to };

  const scoped = useMemo(() => ws.visits.filter((v) => scope.employeeIds.has(v.employeeId)), [ws.visits, scope.employeeIds]);
  const inRange = useMemo(() => scoped.filter((v) => v.date >= range.from && v.date <= range.to), [scoped, range.from, range.to]);
  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return inRange.filter(
      (v) =>
        (!emp || v.employeeId === emp) &&
        (!status || v.status === status) &&
        (!outcome || v.outcome === outcome) &&
        (!type || (type === 'PLANNED' ? v.planned : !v.planned)) &&
        (!jointOnly || !!v.jointWithUserId) &&
        (!qq || custName(ws, v.customerId).toLowerCase().includes(qq) || v.code.toLowerCase().includes(qq) || empName(ws, v.employeeId).toLowerCase().includes(qq)),
    );
  }, [inRange, emp, status, outcome, type, jointOnly, q, ws]);

  const pendingIds = useMemo(() => new Set(ws.approvals.filter((a) => a.type === 'UNPLANNED_VISIT' && a.status === 'PENDING').map((a) => a.refId)), [ws.approvals]);
  const byTab = (list: Visit[]) =>
    tab === 'flagged' ? list.filter((v) => v.flagged || v.mockLocation) : tab === 'missed' ? list.filter((v) => v.status === 'MISSED') : tab === 'pending' ? scoped.filter((v) => pendingIds.has(v.id)) : list;
  const rows = byTab(filtered);

  const completed = filtered.filter((v) => v.status === 'COMPLETED');
  const productive = completed.filter(isProductive).length;
  const avgDur = completed.length ? Math.round(completed.reduce((s, v) => s + (v.durationMin ?? 0), 0) / completed.length) : 0;
  const flagged = filtered.filter((v) => v.flagged || v.mockLocation).length;
  const employees = useMemo(() => ws.employees.filter((e) => scoped.some((v) => v.employeeId === e.id)).sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees, scoped]);

  const exportCsv = () => {
    downloadText(
      `visits-${range.from}-to-${range.to}.csv`,
      toCsv(rows.map((v) => ({ code: v.code, date: v.date, employee: empName(ws, v.employeeId), customer: custName(ws, v.customerId), planned: v.planned ? 'Yes' : 'No', status: v.status, checkIn: v.checkInAt ?? '', checkOut: v.checkOutAt ?? '', durationMin: v.durationMin ?? '', distanceM: v.distanceFromCustomerM ?? '', withinRadius: v.withinRadius === undefined ? '' : v.withinRadius ? 'Yes' : 'No', outcome: v.outcome ?? '', orderValue: v.orderValue ?? '', missedReason: v.missedReason ?? '' }))),
      'text/csv',
    );
    toast.success('CSV downloaded', `${rows.length} ${term.visits.toLowerCase()}.`);
  };

  return (
    <>
      <PageHeader
        icon={ClipboardCheck}
        title={term.visits}
        description={`Planned and permitted unplanned ${term.visits.toLowerCase()} with geo-radius verification, dynamic form data, evidence and outcomes.`}
        actions={
          <Button icon={Download} onClick={exportCsv} disabled={!rows.length}>
            Export CSV
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Total" value={filtered.length} icon={ClipboardCheck} hint={`${range.from === range.to ? 'today' : `${range.from.slice(5)} → ${range.to.slice(5)}`}`} />
        <StatCard label="Completed" value={completed.length} icon={CheckCircle2} hint={`${filtered.filter((v) => v.status === 'IN_PROGRESS').length} in progress`} />
        <StatCard label="Missed" value={filtered.filter((v) => v.status === 'MISSED').length} icon={XCircle} onClick={() => setParam('tab', 'missed')} />
        <StatCard label="Flagged (radius / mock)" value={flagged} icon={MapPinOff} onClick={() => setParam('tab', 'flagged')} />
        <StatCard label="Productive" value={`${completed.length ? Math.round((productive / completed.length) * 100) : 0}%`} icon={TrendingUp} hint={`${productive} of ${completed.length}`} />
        <StatCard label="Avg. duration" value={`${avgDur}m`} icon={Timer} hint={`${filtered.filter((v) => !v.planned).length} unplanned`} />
      </div>

      <Panel>
        <div className="border-b border-line px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParam('tab', k === 'all' ? null : k)}
            items={[
              { key: 'all', label: `All ${term.visits.toLowerCase()}` },
              { key: 'flagged', label: 'Flagged', icon: AlertTriangle, count: filtered.filter((v) => v.flagged || v.mockLocation).length },
              { key: 'missed', label: 'Missed', icon: XCircle, count: filtered.filter((v) => v.status === 'MISSED').length },
              { key: 'pending', label: 'Unplanned awaiting approval', icon: Clock, count: scoped.filter((v) => pendingIds.has(v.id)).length },
            ]}
          />
        </div>
        <FilterBar className="border-b border-line px-4 py-3">
          <Segmented size="sm" value={preset} onChange={setPreset} options={[{ key: 'today', label: 'Today' }, { key: '7d', label: '7 days' }, { key: '30d', label: '30 days' }, { key: 'custom', label: 'Custom' }]} />
          {preset === 'custom' && (
            <>
              <Input type="date" inputSize="sm" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-36" aria-label="From date" />
              <Input type="date" inputSize="sm" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-36" aria-label="To date" />
            </>
          )}
          <SearchInput value={q} onChange={setQ} placeholder={`${term.customer}, code or ${term.employee.toLowerCase()}…`} className="w-full sm:w-56" />
          <Select selectSize="sm" value={emp} onChange={setEmp} placeholder={`All ${term.employees.toLowerCase()}`} options={employees.map((e) => ({ value: e.id, label: e.fullName }))} className="w-44" />
          <Select selectSize="sm" value={status} onChange={setStatus} placeholder="Any status" options={['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'CANCELLED'].map((s) => ({ value: s, label: s.replace('_', ' ').toLowerCase() }))} className="w-36" />
          <Select selectSize="sm" value={outcome} onChange={setOutcome} placeholder="Any outcome" options={ws.visitOutcomes} className="w-44" />
          <Select selectSize="sm" value={type} onChange={setType} placeholder="Planned & unplanned" options={[{ value: 'PLANNED', label: 'Planned' }, { value: 'UNPLANNED', label: 'Unplanned' }]} className="w-44" />
          <label className="inline-flex items-center gap-2 text-xs text-ink-2">
            <Switch size="sm" checked={jointOnly} onChange={setJointOnly} /> Joint only
          </label>
        </FilterBar>
        <VisitsTable ws={ws} rows={rows} onOpen={(v) => setParam('id', v.id)} />
      </Panel>

      <VisitDetailDrawer visitId={openId} onClose={() => setParam('id', null)} portal="ORG" />
    </>
  );
}
