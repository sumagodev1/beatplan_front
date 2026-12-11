import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { ArrowRightLeft, Camera, CheckCircle2, CircleDot, Crosshair, Lock, MessageSquare, PenLine, Send, Undo2, UserRound, Users } from 'lucide-react';
import type { Task, TaskActivity } from '@/types';
import { isTaskOverdue } from '@/lib/kpi';
import { matchRule } from '@/lib/approvals';
import { fmtDate, fmtDateTime, relativeTime } from '@/lib/time';
import { useMe, usePerms, useScope, useWorkspace, useWriteBlock } from '@/hooks';
import { ApprovalRoute, empName } from '@/components/domain/Common';
import { PhotoTile } from '@/components/domain/DynamicForm';
import { Badge, Button, Callout, Drawer, KeyValue, Select, StatusBadge, Textarea, Timeline, type TimelineItem } from '@/components/ui';
import { ApprovalActions } from './ApprovalActions';
import { commentTask, reassignTask } from './actions';
import { closureApproval, requiredEvidence, taskTransitions, type TaskWithEvidence } from './helpers';
import { useTaskTransition } from './TaskTransition';
import { PriorityBadge } from './TaskBoard';

const ACT_ICON: Record<TaskActivity['type'], typeof CircleDot> = { CREATE: CircleDot, STATUS: ArrowRightLeft, COMMENT: MessageSquare, RETURN: Undo2, EVIDENCE: Camera };
const ACT_TONE: Record<TaskActivity['type'], 'blue' | 'neutral' | 'amber' | 'green'> = { CREATE: 'blue', STATUS: 'neutral', COMMENT: 'neutral', RETURN: 'amber', EVIDENCE: 'green' };

/** Link to the entity a task refers to, inside the current portal. */
export function useTaskLinkHref() {
  const { pathname } = useLocation();
  const base = pathname.split('/')[1];
  return (link: NonNullable<Task['link']>): string | null => {
    if (base === 'org') {
      if (link.type === 'CUSTOMER') return `/org/customers/${link.id}`;
      if (link.type === 'BEAT_PLAN') return `/org/beat-plans/${link.id}`;
      if (link.type === 'VISIT') return `/org/visits?id=${link.id}`;
    }
    if (base === 'mgr') {
      if (link.type === 'BEAT_PLAN') return `/mgr/beat-plans?id=${link.id}`;
      if (link.type === 'VISIT') return `/mgr/visits?id=${link.id}`;
    }
    if (base === 'me') {
      if (link.type === 'BEAT_PLAN') return '/me/beat-plan';
      if (link.type === 'VISIT') return `/me/visits?id=${link.id}`;
    }
    return null;
  };
}

