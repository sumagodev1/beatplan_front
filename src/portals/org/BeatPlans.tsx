import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, Copy, Download, LayoutTemplate, MoreHorizontal, Plus, Route, UserRoundCog } from 'lucide-react';
import type { BeatPlan } from '@/types';
import { addDays, fmtShortDate, startOfWeek, todayISO } from '@/lib/time';
import { cn, downloadText, toCsv } from '@/lib/utils';
import { useScope, usePerms, useTerm, useWorkspace, useWriteBlock } from '@/hooks';
import { Button, DataTable, EmptyState, FilterBar, IconButton, Menu, PageHeader, Panel, Progress, SearchInput, Select, StatusBadge, Tabs, type Column } from '@/components/ui';
import { PersonCell, empName } from '@/components/domain/Common';
import { PERIOD_LABEL, RECURRENCE_LABEL, planStats, weekOptions } from '@/features/field/helpers';
import { CopyPlanDialog, CreatePlanDialog, ReassignPlanDialog, ReschedulePlanDialog } from '@/features/field/PlanDialogs';
import { toast } from '@/store/toast';

const STATUSES: BeatPlan['status'][] = ['DRAFT', 'SUBMITTED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'];

export default function BeatPlansPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const scope = useScope();
  const block = useWriteBlock();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'templates' ? 'templates' : 'plans';
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [emp, setEmp] = useState('');
  const [period, setPeriod] = useState('');
  const [week, setWeek] = useState('');
  const [creating, setCreating] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'copy' | 'reassign' | 'reschedule'; plan: BeatPlan } | null>(null);

  // ?id= deep link → detail route
  useEffect(() => {
    const id = params.get('id');
    if (id) navigate(`/org/beat-plans/${id}`, { replace: true });
  }, [params, navigate]);

  const inScope = useMemo(() => ws.beatPlans.filter((p) => scope.employeeIds.has(p.employeeId)), [ws.beatPlans, scope.employeeIds]);
  const plans = inScope.filter((p) => !p.isTemplate);
  const templates = inScope.filter((p) => p.isTemplate);
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s, plans.filter((p) => p.status === s).length])), [plans]);
  const employees = useMemo(() => ws.employees.filter((e) => inScope.some((p) => p.employeeId === e.id)).sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees, inScope]);

  const rows = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const src = tab === 'templates' ? templates : plans;
    return src
      .filter((p) => (!status || p.status === status) && (!emp || p.employeeId === emp) && (!week || (p.startDate <= addDays(week, 6) && p.endDate >= week)))
      .filter((p) => !period || (period === 'RECURRING' ? p.recurrence !== 'NONE' : p.period === period))
      .filter((p) => !qq || p.name.toLowerCase().includes(qq) || p.code.toLowerCase().includes(qq) || empName(ws, p.employeeId).toLowerCase().includes(qq))
      .sort((a, b) => b.startDate.localeCompare(a.startDate) || a.code.localeCompare(b.code));
  }, [tab, templates, plans, status, emp, week, period, q, ws]);

  const canCreate = (perms.has('bpl.plan.create') || perms.isOrgAdmin) && !block;
  const canReassign = perms.has('bpl.plan.reassign') && !block;

  const columns: Column<BeatPlan>[] = [
    {
      key: 'name',
      header: term.beatPlan,
      sortValue: (p) => p.name,
      cell: (p) => (
        <div className="min-w-0">
          <div className="truncate font-medium">{p.name}</div>
          <div className="font-mono text-xs text-ink-3">{p.code}</div>
        </div>
      ),
    },
    { key: 'employee', header: term.employee, sortValue: (p) => empName(ws, p.employeeId), cell: (p) => <PersonCell name={empName(ws, p.employeeId)} sub={ws.employees.find((e) => e.id === p.employeeId)?.designation} /> },
    { key: 'period', header: 'Period', sortValue: (p) => p.period, hideBelow: 'lg', cell: (p) => <div><div>{PERIOD_LABEL[p.period]}</div><div className="text-xs text-ink-3">{RECURRENCE_LABEL[p.recurrence]}</div></div> },
    { key: 'dates', header: 'Dates', sortValue: (p) => p.startDate, cell: (p) => <span className="whitespace-nowrap">{fmtShortDate(p.startDate)} – {fmtShortDate(p.endDate)}</span> },
    {
      key: 'stops',
      header: 'Planned · visited · missed',
      sortValue: (p) => p.stops.length,
      hideBelow: 'md',
      cell: (p) => {
        const s = planStats(p);
        return (
          <span className="tabular whitespace-nowrap">
            {s.total} · <span className="text-emerald-700">{s.visited}</span> · <span className={cn(s.missed ? 'text-red-700' : 'text-ink-3')}>{s.missed}</span>
          </span>
        );
      },
    },
    {
      key: 'adherence',
      header: 'Adherence',
      sortValue: (p) => planStats(p).adherencePct,
      hideBelow: 'md',
      cell: (p) => {
        const s = planStats(p);
        if (!s.due) return <span className="text-xs text-ink-4">Not started</span>;
        return (
          <div className="flex w-28 items-center gap-2">
            <Progress value={s.adherencePct} size="sm" tone={s.adherencePct >= 80 ? 'green' : s.adherencePct >= 60 ? 'amber' : 'red'} />
            <span className="tabular w-9 text-right text-xs">{s.adherencePct}%</span>
          </div>
        );
      },
    },
    { key: 'status', header: 'Status', sortValue: (p) => p.status, cell: (p) => <StatusBadge status={p.status} /> },
    {
      key: 'actions',
      header: '',
      sortable: false,
      width: '44px',
      cell: (p) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Menu
            trigger={(t) => <IconButton icon={MoreHorizontal} label="Plan actions" size="sm" {...t} />}
            items={[
              { label: 'Open', icon: Route, onClick: () => navigate(`/org/beat-plans/${p.id}`) },
              { label: p.isTemplate ? 'Use template…' : 'Copy…', icon: Copy, disabled: !canCreate, onClick: () => setDialog({ kind: 'copy', plan: p }) },
              { label: 'Reassign…', icon: UserRoundCog, disabled: !canReassign || p.status === 'COMPLETED' || !!p.isTemplate, onClick: () => setDialog({ kind: 'reassign', plan: p }) },
              { label: 'Reschedule…', icon: CalendarClock, disabled: !canReassign || p.status === 'COMPLETED' || !!p.isTemplate, onClick: () => setDialog({ kind: 'reschedule', plan: p }) },
            ]}
          />
        </span>
      ),
    },
  ];

  const exportCsv = () => {
    downloadText(
      `${term.beatPlans.toLowerCase().replace(/\s+/g, '-')}-${todayISO()}.csv`,
      toCsv(
        rows.map((p) => {
          const s = planStats(p);
          return { code: p.code, name: p.name, employee: empName(ws, p.employeeId), period: p.period, recurrence: p.recurrence, start: p.startDate, end: p.endDate, status: p.status, stops: s.total, visited: s.visited, missed: s.missed, adherencePct: s.adherencePct };
        }),
      ),
      'text/csv',
    );
    toast.success('CSV downloaded', `${rows.length} plans exported.`);
  };

  const thisWeek = startOfWeek(todayISO());

  return (
    <>
      <PageHeader
        icon={Route}
        title={term.beatPlans}
        description={`Daily, weekly, monthly and recurring ${term.beatPlans.toLowerCase()} — sequence ${term.customers.toLowerCase()}, submit for approval and track planned vs actual.`}
        actions={
          <>
            <Button icon={Download} onClick={exportCsv} disabled={!rows.length}>
              Export CSV
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} disabled={!canCreate} title={canCreate ? undefined : block ?? 'Requires bpl.plan.create'}>
              New {term.beatPlan.toLowerCase()}
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(status === s ? '' : s)}
            className={cn('rounded-xl border bg-surface px-3 py-2 text-left shadow-card transition-colors', status === s ? 'border-brand-500 ring-2 ring-brand-100' : 'border-line hover:border-brand-300')}
          >
            <StatusBadge status={s} />
            <div className="tabular mt-1 text-xl font-semibold">{counts[s] ?? 0}</div>
          </button>
        ))}
      </div>

      <Panel>
        <div className="border-b border-line px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParams(k === 'templates' ? { tab: 'templates' } : {}, { replace: true })}
            items={[
              { key: 'plans', label: 'Plans', icon: Route, count: plans.length },
              { key: 'templates', label: 'Templates', icon: LayoutTemplate, count: templates.length },
            ]}
          />
        </div>
        <FilterBar className="border-b border-line px-4 py-3">
          <SearchInput value={q} onChange={setQ} placeholder="Search plan, code or employee…" className="w-full sm:w-64" />
          <Select value={status} onChange={setStatus} placeholder="All statuses" options={STATUSES.map((s) => ({ value: s, label: s.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) }))} className="w-40" />
          <Select value={emp} onChange={setEmp} placeholder={`All ${term.employees.toLowerCase()}`} options={employees.map((e) => ({ value: e.id, label: e.fullName }))} className="w-48" />
          <Select value={period} onChange={setPeriod} placeholder="Any period" options={[{ value: 'DAILY', label: 'Daily' }, { value: 'WEEKLY', label: 'Weekly' }, { value: 'MONTHLY', label: 'Monthly' }, { value: 'RECURRING', label: 'Recurring only' }]} className="w-40" />
          <Select value={week} onChange={setWeek} placeholder="Any week" options={weekOptions(3)} className="w-44" />
          {(status || emp || period || week || q) && (
            <Button size="sm" variant="ghost" onClick={() => { setStatus(''); setEmp(''); setPeriod(''); setWeek(''); setQ(''); }}>
              Clear
            </Button>
          )}
          {!week && (
            <Button size="sm" variant="subtle" onClick={() => setWeek(thisWeek)} className="ml-auto">
              This week
            </Button>
          )}
        </FilterBar>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(p) => p.id}
          onRowClick={(p) => navigate(`/org/beat-plans/${p.id}`)}
          pageSize={15}
          empty={
            <EmptyState
              icon={tab === 'templates' ? LayoutTemplate : Route}
              title={tab === 'templates' ? 'No templates yet' : `No ${term.beatPlans.toLowerCase()} match the filters`}
              description={tab === 'templates' ? 'Create a plan with “Save as reusable template”, or copy an existing plan as a template.' : 'Change the filters or create a new plan.'}
            />
          }
        />
      </Panel>

      <CreatePlanDialog ws={ws} open={creating} onClose={() => setCreating(false)} basePath={(id) => `/org/beat-plans/${id}`} />
      <CopyPlanDialog ws={ws} plan={dialog?.kind === 'copy' ? dialog.plan : null} open={dialog?.kind === 'copy'} onClose={() => setDialog(null)} basePath={(id) => `/org/beat-plans/${id}`} />
      <ReassignPlanDialog ws={ws} plan={dialog?.kind === 'reassign' ? dialog.plan : null} open={dialog?.kind === 'reassign'} onClose={() => setDialog(null)} />
      <ReschedulePlanDialog ws={ws} plan={dialog?.kind === 'reschedule' ? dialog.plan : null} open={dialog?.kind === 'reschedule'} onClose={() => setDialog(null)} />
    </>
  );
}
