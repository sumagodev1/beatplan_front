import { useMemo, useState } from 'react';
import { ClipboardList, Plus } from 'lucide-react';
import { usePerms, useScope, useTerm, useWorkspace, useWriteBlock } from '@/hooks';
import { Button, PageHeader } from '@/components/ui';
import { TaskCreateDialog, useTaskTeams } from '@/features/ops/TaskCreateDialog';
import { TaskDetailDrawer } from '@/features/ops/TaskDetailDrawer';
import { useTaskTransition } from '@/features/ops/TaskTransition';
import { OverdueCallout, TaskStats, TaskWorkspace, type TaskFilters } from '@/features/ops/TaskWorkspace';

export default function TasksPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const block = useWriteBlock();
  const { employeeIds } = useScope();
  const [creating, setCreating] = useState(false);
  const [preset, setPreset] = useState<{ n: number; f: Partial<TaskFilters> }>({ n: 0, f: {} });
  const { start, dialog } = useTaskTransition();
  const tasks = useMemo(() => ws.tasks.filter((t) => employeeIds.has(t.assigneeId)), [ws.tasks, employeeIds]);
  const assignable = useMemo(() => ws.employees.filter((e) => e.status === 'ACTIVE' && employeeIds.has(e.id) && e.workMode !== 'OFFICE'), [ws.employees, employeeIds]);
  const assignees = useMemo(() => ws.employees.filter((e) => tasks.some((t) => t.assigneeId === e.id)), [ws.employees, tasks]);
  const teams = useTaskTeams(assignable);
  const showOverdue = () => setPreset((p) => ({ n: p.n + 1, f: { overdue: true } }));

  return (
    <>
      <PageHeader
        icon={ClipboardList}
        title={term.tasks}
        description="Assign field tasks with priorities, due dates and evidence rules. Status changes follow the Task lifecycle workflow; URGENT closures can require approval."
        actions={
          perms.has('task.record.create') ? (
            <Button icon={Plus} disabled={Boolean(block)} title={block ?? undefined} onClick={() => setCreating(true)}>
              New task
            </Button>
          ) : undefined
        }
      />
      <TaskStats tasks={tasks} onOverdue={showOverdue} />
      <OverdueCallout tasks={tasks} onShow={showOverdue} />
      <TaskWorkspace key={preset.n} tasks={tasks} assignees={assignees} onTransition={start} initial={preset.f} title={`All ${term.tasks.toLowerCase()}`} />
      <TaskDetailDrawer visibleIds={employeeIds} />
      {creating && <TaskCreateDialog onClose={() => setCreating(false)} assignable={assignable} teams={teams} />}
      {dialog}
    </>
  );
}
