import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, ArrowRight, CalendarClock, Camera, CheckCircle2, ClipboardList, Crosshair, Hourglass, Link2, MessageSquare, PenLine, Play, Send, Undo2 } from 'lucide-react';
import type { Task } from '@/types';
import { isTaskOverdue } from '@/lib/kpi';
import { fmtShortDate, relativeTime, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMe, usePerms, useTerm, useWorkspace, useWriteBlock } from '@/hooks';
import { empName } from '@/components/domain/Common';
import { Badge, Button, EmptyState, PageHeader, Segmented, StatusBadge } from '@/components/ui';
import { requiredEvidence, taskTransitions, type TaskWithEvidence } from '@/features/ops/helpers';
import { PriorityBadge } from '@/features/ops/TaskBoard';
import { TaskDetailDrawer } from '@/features/ops/TaskDetailDrawer';
import { useTaskTransition } from '@/features/ops/TaskTransition';

type Group = { key: string; title: string; hint: string; icon: typeof ClipboardList; tone: string; tasks: Task[] };

export default function TasksPage() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const [show, setShow] = useState<'active' | 'done'>('active');
  const { start, dialog } = useTaskTransition();
  const mine = useMemo(() => ws.tasks.filter((t) => t.assigneeId === me.id), [ws.tasks, me.id]);
  const self = useMemo(() => new Set([me.id]), [me.id]);
  const today = todayISO();
  const open = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('id', id);
    setParams(next, { replace: true });
  };

  const byDue = (a: Task, b: Task) => a.dueDate.localeCompare(b.dueDate);
  const returned = mine.filter((t) => t.status === 'RETURNED').sort(byDue);
  const overdue = mine.filter((t) => t.status !== 'RETURNED' && isTaskOverdue(t.status, t.dueDate)).sort(byDue);
  const todo = mine.filter((t) => ['OPEN', 'ACCEPTED', 'IN_PROGRESS'].includes(t.status) && !isTaskOverdue(t.status, t.dueDate)).sort(byDue);
  const submitted = mine.filter((t) => t.status === 'SUBMITTED').sort(byDue);
  const closed = mine.filter((t) => t.status === 'CLOSED').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const groups: Group[] =
    show === 'active'
      ? [
          { key: 'returned', title: 'Returned for rework', hint: 'Fix and resubmit — see the reviewer’s comment', icon: Undo2, tone: 'text-amber-600', tasks: returned },
          { key: 'overdue', title: 'Overdue', hint: 'Past the due date', icon: AlertTriangle, tone: 'text-red-600', tasks: overdue },
          { key: 'todo', title: 'To do', hint: 'Accept, start and submit with the required evidence', icon: ClipboardList, tone: 'text-brand-600', tasks: todo },
          { key: 'submitted', title: 'Submitted', hint: 'Waiting for your manager’s review', icon: Hourglass, tone: 'text-violet-600', tasks: submitted },
        ]
      : [{ key: 'closed', title: 'Closed', hint: 'Completed and accepted', icon: CheckCircle2, tone: 'text-emerald-600', tasks: closed }];

  const dueToday = mine.filter((t) => t.dueDate === today && t.status !== 'CLOSED' && t.status !== 'SUBMITTED').length;

  return (
    <>
      <PageHeader
        icon={ClipboardList}
        title={`My ${term.tasks.toLowerCase()}`}
        description={`${returned.length + overdue.length + todo.length} to work on · ${dueToday} due today · ${submitted.length} awaiting review`}
        actions={<Segmented ariaLabel="Show" size="sm" value={show} onChange={setShow} options={[{ key: 'active', label: 'Active' }, { key: 'done', label: `Closed (${closed.length})` }]} />}
      />
      <div className="space-y-6">
        {groups.map((g) =>
          g.tasks.length || g.key === 'todo' || g.key === 'closed' ? (
            <section key={g.key}>
              <div className="mb-2 flex items-baseline gap-2">
                <g.icon size={15} className={cn('self-center', g.tone)} />
                <h2 className="text-sm font-semibold">{g.title}</h2>
                <span className="tabular text-xs text-ink-3">{g.tasks.length}</span>
                <span className="hidden text-xs text-ink-4 sm:inline">· {g.hint}</span>
              </div>
              {g.tasks.length ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {g.tasks.map((t) => (
                    <MyTaskCard key={t.id} task={t} onOpen={() => open(t.id)} onAction={start} />
                  ))}
                </div>
              ) : (
                <EmptyState compact icon={g.icon} title={g.key === 'todo' ? 'Nothing pending' : 'No closed tasks yet'} />
              )}
            </section>
          ) : null,
        )}
      </div>
      <TaskDetailDrawer visibleIds={self} />
      {dialog}
    </>
  );
}

