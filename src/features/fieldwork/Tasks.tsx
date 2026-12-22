/**
 * Phase 9 tasks on the web (PHASE9_CONTRACT §7, A2.7 OA-20 / MG-07 / EW): the task list (status, category, overdue,
 * mine / created by me), assignment to people or a whole team (one task per person, one batch), and the task detail
 * — the workflow actions the server offers this caller (states and moves are the tenant's published `task`
 * workflow), comments, reassignment with a reason and the full history. The assignee works the task on the phone;
 * closing / returning is for the assigner (no self-approval).
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ClipboardList, ListTodo, MessageSquare, Plus, UserRoundCog } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { addDays, orgDateTimeLocalToInstant, orgDayOf } from '@/lib/time';
import {
  Badge,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FilterBar,
  Input,
  KeyValue,
  PageHeader,
  SearchInput,
  Select,
  Tabs,
  Textarea,
  Timeline,
  type Column,
} from '@/components/ui';
import { ActionError, LoadingState, Pager, useAttemptKey, useDebounced, usePaged } from '@/features/platform/ui';
import { useMaster, PersonSelect } from '@/features/orgcore/ui';
import { teamsApi } from '@/features/orgcore/api';
import { labelOf } from '@/features/studio/hooks';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { toast } from '@/store/toast';
import { tasksApi, type TaskCreate } from './api';
import type { TaskAction, TaskDetail, TaskHistory, TaskRow } from './schemas';
import { StateLabel, useWorkflowStateOptions, useData, useFieldFormat, useP9, historyTitle, useStateLabel, useMyUserId, usePolicyValue } from './ui';

type Scope = 'all' | 'mine' | 'created';
export function TasksPage({ mine = false }: { mine?: boolean }) {
  const p = useP9();
  const term = useTerm();
  const fmt = useFieldFormat();
  const [params, setParams] = useSearchParams();
  const categories = useMaster('task_category');
  const priorities = useMaster('priority');
  const [scope, setScope] = useState<Scope>(mine ? 'mine' : 'all');
  const [category, setCategory] = useState('');
  const [statusCat, setStatusCat] = useState('');
  const [overdue, setOverdue] = useState(false);
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const [creating, setCreating] = useState(false);
  const open = params.get('task');
  const setOpen = (id: string | null) => setParams(id ? { task: id } : {}, { replace: true });
  const list = usePaged(
    p.taskView
      ? (pg) =>
          tasksApi.list({
            mine: scope === 'mine' || undefined,
            createdByMe: scope === 'created' || undefined,
            category: category || undefined,
            status: statusCat || undefined,
            overdue: overdue || undefined,
            q: dq || undefined,
            page: pg,
            pageSize: 25,
          })
      : null,
    [scope, category, statusCat, overdue, dq, p.taskView],
  );
  // §11.7: the task workflow's states are tenant data (GET /admin/tasks/states).
  const stateOptions = useWorkflowStateOptions(tasksApi.states);
  const cols: Column<TaskRow>[] = [
    {
      key: 'title',
      header: t('p9.task.task'),
      cell: (r) => (
        <button type="button" className="text-left font-medium text-brand-700 hover:underline" onClick={() => setOpen(r.id)} data-testid="p9-task-open">
          {r.title}
          {r.customer && <span className="block text-xs font-normal text-ink-3">{r.customer.name}</span>}
        </button>
      ),
    },
    { key: 'cat', header: t('p9.task.category'), cell: (r) => categories.label(r.categoryCode), hideBelow: 'md' },
    { key: 'assignee', header: t('p9.task.assignee'), cell: (r) => r.assignee?.name ?? '—', hideBelow: 'sm' },
    {
      key: 'due',
      header: t('p9.task.due'),
      cell: (r) => (
        <span className={r.overdue ? 'font-semibold text-red-700' : ''}>
          {fmt.dateTime(r.dueAt)}
          {r.overdue && (
            <Badge tone="red" className="ml-1">
              {t('p9.task.overdue')}
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: 'prio',
      header: t('p9.task.priority'),
      // Review L2: priority is a master — its colour comes from the master value, never from the code.
      cell: (r) =>
        r.priorityCode ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-slate-300" style={priorities.colors.get(r.priorityCode) ? { background: priorities.colors.get(r.priorityCode)! } : undefined} />
            {priorities.label(r.priorityCode)}
          </span>
        ) : (
          '—'
        ),
      hideBelow: 'lg',
    },
    { key: 'status', header: t('p9.status'), cell: (r) => <StateLabel code={r.status} labels={r.statusLabels} category={r.statusCategory} /> },
  ];
  return (
    <>
      <PageHeader
        icon={ListTodo}
        title={mine ? t('p9.task.myTitle') : t('p9.task.title')}
        description={t('p9.task.subtitle', { employees: term.employees.toLowerCase() })}
        actions={
          p.taskCreate && !mine ? (
            <Button icon={Plus} onClick={() => setCreating(true)} data-testid="p9-task-new">
              {t('p9.task.new')}
            </Button>
          ) : undefined
        }
      />
      {!p.taskView ? (
        <DeniedState />
      ) : (
        <div data-testid="p9-tasks">
          {!mine && (
            <Tabs
              className="mb-3"
              size="sm"
              value={scope}
              onChange={setScope}
              items={[
                { key: 'all', label: t('p9.task.all') },
                { key: 'mine', label: t('p9.task.assignedToMe') },
                { key: 'created', label: t('p9.task.createdByMe') },
              ]}
            />
          )}
          <FilterBar>
            <SearchInput value={q} onChange={setQ} placeholder={t('p9.task.search')} className="w-56" />
            <Select value={category} onChange={setCategory} options={[{ value: '', label: t('p9.task.allCategories') }, ...categories.options]} aria-label={t('p9.task.category')} />
            <Select value={statusCat} onChange={setStatusCat} options={[{ value: '', label: t('p9.allStatuses') }, ...stateOptions]} aria-label={t('p9.status')} />
            <Checkbox checked={overdue} onChange={setOverdue} label={t('p9.task.onlyOverdue')} />
          </FilterBar>
          {list.error && !list.data ? (
            <ErrorState error={list.error} onRetry={list.reload} />
          ) : !list.data ? (
            <LoadingState />
          ) : list.data.rows.length === 0 ? (
            <EmptyState icon={ClipboardList} title={t('p9.task.empty')} description={t('p9.task.emptyHint')} />
          ) : (
            <>
              <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" />
              <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
            </>
          )}
        </div>
      )}
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            list.reload();
          }}
        />
      )}
      {open && <TaskDrawer id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </>
  );
}

/**
 * §11.13: an escalation history row names the level it reached — `data.level` / `data.escalatedToName` when the server
 * sends them (TaskHistoryEntry has no `data` today — GAPS), else the row's place among the task's escalations (the
 * server counts levels the same way: one per escalate row).
 */
