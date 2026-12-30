import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, CheckCircle2, ClipboardList, Columns3, Download, Inbox, List, Loader, Send, Undo2 } from 'lucide-react';
import type { Employee, Task, WorkflowTransition } from '@/types';
import { isTaskOverdue } from '@/lib/kpi';
import { addDays, fmtShortDate, relativeTime, startOfWeek, todayISO } from '@/lib/time';
import { downloadText, toCsv } from '@/lib/utils';
import { useMe, usePerms, useWorkspace, useWriteBlock } from '@/hooks';
import { PersonCell, empName } from '@/components/domain/Common';
import { Badge, Button, Callout, Checkbox, DataTable, EmptyState, Panel, SearchInput, Segmented, Select, StatCard, StatusBadge, type Column } from '@/components/ui';
import { TASK_PRIORITIES, taskStates, taskTransitions } from './helpers';
import { PriorityBadge, TaskBoard } from './TaskBoard';

type DueFilter = 'any' | 'today' | 'week' | 'next7' | 'past';

export interface TaskFilters {
  q: string;
  assignee: string;
  category: string;
  priority: string;
  status: string;
  overdue: boolean;
  due: DueFilter;
}

const EMPTY: TaskFilters = { q: '', assignee: '', category: '', priority: '', status: '', overdue: false, due: 'any' };

/** KPI row for a set of tasks (open, in progress, awaiting review, overdue, closed this week, completion). */
export function TaskStats({ tasks, onOverdue }: { tasks: Task[]; onOverdue?: () => void }) {
  const weekStart = startOfWeek(todayISO());
  const open = tasks.filter((t) => t.status === 'OPEN' || t.status === 'ACCEPTED').length;
  const progress = tasks.filter((t) => t.status === 'IN_PROGRESS' || t.status === 'RETURNED').length;
  const returned = tasks.filter((t) => t.status === 'RETURNED').length;
  const submitted = tasks.filter((t) => t.status === 'SUBMITTED').length;
  const overdue = tasks.filter((t) => isTaskOverdue(t.status, t.dueDate)).length;
  const closedWeek = tasks.filter((t) => t.status === 'CLOSED' && t.updatedAt.slice(0, 10) >= weekStart).length;
  const closed = tasks.filter((t) => t.status === 'CLOSED').length;
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <StatCard label="Open / accepted" value={open} icon={Inbox} />
      <StatCard label="In progress" value={progress} icon={Loader} hint={`${returned} returned for rework`} />
      <StatCard label="Awaiting review" value={submitted} icon={Send} />
      <StatCard label="Overdue" value={<span className={overdue ? 'text-red-700' : ''}>{overdue}</span>} icon={AlertTriangle} onClick={onOverdue} hint={onOverdue ? 'Show overdue' : undefined} />
      <StatCard label="Closed this week" value={closedWeek} icon={CheckCircle2} />
      <StatCard label="Completion" value={tasks.length ? `${Math.round((closed / tasks.length) * 100)}%` : '—'} hint={`${closed} of ${tasks.length} closed`} />
    </div>
  );
}