/** Task detail drawer driven by ?id= — activity log, evidence, workflow actions, closure approval. */
export function TaskDetailDrawer({ visibleIds }: { visibleIds: Set<string> }) {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const { employeeIds } = useScope();
  const [params, setParams] = useSearchParams();
  const [comment, setComment] = useState('');
  const { start, dialog } = useTaskTransition();
  const hrefOf = useTaskLinkHref();
  const task = ws.tasks.find((t) => t.id === params.get('id') && visibleIds.has(t.assigneeId)) as TaskWithEvidence | undefined;

  const close = () => {
    const next = new URLSearchParams(params);
    next.delete('id');
    setParams(next, { replace: true });
    setComment('');
  };

  if (!task) return <>{dialog}</>;
  const cat = ws.taskCategories.find((c) => c.id === task.categoryId);
  const overdue = isTaskOverdue(task.status, task.dueDate);
  const checks = taskTransitions(ws, task, me.id, perms);
  const approval = closureApproval(ws, task.id);
  const submitEv = requiredEvidence(ws, task, ws.workflows.find((w) => w.key === 'task')?.transitions.find((t) => t.to === 'SUBMITTED'));
  const closureRule = matchRule(ws, 'TASK', { priority: task.priority });
  const lastReturn = [...task.activity].reverse().find((a) => a.type === 'RETURN');
  const groupSize = task.groupId ? ws.tasks.filter((t) => t.groupId === task.groupId).length : 0;
  const canManage = perms.has('task.record.create') && task.status !== 'CLOSED';
  const assignable = ws.employees.filter((e) => e.status === 'ACTIVE' && employeeIds.has(e.id) && e.workMode !== 'OFFICE');
  const href = task.link ? hrefOf(task.link) : null;

  const items: TimelineItem[] = [...task.activity].reverse().map((a) => ({
    id: a.id,
    icon: ACT_ICON[a.type],
    tone: ACT_TONE[a.type],
    title: a.text,
    meta: `${empName(ws, a.actorId)} · ${fmtDateTime(a.at)}`,
  }));

  const addComment = () => {
    if (!comment.trim()) return;
    if (commentTask(task.id, comment.trim())) setComment('');
  };

  return (
    <>
      <Drawer
        open
        onClose={close}
        width="lg"
        title={`${task.code} · ${task.title}`}
        description={`${cat?.name ?? 'Task'} · assigned to ${empName(ws, task.assigneeId)}`}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            {checks.length === 0 && <span className="mr-auto text-xs text-ink-3">No further transitions — final state.</span>}
            {checks.map((c) => (
              <Button
                key={c.transition.id}
                size="sm"
                variant={c.transition.to === 'RETURNED' ? 'danger' : c.transition.to === 'CLOSED' ? 'success' : c.transition.to === 'SUBMITTED' ? 'primary' : 'secondary'}
                icon={c.transition.to === 'RETURNED' ? Undo2 : c.transition.to === 'CLOSED' ? CheckCircle2 : c.transition.to === 'SUBMITTED' ? Send : c.allowed ? ArrowRightLeft : Lock}
                disabled={!c.allowed || Boolean(block) || (c.transition.to === 'CLOSED' && Boolean(approval))}
                title={!c.allowed ? c.reason : approval && c.transition.to === 'CLOSED' ? 'Closure approval already pending' : block ?? undefined}
                onClick={() => start(task, c.transition)}
              >
                {c.transition.label}
              </Button>
            ))}
          </div>
        }
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            {overdue && <Badge tone="red">Overdue</Badge>}
            {task.groupId && <Badge tone="sky" icon={<Users size={11} />}>Team task · {groupSize} assignees</Badge>}
          </div>
          {task.status === 'RETURNED' && lastReturn && (
            <Callout tone="warning" icon={Undo2} title="Returned for rework">
              “{lastReturn.text.replace(/^Returned:\s*/, '')}” — {empName(ws, lastReturn.actorId)}, {relativeTime(lastReturn.at)}
            </Callout>
          )}
          {approval && (
            <Callout tone="info" title={`Closure awaiting approval · ${approval.code}`} action={<ApprovalActions req={approval} size="xs" label={`Close ${task.code}`} />}>
              <div className="mt-2">
                <ApprovalRoute ws={ws} req={approval} compact />
              </div>
            </Callout>
          )}
          {task.description && <p className="text-[13px] leading-relaxed text-ink-2">{task.description}</p>}
          <KeyValue
            cols={2}
            items={[
              { label: 'Assignee', value: <span className="inline-flex items-center gap-1.5"><UserRound size={13} className="text-ink-3" />{empName(ws, task.assigneeId)}</span> },
              { label: 'Created by', value: empName(ws, task.createdBy) },
              { label: 'Due', value: <span className={overdue ? 'font-medium text-red-600' : ''}>{fmtDate(task.dueDate)}</span> },
              { label: 'Created', value: fmtDateTime(task.createdAt) },
              {
                label: 'Linked to',
                value: task.link ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Badge tone="neutral">{task.link.type.replace('_', ' ').toLowerCase()}</Badge>
                    {href ? <Link className="text-brand-700 hover:underline" to={href}>{task.link.label}</Link> : task.link.label}
                  </span>
                ) : (
                  '—'
                ),
              },
              { label: 'Category SLA', value: cat ? `${cat.slaHours} h` : '—' },
              {
                label: 'Evidence on submit',
                full: true,
                value: (
                  <span className="flex flex-wrap gap-1">
                    {submitEv.photo && <Badge tone="blue" icon={<Camera size={11} />}>Photo</Badge>}
                    {submitEv.gps && <Badge tone="blue" icon={<Crosshair size={11} />}>GPS</Badge>}
                    {submitEv.signature && <Badge tone="blue" icon={<PenLine size={11} />}>Signature</Badge>}
                    {submitEv.comment && <Badge tone="blue" icon={<MessageSquare size={11} />}>Comment</Badge>}
                    {!submitEv.photo && !submitEv.gps && !submitEv.signature && !submitEv.comment && <span className="text-ink-3">None</span>}
                    {task.requiredEvidence && <span className="text-[11px] text-ink-4">(set on this task)</span>}
                  </span>
                ),
              },
              ...(closureRule ? [{ label: 'Closure rule', full: true, value: `${closureRule.name} — closing needs approval` }] : []),
            ]}
          />
          {(task.evidence.photos > 0 || task.evidence.gps || task.evidence.signature || task.evidence.comment) && (
            <div>
              <div className="mb-2 text-[13px] font-semibold">Submitted evidence</div>
              <div className="space-y-2 rounded-lg border border-line p-3">
                {task.evidence.photos > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {Array.from({ length: task.evidence.photos }, (_, i) => (
                      <PhotoTile key={i} name={`${task.code}_${i + 1}`} size={64} />
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
                  {task.evidence.gps && <span><Crosshair size={12} className="mr-1 inline" />{task.evidence.gps.lat.toFixed(5)}, {task.evidence.gps.lng.toFixed(5)}</span>}
                  {task.evidence.signature && <span><PenLine size={12} className="mr-1 inline" />Signature captured</span>}
                </div>
                {task.evidence.comment && <p className="text-[13px] text-ink-2">“{task.evidence.comment}”</p>}
              </div>
            </div>
          )}
          {canManage && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1">
                <div className="mb-1 text-xs font-medium text-ink-2">Reassign</div>
                <Select selectSize="sm" value={task.assigneeId} options={assignable.map((e) => ({ value: e.id, label: e.fullName }))} disabled={Boolean(block)} onChange={(v) => v !== task.assigneeId && reassignTask(task.id, v)} />
              </div>
            </div>
          )}
          <div>
            <div className="mb-2 text-[13px] font-semibold">Activity</div>
            <div className="mb-3 flex gap-2">
              <Textarea rows={1} className="min-h-9 flex-1" value={comment} placeholder="Add a comment…" onChange={(e) => setComment(e.target.value)} />
              <Button size="sm" variant="secondary" icon={MessageSquare} disabled={!comment.trim() || Boolean(block)} onClick={addComment}>Post</Button>
            </div>
            <Timeline items={items} />
          </div>
        </div>
      </Drawer>
      {dialog}
    </>
  );
}
