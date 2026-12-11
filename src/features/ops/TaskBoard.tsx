import { useState } from 'react';
import { AlertTriangle, CalendarClock, Camera, Crosshair, Link2, MessageSquare, PenLine, Users } from 'lucide-react';
import type { Task, WorkflowTransition } from '@/types';
import { isTaskOverdue } from '@/lib/kpi';
import { fmtShortDate } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMe, usePerms, useWorkspace, useWriteBlock } from '@/hooks';
import { empName } from '@/components/domain/Common';
import { Avatar, Badge } from '@/components/ui';
import { requiredEvidence, taskStates, taskTransitions, type TaskWithEvidence } from './helpers';

const PRIORITY_TONE = { URGENT: 'red', HIGH: 'amber', MEDIUM: 'blue', LOW: 'neutral' } as const;

export function PriorityBadge({ priority }: { priority: Task['priority'] }) {
  return <Badge tone={PRIORITY_TONE[priority]} dot={priority === 'URGENT'}>{priority.charAt(0) + priority.slice(1).toLowerCase()}</Badge>;
}

const COLUMN_ACCENT: Record<string, string> = {
  OPEN: '#64748b',
  ACCEPTED: '#0284c7',
  IN_PROGRESS: '#2563eb',
  SUBMITTED: '#7c3aed',
  RETURNED: '#d97706',
  CLOSED: '#059669',
};

export function TaskCard({ task, onOpen, draggable, onDragStart, onDragEnd, compact }: { task: Task; onOpen: () => void; draggable?: boolean; onDragStart?: (e: React.DragEvent) => void; onDragEnd?: () => void; compact?: boolean }) {
  const ws = useWorkspace();
  const cat = ws.taskCategories.find((c) => c.id === task.categoryId);
  const overdue = isTaskOverdue(task.status, task.dueDate);
  const ev = requiredEvidence(ws, task as TaskWithEvidence, ws.workflows.find((w) => w.key === 'task')?.transitions.find((t) => t.to === 'SUBMITTED'));
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={cn(
        'block w-full rounded-lg border bg-surface p-2.5 text-left shadow-card transition hover:border-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500',
        overdue ? 'border-red-200' : 'border-line',
        draggable && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="tabular text-[11px] font-medium text-ink-3">{task.code}</span>
        <PriorityBadge priority={task.priority} />
      </div>
      <div className="mt-1 line-clamp-2 text-[13px] leading-snug font-medium">{task.title}</div>
      {!compact && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-ink-3">
          {cat && <span className="truncate">{cat.name}</span>}
          {task.link && (
            <span className="inline-flex max-w-full items-center gap-0.5 truncate">
              <Link2 size={11} /> {task.link.label}
            </span>
          )}
        </div>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-ink-2">
          <Avatar name={empName(ws, task.assigneeId)} size="xs" />
          <span className="truncate">{empName(ws, task.assigneeId)}</span>
          {task.groupId && <Users size={11} className="shrink-0 text-ink-4" aria-label="Team task" />}
        </span>
        <span className={cn('inline-flex shrink-0 items-center gap-1 text-[11px]', overdue ? 'font-medium text-red-600' : 'text-ink-3')}>
          {overdue ? <AlertTriangle size={11} /> : <CalendarClock size={11} />}
          {fmtShortDate(task.dueDate)}
        </span>
      </div>
      {!compact && (ev.photo || ev.gps || ev.signature || ev.comment) && (
        <div className="mt-1.5 flex gap-1.5 text-ink-4" title="Evidence required on submission">
          {ev.photo && <Camera size={12} />}
          {ev.gps && <Crosshair size={12} />}
          {ev.signature && <PenLine size={12} />}
          {ev.comment && <MessageSquare size={12} />}
        </div>
      )}
    </button>
  );
}

/**
 * Kanban board with one column per state of the Task lifecycle workflow. Cards can be dragged to a
 * column only when the workflow defines a transition the current user may perform.
 */
export function TaskBoard({ tasks, onOpen, onTransition }: { tasks: Task[]; onOpen: (id: string) => void; onTransition: (task: Task, tr: WorkflowTransition) => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const states = taskStates(ws);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragTask = tasks.find((t) => t.id === dragId);
  const target = (col: string) => {
    if (!dragTask || dragTask.status === col) return null;
    return taskTransitions(ws, dragTask, me.id, perms).find((c) => c.transition.to === col) ?? null;
  };

  return (
    <div className="-mx-1 overflow-x-auto pb-2">
      <div className="flex min-w-max gap-3 px-1">
        {states.map((s) => {
          const items = tasks.filter((t) => t.status === s.key).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
          const check = target(s.key);
          const droppable = Boolean(check?.allowed) && !block;
          return (
            <div
              key={s.key}
              className={cn('flex w-[260px] shrink-0 flex-col rounded-xl border bg-canvas transition', dragTask && droppable ? 'border-brand-300 bg-brand-50/40' : 'border-line', over === s.key && droppable && 'ring-2 ring-brand-400')}
              onDragOver={(e) => {
                if (droppable) {
                  e.preventDefault();
                  setOver(s.key);
                }
              }}
              onDragLeave={() => setOver((o) => (o === s.key ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                if (dragTask && check?.allowed) onTransition(dragTask, check.transition);
                setDragId(null);
              }}
            >
              <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
                <span className="flex items-center gap-2 text-[13px] font-semibold">
                  <span className="size-2 rounded-full" style={{ background: COLUMN_ACCENT[s.key] ?? '#94a3b8' }} />
                  {s.label}
                </span>
                <span className="tabular text-xs text-ink-3">{items.length}</span>
              </div>
              {dragTask && dragTask.status !== s.key && (
                <div className={cn('px-3 pt-2 text-[11px]', droppable ? 'text-brand-700' : 'text-ink-4')}>
                  {check ? (check.allowed ? `Drop to “${check.transition.label}”` : check.reason) : 'No workflow transition'}
                </div>
              )}
              <div className="flex max-h-[560px] min-h-[120px] flex-col gap-2 overflow-y-auto p-2">
                {items.map((t) => {
                  const movable = !block && taskTransitions(ws, t, me.id, perms).some((c) => c.allowed);
                  return (
                    <TaskCard
                      key={t.id}
                      task={t}
                      onOpen={() => onOpen(t.id)}
                      draggable={movable}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', t.id);
                        setDragId(t.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOver(null);
                      }}
                    />
                  );
                })}
                {items.length === 0 && <div className="py-6 text-center text-xs text-ink-4">No tasks</div>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 px-1 text-[11px] text-ink-4">
        Drag a card to another column to run the matching transition of the <b>Task lifecycle</b> workflow. Columns you cannot move to are greyed out.
      </p>
    </div>
  );
}