export function applyTaskFilters(tasks: Task[], f: TaskFilters, ws: ReturnType<typeof useWorkspace>): Task[] {
  const today = todayISO();
  const weekStart = startOfWeek(today);
  const q = f.q.trim().toLowerCase();
  return tasks.filter((t) => {
    if (f.assignee && t.assigneeId !== f.assignee) return false;
    if (f.category && t.categoryId !== f.category) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.status && t.status !== f.status) return false;
    if (f.overdue && !isTaskOverdue(t.status, t.dueDate)) return false;
    if (f.due === 'today' && t.dueDate !== today) return false;
    if (f.due === 'week' && (t.dueDate < weekStart || t.dueDate > addDays(weekStart, 6))) return false;
    if (f.due === 'next7' && (t.dueDate < today || t.dueDate > addDays(today, 7))) return false;
    if (f.due === 'past' && t.dueDate >= today) return false;
    if (q && !`${t.code} ${t.title} ${empName(ws, t.assigneeId)} ${t.link?.label ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/**
 * Task list / kanban workspace with filters (assignee, category, priority, status, overdue, due date)
 * shared by the Org Admin and Manager portals. Detail opens via ?id=.
 */
export function TaskWorkspace({
  tasks,
  assignees,
  onTransition,
  defaultView = 'list',
  initial,
  actions,
  title = 'Tasks',
}: {
  tasks: Task[];
  assignees: Employee[];
  onTransition: (task: Task, tr: WorkflowTransition) => void;
  defaultView?: 'list' | 'board';
  initial?: Partial<TaskFilters>;
  actions?: React.ReactNode;
  title?: string;
}) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'list' | 'board'>(defaultView);
  const [f, setF] = useState<TaskFilters>({ ...EMPTY, ...initial });
  const rows = useMemo(() => applyTaskFilters(tasks, f, ws), [tasks, f, ws]);
  const states = taskStates(ws);
  const active = [f.q, f.assignee, f.category, f.priority, f.status, f.overdue, f.due !== 'any'].filter(Boolean).length;
  const open = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('id', id);
    setParams(next, { replace: true });
  };

  const exportCsv = () => {
    downloadText(
      `tasks-${todayISO()}.csv`,
      toCsv(
        rows.map((t) => ({
          code: t.code,
          title: t.title,
          category: ws.taskCategories.find((c) => c.id === t.categoryId)?.name ?? '',
          assignee: empName(ws, t.assigneeId),
          priority: t.priority,
          status: t.status,
          due: t.dueDate,
          overdue: isTaskOverdue(t.status, t.dueDate) ? 'yes' : 'no',
          link: t.link?.label ?? '',
          group: t.groupId ?? '',
        })),
      ),
      'text/csv',
    );
  };

  const columns: Column<Task>[] = [
    {
      key: 'code',
      header: 'Task',
      sortValue: (t) => t.code,
      cell: (t) => (
        <div className="min-w-[200px]">
          <div className="line-clamp-1 font-medium">{t.title}</div>
          <div className="text-xs text-ink-3">
            {t.code} · {ws.taskCategories.find((c) => c.id === t.categoryId)?.name}
            {t.groupId && (
              <Badge tone="sky" className="ml-1.5">
                team
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    { key: 'assignee', header: 'Assignee', sortValue: (t) => empName(ws, t.assigneeId), cell: (t) => <PersonCell name={empName(ws, t.assigneeId)} size="xs" />, hideBelow: 'md' },
    { key: 'priority', header: 'Priority', sortValue: (t) => TASK_PRIORITIES.indexOf(t.priority), cell: (t) => <PriorityBadge priority={t.priority} />, hideBelow: 'sm' },
    {
      key: 'due',
      header: 'Due',
      sortValue: (t) => t.dueDate,
      cell: (t) =>
        isTaskOverdue(t.status, t.dueDate) ? (
          <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap text-red-600">
            <AlertTriangle size={12} />
            {fmtShortDate(t.dueDate)}
          </span>
        ) : (
          <span className="whitespace-nowrap">{fmtShortDate(t.dueDate)}</span>
        ),
    },
    { key: 'status', header: 'Status', sortValue: (t) => t.status, cell: (t) => <StatusBadge status={t.status} /> },
    { key: 'link', header: 'Linked to', sortable: false, hideBelow: 'xl', cell: (t) => (t.link ? <span className="line-clamp-1 max-w-[160px] text-xs text-ink-3">{t.link.label}</span> : <span className="text-ink-4">—</span>) },
    { key: 'updated', header: 'Updated', sortValue: (t) => t.updatedAt, hideBelow: 'xl', cell: (t) => <span className="text-xs whitespace-nowrap text-ink-3">{relativeTime(t.updatedAt)}</span> },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      hideBelow: 'md',
      cell: (t) => {
        const allowed = block ? [] : taskTransitions(ws, t, me.id, perms).filter((c) => c.allowed).slice(0, 2);
        return (
          <span className="inline-flex gap-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
            {allowed.map((c) => (
              <Button
                key={c.transition.id}
                size="xs"
                variant={c.transition.to === 'RETURNED' ? 'ghost' : c.transition.to === 'CLOSED' ? 'success' : 'secondary'}
                icon={c.transition.to === 'RETURNED' ? Undo2 : c.transition.to === 'CLOSED' ? CheckCircle2 : undefined}
                onClick={() => onTransition(t, c.transition)}
              >
                {c.transition.to === 'RETURNED' ? 'Return' : c.transition.label}
              </Button>
            ))}
          </span>
        );
      },
    },
  ];

  return (
    <Panel
      title={title}
      description={`${rows.length} of ${tasks.length} tasks${active ? ` · ${active} filter(s)` : ''}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented ariaLabel="View" size="sm" value={view} onChange={setView} options={[{ key: 'list', label: 'List', icon: List }, { key: 'board', label: 'Board', icon: Columns3 }]} />
          <Button size="sm" variant="secondary" icon={Download} onClick={exportCsv}>
            CSV
          </Button>
          {actions}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <SearchInput className="w-full sm:w-56" value={f.q} onChange={(q) => setF({ ...f, q })} placeholder="Search code, title, assignee…" />
        <Select className="w-[calc(50%-4px)] sm:w-40" selectSize="sm" value={f.assignee} placeholder="All assignees" options={assignees.map((e) => ({ value: e.id, label: e.fullName }))} onChange={(v) => setF({ ...f, assignee: v })} />
        <Select className="w-[calc(50%-4px)] sm:w-40" selectSize="sm" value={f.category} placeholder="All categories" options={ws.taskCategories.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => setF({ ...f, category: v })} />
        <Select className="w-[calc(50%-4px)] sm:w-32" selectSize="sm" value={f.priority} placeholder="Any priority" options={TASK_PRIORITIES.map((p) => ({ value: p, label: p.charAt(0) + p.slice(1).toLowerCase() }))} onChange={(v) => setF({ ...f, priority: v })} />
        <Select className="w-[calc(50%-4px)] sm:w-36" selectSize="sm" value={f.status} placeholder="Any status" options={states.map((s) => ({ value: s.key, label: s.label }))} onChange={(v) => setF({ ...f, status: v })} />
        <Select
          className="w-[calc(50%-4px)] sm:w-40"
          selectSize="sm"
          value={f.due}
          options={[
            { value: 'any', label: 'Any due date' },
            { value: 'today', label: 'Due today' },
            { value: 'week', label: 'Due this week' },
            { value: 'next7', label: 'Next 7 days' },
            { value: 'past', label: 'Due date passed' },
          ]}
          onChange={(v) => setF({ ...f, due: v as DueFilter })}
        />
        <div className="flex items-center gap-3">
          <Checkbox checked={f.overdue} onChange={(v) => setF({ ...f, overdue: v })} label="Overdue only" />
          {active > 0 && (
            <Button size="xs" variant="link" onClick={() => setF(EMPTY)}>
              Clear
            </Button>
          )}
        </div>
      </div>
      {view === 'list' ? (
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(t) => t.id}
          onRowClick={(t) => open(t.id)}
          pageSize={12}
          initialSort={{ key: 'due', dir: 'asc' }}
          rowClassName={(t) => (isTaskOverdue(t.status, t.dueDate) ? 'bg-red-50/40' : undefined)}
          empty={<EmptyState compact icon={ClipboardList} title="No tasks match the filters" />}
        />
      ) : (
        <div className="p-3">
          <TaskBoard tasks={rows} onOpen={open} onTransition={onTransition} />
        </div>
      )}
    </Panel>
  );
}

/** Warning banner summarising overdue tasks, with a shortcut to filter them. */
export function OverdueCallout({ tasks, onShow }: { tasks: Task[]; onShow: () => void }) {
  const ws = useWorkspace();
  const overdue = tasks.filter((t) => isTaskOverdue(t.status, t.dueDate)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!overdue.length) return null;
  const people = new Set(overdue.map((t) => t.assigneeId)).size;
  const urgent = overdue.filter((t) => t.priority === 'URGENT' || t.priority === 'HIGH').length;
  const oldest = overdue[0];
  return (
    <Callout
      tone="warning"
      className="mb-4"
      icon={AlertTriangle}
      title={`${overdue.length} overdue task${overdue.length === 1 ? '' : 's'} across ${people} ${people === 1 ? 'person' : 'people'}`}
      action={
        <Button size="xs" variant="secondary" onClick={onShow}>
          Show overdue
        </Button>
      }
    >
      {urgent > 0 ? `${urgent} of them are high or urgent priority. ` : ''}Oldest: {oldest.code} ({empName(ws, oldest.assigneeId)}, due {fmtShortDate(oldest.dueDate)}).
    </Callout>
  );
}