export function escalationText(h: TaskHistory, all: TaskHistory[]): string | null {
  if (h.kind !== 'TRANSITION' || h.action !== 'escalate') return null;
  const data = (h as { data?: { escalatedToName?: unknown; level?: unknown } }).data;
  const level = typeof data?.level === 'number' ? data.level : all.filter((x) => x.kind === 'TRANSITION' && x.action === 'escalate').findIndex((x) => x.id === h.id) + 1;
  return typeof data?.escalatedToName === 'string' ? t('p9.task.escalatedToName', { name: data.escalatedToName, level }) : t('p9.task.escalatedLevel', { level });
}

function CreateDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const categories = useMaster('task_category');
  const priorities = useMaster('priority');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryCode, setCategory] = useState('');
  const [priorityCode, setPriority] = useState('');
  // §11.12: tomorrow at the organization's policy task.defaultDueTime (seed default until the policy loads).
  const dueTime = usePolicyValue<string>('task.defaultDueTime');
  const defaultDue = dueTime ? `${addDays(orgDayOf(), 1)}T${dueTime.slice(0, 5)}` : '';
  const [dueEdited, setDueEdited] = useState<string | null>(null);
  const due = dueEdited ?? defaultDue;
  const setDue = (v: string) => setDueEdited(v);
  const [mode, setMode] = useState<'people' | 'team'>('people');
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [teamId, setTeamId] = useState('');
  const teams = useData(mode === 'team' ? () => teamsApi.list({ active: 'true' }) : null, [mode]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useAttemptKey();
  const ready = title.trim() && categoryCode && due && (mode === 'people' ? people.length > 0 : Boolean(teamId));
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: TaskCreate = {
        title: title.trim(),
        categoryCode,
        dueAt: orgDateTimeLocalToInstant(due),
        assignees: mode === 'people' ? { userIds: people.map((x) => x.id) } : { teamId },
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(priorityCode ? { priorityCode } : {}),
      };
      const res = await tasksApi.create(body, key(body));
      toast.success(tn('p9.task.created', res.tasks.length));
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.task.new')}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!ready} onClick={() => void go()} data-testid="p9-task-create">
            {t('p9.task.assign')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('p9.task.titleLabel')} required htmlFor="p9-task-title" className="sm:col-span-2">
          <Input id="p9-task-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-testid="p9-task-title" />
        </Field>
        <Field label={t('p9.task.category')} required>
          <Select value={categoryCode} onChange={setCategory} options={categories.options} placeholder={t('p7.choose')} aria-label={t('p9.task.category')} data-testid="p9-task-category" />
        </Field>
        <Field label={t('p9.task.priority')}>
          <Select value={priorityCode} onChange={setPriority} options={priorities.options} placeholder={t('p7.none')} aria-label={t('p9.task.priority')} />
        </Field>
        <Field label={t('p9.task.due')} required htmlFor="p9-task-due">
          <Input id="p9-task-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label={t('p9.task.assignTo')}>
          <Select
            value={mode}
            onChange={(v) => setMode(v as 'people' | 'team')}
            options={[
              { value: 'people', label: t('p9.task.toPeople', { employees: term.employees.toLowerCase() }) },
              { value: 'team', label: t('p9.task.toTeam') },
            ]}
            aria-label={t('p9.task.assignTo')}
          />
        </Field>
        {mode === 'people' ? (
          <div className="sm:col-span-2">
            <PersonSelect
              label={t('p9.task.addPerson')}
              value={null}
              exclude={people.map((x) => x.id)}
              onChange={(id, name) => id && setPeople((xs) => [...xs, { id, name: name ?? id }])}
              testId="p9-task-person"
            />
            {people.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t('p9.task.assignees')}>
                {people.map((x) => (
                  <li key={x.id}>
                    <Button size="xs" variant="secondary" onClick={() => setPeople((xs) => xs.filter((y) => y.id !== x.id))} aria-label={t('p9.task.removePerson', { name: x.name })}>
                      {x.name} ×
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <Field label={t('p9.task.team')} required className="sm:col-span-2">
            <Select
              value={teamId}
              onChange={setTeamId}
              options={(teams.data ?? []).map((x) => ({ value: x.id, label: tn('p9.task.teamOption', x.memberCount, { name: x.name }) }))}
              placeholder={teams.loading ? t('common.loading') : t('p7.choose')}
              aria-label={t('p9.task.team')}
            />
          </Field>
        )}
      </div>
      <Field label={t('p9.task.description')} htmlFor="p9-task-desc" className="mt-3">
        <Textarea id="p9-task-desc" rows={3} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <ActionError error={error} />
    </Dialog>
  );
}

export function TaskDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const stateLabel = useStateLabel(tasksApi.states);
  const p = useP9();
  const me = useMyUserId();
  const taskStates = useData(() => tasksApi.states(), []);
  const stateCats = useMemo(() => new Map((taskStates.data ?? []).map((x) => [x.code, x.category])), [taskStates.data]);
  const fmt = useFieldFormat();
  const categories = useMaster('task_category');
  const priorities = useMaster('priority');
  const res = useData(() => tasksApi.get(id), [id]);
  const [acting, setActing] = useState<TaskAction | null>(null);
  const [reassigning, setReassigning] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const d = res.data;
  const apply = (next: TaskDetail) => {
    res.setData(next);
    onChanged();
  };
  const sendComment = async () => {
    if (!d) return;
    setBusy(true);
    setError(null);
    try {
      apply(await tasksApi.comment(d.id, { body: comment.trim() }));
      setComment('');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={d?.title ?? t('common.loading')}
      width="lg"
      description={d ? <StateLabel code={d.status} labels={d.statusLabels} category={d.statusCategory} testId="p9-task-state" /> : undefined}
    >
      {res.error && !d ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !d ? (
        <LoadingState />
      ) : (
        <div className="space-y-4" data-testid="p9-task-detail">
          {d.description && <p className="text-sm whitespace-pre-wrap text-ink-2">{d.description}</p>}
          <KeyValue
            items={[
              { label: t('p9.task.category'), value: categories.label(d.categoryCode) },
              { label: t('p9.task.priority'), value: priorities.label(d.priorityCode) },
              { label: t('p9.task.due'), value: fmt.dateTime(d.dueAt) + (d.overdue ? ` · ${t('p9.task.overdue')}` : '') },
              { label: t('p9.task.assignee'), value: d.assignee?.name ?? '—' },
              { label: t('p9.task.assignedBy'), value: d.assignedBy?.name ?? '—' },
              ...(d.customer ? [{ label: t('p9.task.customer'), value: d.customer.name }] : []),
              ...(d.evidenceRule
                ? [
                    {
                      label: t('p9.task.evidence'),
                      value:
                        [
                          d.evidenceRule.photo ? t('p9.task.evPhoto', { n: d.evidenceRule.minPhotos ?? 1 }) : null,
                          d.evidenceRule.gps ? t('p9.task.evGps') : null,
                          d.evidenceRule.comment ? t('p9.task.evComment') : null,
                        ]
                          .filter(Boolean)
                          .join(', ') || '—',
                    },
                  ]
                : []),
            ]}
          />
          {(d.actions.length > 0 || d.statusCategory === 'OPEN' || d.statusCategory === 'IN_PROGRESS') && (
            <div className="flex flex-wrap gap-2">
              {d.actions.map((a) => (
                <Button
                  key={a.action}
                  size="sm"
                  variant={['CANCELLED', 'OPEN'].includes(stateCats.get(a.to) ?? '') ? 'secondary' : 'primary'}
                  onClick={() => setActing(a)}
                  data-testid={`p9-task-act-${a.action}`}
                >
                  {labelOf(a.labels, a.action)}
                </Button>
              ))}
              {/* Review UI M7: reassigning needs the create permission (the server's rule) and is never offered to the assignee. */}
              {p.taskCreate && d.assignee?.id !== me && d.statusCategory !== 'DONE' && d.statusCategory !== 'CANCELLED' && (
                <Button size="sm" variant="ghost" icon={UserRoundCog} onClick={() => setReassigning(true)} data-testid="p9-task-reassign">
                  {t('p9.task.reassign')}
                </Button>
              )}
            </div>
          )}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
              <MessageSquare size={15} aria-hidden /> {t('p9.task.history')}
            </h3>
            <Timeline
              items={[...d.history].reverse().map((h) => ({
                id: h.id,
                title:
                  h.kind === 'COMMENT'
                    ? `${h.actorName ?? t('p9.system')} · ${t('p9.task.commented')}`
                    : historyTitle(h, 'taskHistory', stateLabel, (a) => {
                        const x = d.actions.find((y) => y.action === a);
                        return x ? labelOf(x.labels, a) : null;
                      }),
                meta: [fmt.dateTime(h.at), escalationText(h, d.history)].filter(Boolean).join(' · '),
                body: h.comment ?? undefined,
              }))}
            />
            <Field label={t('p9.task.addComment')} htmlFor="p9-task-comment" className="mt-3">
              <Textarea id="p9-task-comment" rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            <Button size="sm" className="mt-2" disabled={!comment.trim()} loading={busy} onClick={() => void sendComment()}>
              {t('p9.task.comment')}
            </Button>
            <ActionError error={error} />
          </section>
        </div>
      )}
      {d && acting && (
        <TransitionDialog
          task={d}
          action={acting}
          onClose={() => setActing(null)}
          onDone={(next) => {
            setActing(null);
            apply(next);
            toast.success(t('p9.task.updated'));
          }}
        />
      )}
      {d && reassigning && (
        <ReassignTaskDialog
          task={d}
          onClose={() => setReassigning(false)}
          onDone={(next) => {
            setReassigning(false);
            apply(next);
            toast.success(t('p9.task.reassigned', { name: next.assignee?.name ?? '—' }));
          }}
        />
      )}
    </Drawer>
  );
}

function TransitionDialog({ task, action, onClose, onDone }: { task: TaskDetail; action: TaskAction; onClose: () => void; onDone: (t: TaskDetail) => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await tasksApi.transition(task.id, { action: action.action, version: task.version, ...(comment.trim() ? { comment: comment.trim() } : {}) }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.task.confirmAction', { action: labelOf(action.labels, action.action), title: task.title })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={action.reasonRequired && !comment.trim()} onClick={() => void go()} data-testid="p9-task-act-confirm">
            {labelOf(action.labels, action.action)}
          </Button>
        </>
      }
    >
      <Field label={action.reasonRequired ? t('p9.commentRequired') : t('p9.commentOptional')} required={action.reasonRequired} htmlFor="p9-task-act-comment">
        <Textarea id="p9-task-act-comment" rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
      <ActionError error={error} />
    </Dialog>
  );
}

function ReassignTaskDialog({ task, onClose, onDone }: { task: TaskDetail; onClose: () => void; onDone: (t: TaskDetail) => void }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    if (!userId) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await tasksApi.reassign(task.id, { userId, reason: reason.trim(), version: task.version }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.task.reassignTitle', { title: task.title })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!userId || !reason.trim()} onClick={() => void go()} data-testid="p9-task-reassign-save">
            {t('p9.task.reassign')}
          </Button>
        </>
      }
    >
      <PersonSelect
        label={t('p9.task.newAssignee')}
        value={userId}
        name={name}
        allowNone={false}
        exclude={task.assignee ? [task.assignee.id] : []}
        onChange={(id, n) => {
          setUserId(id);
          setName(n);
        }}
      />
      <Field label={t('p9.reason')} required htmlFor="p9-task-reason" className="mt-3">
        <Textarea id="p9-task-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ActionError error={error} />
    </Dialog>
  );
}
