import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarCheck, CalendarClock, ClipboardList, Clock3, LayoutDashboard, Plane } from 'lucide-react';
import { todayISO } from '@/lib/time';
import { useScope, useTerm, useWorkspace } from '@/hooks';
import { PageHeader, Tabs } from '@/components/ui';
import { AttendanceRegister, CorrectionsPanel, DailySummary, LeavePanel, ShiftsPanel } from '@/features/ops/AttendanceViews';

type TabKey = 'summary' | 'register' | 'leave' | 'corrections' | 'shifts';
const TABS: TabKey[] = ['summary', 'register', 'leave', 'corrections', 'shifts'];

export default function AttendancePage() {
  const ws = useWorkspace();
  const term = useTerm();
  const { employeeIds } = useScope();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as TabKey | null;
  const tab: TabKey = tabParam && TABS.includes(tabParam) ? tabParam : params.get('id') ? 'register' : 'summary';
  const [date, setDate] = useState(todayISO());
  const ids = useMemo(() => new Set(employeeIds), [employeeIds]);
  const people = useMemo(() => ws.employees.filter((e) => ids.has(e.id) && e.status === 'ACTIVE'), [ws.employees, ids]);
  const pendingLeave = ws.leaves.filter((l) => ids.has(l.employeeId) && l.status === 'PENDING').length;
  const pendingCorr = ws.corrections.filter((c) => ids.has(c.employeeId) && c.status === 'PENDING').length;

  const setTab = (t: TabKey) => {
    const next = new URLSearchParams();
    next.set('tab', t);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        icon={CalendarCheck}
        title="Attendance & leave"
        description={`Daily attendance with GPS and selfie verification, shifts and weekly offs, leave requests and missed-punch corrections for ${people.length} ${term.employees.toLowerCase()}.`}
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'summary', label: 'Daily summary', icon: LayoutDashboard },
          { key: 'register', label: 'Register', icon: ClipboardList },
          { key: 'leave', label: 'Leave', icon: Plane, count: pendingLeave || undefined },
          { key: 'corrections', label: 'Corrections', icon: Clock3, count: pendingCorr || undefined },
          { key: 'shifts', label: 'Shifts & weekly offs', icon: CalendarClock },
        ]}
      />
      {tab === 'summary' && (
        <DailySummary
          employees={people}
          date={date}
          onDateChange={setDate}
          onOpenRecord={(id) => {
            const next = new URLSearchParams();
            next.set('tab', 'register');
            next.set('id', id);
            setParams(next, { replace: true });
          }}
        />
      )}
      {tab === 'register' && <AttendanceRegister employeeIds={ids} />}
      {tab === 'leave' && <LeavePanel employeeIds={ids} />}
      {tab === 'corrections' && <CorrectionsPanel employeeIds={ids} />}
      {tab === 'shifts' && <ShiftsPanel />}
    </>
  );
}
