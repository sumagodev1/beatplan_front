import { useMemo, useState } from 'react';
import { CalendarCheck, Inbox } from 'lucide-react';
import type { ApprovalRequest } from '@/types';
import { canAct, REQUEST_TYPES } from '@/lib/approvals';
import { fmtShortDate, relativeTime, todayISO } from '@/lib/time';
import { useMe, useScope, useWorkspace } from '@/hooks';
import { PersonCell, empName } from '@/components/domain/Common';
import { Badge, DataTable, Drawer, EmptyState, PageHeader, Panel, Segmented, StatusBadge, type Column } from '@/components/ui';
import { ApprovalRoute } from '@/components/domain/Common';
import { ApprovalActions } from '@/features/ops/ApprovalActions';
import { AttendanceRegister, DailySummary, TeamLeaveCalendar } from '@/features/ops/AttendanceViews';

export default function ManagerAttendancePage() {
  const ws = useWorkspace();
  const me = useMe();
  const { employeeIds } = useScope();
  const team = useMemo(() => new Set([...employeeIds].filter((id) => id !== me.id)), [employeeIds, me.id]);
  const people = useMemo(() => ws.employees.filter((e) => team.has(e.id) && e.status === 'ACTIVE'), [ws.employees, team]);
  const [date, setDate] = useState(todayISO());
  const [view, setView] = useState<'today' | 'register'>('today');
  const [sel, setSel] = useState<string | null>(null);

  const pending = ws.approvals.filter((a) => (a.type === 'LEAVE' || a.type === 'ATTENDANCE_CORRECTION') && a.status === 'PENDING' && team.has(a.requesterId));
  const mine = pending.filter((a) => canAct(ws, a, me.id));
  const selected = ws.approvals.find((a) => a.id === sel);

  const columns: Column<ApprovalRequest>[] = [
    { key: 'who', header: 'Requester', cell: (a) => <PersonCell name={empName(ws, a.requesterId)} size="xs" />, sortValue: (a) => empName(ws, a.requesterId) },
    { key: 'type', header: 'Type', cell: (a) => <Badge tone={a.type === 'LEAVE' ? 'violet' : 'sky'}>{REQUEST_TYPES[a.type].label}</Badge>, sortValue: (a) => a.type },
    { key: 'title', header: 'Request', cell: (a) => <span className="line-clamp-1">{a.title}</span>, sortValue: (a) => a.title },
    { key: 'summary', header: 'Details', cell: (a) => <span className="line-clamp-1 max-w-[260px] text-ink-3">{a.summary}</span>, sortable: false, hideBelow: 'lg' },
    { key: 'at', header: 'Submitted', cell: (a) => relativeTime(a.createdAt), sortValue: (a) => a.createdAt, hideBelow: 'md' },
    { key: 'lvl', header: 'Level', cell: (a) => `${a.currentStep + 1} / ${a.steps.length}`, sortable: false, hideBelow: 'md' },
    { key: 'act', header: '', sortable: false, cell: (a) => <ApprovalActions req={a} size="xs" /> },
  ];

  return (
    <>
      <PageHeader icon={CalendarCheck} title="Attendance monitoring" description="Your team's attendance today and over time, planned leave, and the leave / missed-punch requests waiting for you." />
      <div className="space-y-4">
        <Panel
          title={
            <span className="inline-flex items-center gap-2">
              <Inbox size={15} className="text-ink-3" /> Pending team requests
              <span className="tabular text-xs font-normal text-ink-3">{mine.length} need your action · {pending.length} open</span>
            </span>
          }
        >
          <DataTable rows={pending} columns={columns} rowKey={(a) => a.id} onRowClick={(a) => setSel(a.id)} pageSize={6} dense initialSort={{ key: 'at', dir: 'desc' }} empty={<EmptyState compact icon={Inbox} title="No pending leave or correction requests" />} />
        </Panel>

        <div className="flex items-center justify-between">
          <Segmented value={view} onChange={setView} options={[{ key: 'today', label: 'Daily view' }, { key: 'register', label: 'Date range' }]} />
          <span className="text-xs text-ink-3">{people.length} team members</span>
        </div>
        {view === 'today' ? <DailySummary employees={people} date={date} onDateChange={setDate} /> : <AttendanceRegister employeeIds={team} initialDays={14} />}
        <TeamLeaveCalendar employeeIds={team} />
      </div>
      <Drawer open={Boolean(selected)} onClose={() => setSel(null)} title={selected ? `${selected.code} · ${selected.title}` : ''} description={selected ? `${empName(ws, selected.requesterId)} · ${fmtShortDate(selected.createdAt)}` : undefined} footer={selected ? <ApprovalActions req={selected} /> : undefined}>
        {selected && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <StatusBadge status={selected.status} />
              <span className="text-xs text-ink-3">Rule: {selected.ruleName}</span>
            </div>
            <p className="text-[13px] text-ink-2">{selected.summary}</p>
            <ApprovalRoute ws={ws} req={selected} />
          </div>
        )}
      </Drawer>
    </>
  );
}