function MyTaskCard({ task, onOpen, onAction }: { task: Task; onOpen: () => void; onAction: ReturnType<typeof useTaskTransition>['start'] }) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const cat = ws.taskCategories.find((c) => c.id === task.categoryId);
  const overdue = isTaskOverdue(task.status, task.dueDate);
  const actions = taskTransitions(ws, task, me.id, perms).filter((c) => c.allowed);
  const ev = requiredEvidence(ws, task as TaskWithEvidence, ws.workflows.find((w) => w.key === 'task')?.transitions.find((t) => t.to === 'SUBMITTED'));
  const lastReturn = task.status === 'RETURNED' ? [...task.activity].reverse().find((a) => a.type === 'RETURN') : undefined;
  return (
    <div className={cn('flex flex-col rounded-xl border bg-surface p-3.5 shadow-card', task.status === 'RETURNED' ? 'border-amber-200' : overdue ? 'border-red-200' : 'border-line')}>
      <button type="button" onClick={onOpen} className="text-left">
        <div className="flex items-center justify-between gap-2">
          <span className="tabular text-[11px] font-medium text-ink-3">{task.code} · {cat?.name}</span>
          <PriorityBadge priority={task.priority} />
        </div>
        <div className="mt-1 text-[14px] leading-snug font-semibold hover:text-brand-700">{task.title}</div>
        {task.description && <p className="mt-1 line-clamp-2 text-xs text-ink-3">{task.description}</p>}
      </button>
      {lastReturn && (
        <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          <span className="font-medium">{empName(ws, lastReturn.actorId)}:</span> {lastReturn.text.replace(/^Returned:\s*/, '')}
          <span className="block text-[11px] text-amber-700">{relativeTime(lastReturn.at)}</span>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
        <span className={cn('inline-flex items-center gap-1', overdue && 'font-medium text-red-600')}>
          {overdue ? <AlertTriangle size={12} /> : <CalendarClock size={12} />} Due {fmtShortDate(task.dueDate)}
        </span>
        {task.link && (
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            <Link2 size={12} /> {task.link.label}
          </span>
        )}
        <StatusBadge status={task.status} />
      </div>
      {(ev.photo || ev.gps || ev.signature || ev.comment) && task.status !== 'CLOSED' && task.status !== 'SUBMITTED' && (
        <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-ink-3">
          Needs:
          {ev.photo && <Badge tone="neutral" icon={<Camera size={10} />}>photo</Badge>}
          {ev.gps && <Badge tone="neutral" icon={<Crosshair size={10} />}>GPS</Badge>}
          {ev.signature && <Badge tone="neutral" icon={<PenLine size={10} />}>signature</Badge>}
          {ev.comment && <Badge tone="neutral" icon={<MessageSquare size={10} />}>comment</Badge>}
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
        {actions.map((c) => (
          <Button
            key={c.transition.id}
            size="sm"
            variant={c.transition.to === 'SUBMITTED' ? 'primary' : 'secondary'}
            icon={c.transition.to === 'SUBMITTED' ? Send : c.transition.to === 'IN_PROGRESS' ? Play : ArrowRight}
            disabled={Boolean(block)}
            title={block ?? undefined}
            onClick={() => onAction(task, c.transition)}
          >
            {c.transition.to === 'SUBMITTED' && task.activity.some((a) => a.type === 'RETURN') ? 'Resubmit' : c.transition.label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onOpen}>Details</Button>
      </div>
    </div>
  );
}
