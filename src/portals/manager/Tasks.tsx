import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { t as tr } from '@/i18n';
import { AlertTriangle, CheckCircle2, ClipboardList, Columns3, Inbox, List, Plus, Undo2 } from 'lucide-react';
import type { Task } from '@/types';
import { isTaskOverdue } from '@/lib/kpi';
import { fmtShortDate, relativeTime } from '@/lib/time';
import { useMe, usePerms, useScope, useWorkspace, useWriteBlock } from '@/hooks';
import { PersonCell, empName } from '@/components/domain/Common';
import { Badge, Button, DataTable, EmptyState, PageHeader, Panel, Tabs, type Column } from '@/components/ui';
import { taskTransitions } from '@/features/ops/helpers';
import { PriorityBadge } from '@/features/ops/TaskBoard';
import { TaskCreateDialog, type TaskTeam } from '@/features/ops/TaskCreateDialog';
import { TaskDetailDrawer } from '@/features/ops/TaskDetailDrawer';
import { useTaskTransition } from '@/features/ops/TaskTransition';
import { TaskStats, TaskWorkspace } from '@/features/ops/TaskWorkspace';

type TabKey = 'board' | 'review' | 'overdue' | 'all';

export default function ManagerTasksPage() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const { employeeIds } = useScope();
  const [params, setParams] = useSearchParams();
  const team = useMemo(() => new Set([...employeeIds].filter((id) => id !== me.id)), [employeeIds, me.id]);
  const [creating, setCreating] = useState(false);
  const tabParam = params.get('tab') as TabKey | null;
  const tab: TabKey = tabParam && ['board', 'review', 'overdue', 'all'].includes(tabParam) ? tabParam : 'board';
  const { start, dialog } = useTaskTransition();
  const tasks = useMemo(() => ws.tasks.filter((t) => team.has(t.assigneeId)), [ws.tasks, team]);
  const members = useMemo(() => ws.employees.filter((e) => team.has(e.id) && e.status === 'ACTIVE' && e.workMode !== 'OFFICE'), [ws.employees, team]);
  const teams: TaskTeam[] = members.length ? [{ id: me.id, label: `Whole team (${members.length})`, memberIds: members.map((e) => e.id) }] : [];
  const review = tasks.filter((t) => t.status === 'SUBMITTED');
  const overdue = tasks.filter((t) => isTaskOverdue(t.status, t.dueDate));

  const setTab = (t: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    next.delete('id');
    setParams(next, { replace: true });
  };
  const openTask = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('id', id);
    setParams(next, { replace: true });
  };

  const reviewCols: Column<Task>[] = [
    { key: 'task', header: 'Task', sortValue: (t) => t.code, cell: (t) => <div className="min-w-0"><div className="line-clamp-1 font-medium">{t.title}</div><div className="text-xs text-ink-3">{t.code} · {ws.taskCategories.find((c) => c.id === t.categoryId)?.name}</div></div> },
    { key: 'who', header: 'Submitted by', sortValue: (t) => empName(ws, t.assigneeId), cell: (t) => <PersonCell name={empName(ws, t.assigneeId)} size="xs" sub={relativeTime(t.updatedAt)} /> },
    { key: 'ev', header: 'Evidence', sortable: false, hideBelow: 'md', cell: (t) => <span className="text-xs text-ink-3">{[t.evidence.photos ? `${t.evidence.photos} photo(s)` : '', t.evidence.gps ? 'GPS' : '', t.evidence.signature ? 'signature' : ''].filter(Boolean).join(' · ') || '—'}</span> },
    { key: 'priority', header: 'Priority', sortValue: (t) => t.priority, cell: (t) => <PriorityBadge priority={t.priority} />, hideBelow: 'sm' },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (t) => (
        <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
          {taskTransitions(ws, t, me.id, perms)
            .filter((c) => c.allowed && !block)
            .map((c) => (
              <Button key={c.transition.id} size="xs" variant={c.transition.to === 'CLOSED' ? 'success' : 'ghost'} icon={c.transition.to === 'CLOSED' ? CheckCircle2 : Undo2} onClick={() => start(t, c.transition)}>
                {c.transition.label}
              </Button>
            ))}
        </span>
      ),
    },
  ];

  const overdueCols: Column<Task>[] = [
    { key: 'task', header: 'Task', sortValue: (t) => t.code, cell: (t) => <div className="min-w-0"><div className="line-clamp-1 font-medium">{t.title}</div><div className="text-xs text-ink-3">{t.code}</div></div> },
    { key: 'who', header: 'Assignee', sortValue: (t) => empName(ws, t.assigneeId), cell: (t) => <PersonCell name={empName(ws, t.assigneeId)} size="xs" /> },
    { key: 'due', header: 'Due', sortValue: (t) => t.dueDate, cell: (t) => <span className="font-medium text-red-600">{fmtShortDate(t.dueDate)}</span> },
    { key: 'status', header: 'Status', sortValue: (t) => t.status, cell: (t) => <Badge tone={t.status === 'RETURNED' ? 'amber' : 'neutral'}>{t.status.replace('_', ' ').toLowerCase()}</Badge>, hideBelow: 'sm' },
    { key: 'priority', header: 'Priority', sortValue: (t) => t.priority, cell: (t) => <PriorityBadge priority={t.priority} />, hideBelow: 'md' },
  ];

  return (
    <>
      <PageHeader
        icon={ClipboardList}
        title="Task assignment"
        description="Assign tasks to one team member or the whole team, review submitted evidence, close or return work with a comment."
        actions={
          perms.has('task.record.create') ? (
            <Button icon={Plus} disabled={Boolean(block) || !members.length} title={block ?? undefined} onClick={() => setCreating(true)}>
              Assign task
            </Button>
          ) : undefined
        }
      />
      <TaskStats tasks={tasks} onOverdue={() => setTab('overdue')} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'board', label: 'Team board', icon: Columns3 },
          { key: 'review', label: 'Review queue', icon: Inbox, count: review.length || undefined },
          { key: 'overdue', label: 'Overdue', icon: AlertTriangle, count: overdue.length || undefined },
          { key: 'all', label: 'All tasks', icon: List },
        ]}
      />
      {tab === 'board' && <TaskWorkspace tasks={tasks} assignees={members} onTransition={start} defaultView="board" title="Team board" />}
      {tab === 'all' && <TaskWorkspace tasks={tasks} assignees={members} onTransition={start} title="All team tasks" />}
      {tab === 'review' && (
        <Panel title="Submitted — awaiting your review" description="Check the evidence, then close the task or return it for rework with a comment.">
          <DataTable rows={review} columns={reviewCols} rowKey={(t) => t.id} onRowClick={(t) => openTask(t.id)} pageSize={10} initialSort={{ key: 'who', dir: 'asc' }} empty={<EmptyState compact icon={Inbox} title="Nothing to review" description="Submitted tasks from your team appear here." />} />
        </Panel>
      )}
      {tab === 'overdue' && (
        <Panel title={tr('p10.term.overdueTasks')} description={tr('p10.term.overdueTasksHint')}>
          <DataTable rows={overdue} columns={overdueCols} rowKey={(t) => t.id} onRowClick={(t) => openTask(t.id)} pageSize={10} initialSort={{ key: 'due', dir: 'asc' }} rowClassName={() => 'bg-red-50/30'} empty={<EmptyState compact icon={CheckCircle2} title="No overdue tasks" />} />
        </Panel>
      )}
      <TaskDetailDrawer visibleIds={team} />
      {creating && <TaskCreateDialog onClose={() => setCreating(false)} assignable={members} teams={teams} />}
      {dialog}
    </>
  );
}
