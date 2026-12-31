import { useMemo, useState } from 'react';
import { Camera, ClipboardPlus, Crosshair, MessageSquare, PenLine, ShieldCheck, UserRound, Users } from 'lucide-react';
import type { Employee, EvidenceRules, Task } from '@/types';
import { matchRule } from '@/lib/approvals';
import { subordinateIds } from '@/lib/hierarchy';
import { addDays, fmtShortDate, todayISO } from '@/lib/time';
import { useScope, useTerm, useWorkspace } from '@/hooks';
import { t as text } from '@/i18n';
import { Button, Callout, Checkbox, Dialog, Field, Input, MultiSelect, Segmented, Select, Textarea } from '@/components/ui';
import { createTasks } from './actions';
import { TASK_PRIORITIES } from './helpers';

type LinkType = 'NONE' | NonNullable<Task['link']>['type'];

export interface TaskTeam {
  id: string;
  label: string;
  memberIds: string[];
}

/** Teams available for fan-out assignment: each manager in scope with the field people beneath them. */
export function useTaskTeams(assignable: Employee[]): TaskTeam[] {
  const ws = useWorkspace();
  const { employeeIds } = useScope();
  return useMemo(() => {
    const field = new Set(assignable.map((e) => e.id));
    const teams: TaskTeam[] = [];
    for (const e of ws.employees) {
      if (e.status !== 'ACTIVE' || !employeeIds.has(e.id)) continue;
      const subs = [...subordinateIds(ws, e.id)].filter((id) => field.has(id));
      if (subs.length >= 2) teams.push({ id: e.id, label: `${e.fullName}'s team (${subs.length})`, memberIds: subs });
    }
    return teams.sort((a, b) => b.memberIds.length - a.memberIds.length);
  }, [ws, employeeIds, assignable]);
}

export function TaskCreateDialog({ onClose, assignable, teams, defaultAssigneeId }: { onClose: () => void; assignable: Employee[]; teams: TaskTeam[]; defaultAssigneeId?: string }) {
  const ws = useWorkspace();
  const term = useTerm();
  const { customerIds } = useScope();
  const cats = ws.taskCategories;
  const firstCat = cats[0];
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState(firstCat?.id ?? '');
  const [priority, setPriority] = useState<Task['priority']>('MEDIUM');
  const [dueDate, setDueDate] = useState(addDays(todayISO(), Math.max(1, Math.ceil((firstCat?.slaHours ?? 48) / 24))));
  const [mode, setMode] = useState<'single' | 'team'>('single');
  const [assigneeId, setAssigneeId] = useState(defaultAssigneeId ?? '');
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [linkType, setLinkType] = useState<LinkType>('NONE');
  const [linkId, setLinkId] = useState('');
  const [evidence, setEvidence] = useState<EvidenceRules>(() => ({ ...(firstCat?.evidence ?? { photo: false, gps: false, signature: false, comment: false }) }));
  const [error, setError] = useState<string | null>(null);
  const cat = cats.find((c) => c.id === categoryId);
  const assignees = mode === 'single' ? (assigneeId ? [assigneeId] : []) : teamIds;
  const closureRule = matchRule(ws, 'TASK', { priority });

  const linkOptions = useMemo(() => {
    const who = new Set(assignees.length ? assignees : assignable.map((e) => e.id));
    if (linkType === 'CUSTOMER') return ws.customers.filter((c) => customerIds.has(c.id) && c.status !== 'INACTIVE').slice(0, 300).map((c) => ({ value: c.id, label: `${c.name} · ${c.code}` }));
    if (linkType === 'BEAT_PLAN')
      return ws.beatPlans
        .filter((p) => who.has(p.employeeId) && !p.isTemplate)
        .slice(0, 80)
        .map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }));
    if (linkType === 'VISIT') {
      const since = addDays(todayISO(), -14);
      return ws.visits
        .filter((v) => who.has(v.employeeId) && v.date >= since)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 80)
        .map((v) => ({ value: v.id, label: `${v.code} · ${ws.customers.find((c) => c.id === v.customerId)?.name ?? ''} · ${fmtShortDate(v.date)}` }));
    }
    return [];
  }, [ws, linkType, customerIds, assignees, assignable]);

  const pickCategory = (id: string) => {
    setCategoryId(id);
    const c = cats.find((x) => x.id === id);
    if (c) {
      setEvidence({ photo: c.evidence.photo, gps: c.evidence.gps, signature: c.evidence.signature, comment: c.evidence.comment });
      setDueDate(addDays(todayISO(), Math.max(1, Math.ceil(c.slaHours / 24))));
    }
  };

  const submit = () => {
    if (title.trim().length < 3) return setError('Give the task a title.');
    if (!cat) return setError('Choose a category.');
    if (!assignees.length) return setError(mode === 'single' ? 'Choose an assignee.' : 'Choose at least one team member.');
    if (dueDate < todayISO()) return setError('Due date cannot be in the past.');
    if (linkType !== 'NONE' && !linkId) return setError('Choose the linked record or set “Link to” to none.');
    const opt = linkOptions.find((o) => o.value === linkId);
    const ok = createTasks({
      title: title.trim(),
      description: description.trim(),
      categoryId,
      priority,
      dueDate,
      assigneeIds: assignees,
      link: linkType !== 'NONE' && opt ? { type: linkType, id: linkId, label: linkType === 'CUSTOMER' ? opt.label.split(' · ')[0] : opt.label } : undefined,
      requiredEvidence: evidence,
    });
    if (ok) onClose();
  };

  const evOpt = (k: keyof EvidenceRules, label: string, Icon: typeof Camera) => (
    <Checkbox
      checked={Boolean(evidence[k])}
      onChange={(v) => setEvidence({ ...evidence, [k]: v })}
      label={
        <span className="inline-flex items-center gap-1.5">
          <Icon size={13} className="text-ink-3" />
          {label}
        </span>
      }
    />
  );

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      icon={ClipboardPlus}
      title="Create task"
      description="Assign to one person or fan out to a whole team — each member gets their own task linked by a group id."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit}>{assignees.length > 1 ? `Assign to ${assignees.length} people` : 'Create task'}</Button>
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-3">
          <Field label="Title" required>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Verify Diwali display at top outlets" autoFocus />
          </Field>
          <Field label="Description">
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What exactly needs to be done, and what good evidence looks like" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category" required hint={cat ? `SLA ${cat.slaHours} h` : undefined}>
              <Select value={categoryId} options={cats.map((c) => ({ value: c.id, label: c.name }))} onChange={pickCategory} />
            </Field>
            <Field label="Due date" required>
              <Input type="date" value={dueDate} min={todayISO()} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Priority" required>
            <Segmented ariaLabel="Priority" size="sm" value={priority} onChange={setPriority} options={TASK_PRIORITIES.map((p) => ({ key: p, label: p.charAt(0) + p.slice(1).toLowerCase() }))} />
          </Field>
          {closureRule && (
            <Callout tone="info" icon={ShieldCheck}>
              Approval rule “{closureRule.name}” applies — closing this task will create an approval request instead of closing directly.
            </Callout>
          )}
          <Field label="Assign to" required>
            <Segmented ariaLabel="Assign to" size="sm" value={mode} onChange={setMode} options={[{ key: 'single', label: 'One person', icon: UserRound }, { key: 'team', label: 'Team (fan-out)', icon: Users }]} />
          </Field>
          {mode === 'single' ? (
            <Select value={assigneeId} placeholder="Choose assignee…" options={assignable.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} onChange={setAssigneeId} />
          ) : (
            <div className="space-y-2">
              {teams.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {teams.slice(0, 6).map((t) => (
                    <Button key={t.id} size="xs" variant="subtle" icon={Users} onClick={() => setTeamIds(t.memberIds)}>
                      {t.label}
                    </Button>
                  ))}
                </div>
              )}
              <MultiSelect aria-label={text('ops.task.members')} value={teamIds} onChange={setTeamIds} placeholder="Choose team members…" options={assignable.map((e) => ({ value: e.id, label: e.fullName }))} maxChips={6} />
              <p className="text-[11px] text-ink-3">{teamIds.length} selected · each person gets an individual task with the same group id.</p>
            </div>
          )}
        </div>
        <div className="space-y-4">
          <div className="rounded-lg border border-line p-3">
            <div className="mb-2 text-[13px] font-semibold">Evidence required on submission</div>
            <p className="mb-2 text-[11px] text-ink-3">Defaults come from the “{cat?.name}” category; adjust for this task.</p>
            <div className="space-y-1.5">
              {evOpt('photo', 'Photo', Camera)}
              {evOpt('gps', 'GPS location', Crosshair)}
              {evOpt('signature', 'Signature', PenLine)}
              {evOpt('comment', 'Comment', MessageSquare)}
            </div>
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="mb-2 text-[13px] font-semibold">Link to</div>
            <Select
              selectSize="sm"
              value={linkType}
              onChange={(v) => {
                setLinkType(v as LinkType);
                setLinkId('');
              }}
              options={[
                { value: 'NONE', label: 'Nothing' },
                { value: 'CUSTOMER', label: term.customer },
                { value: 'BEAT_PLAN', label: term.beatPlan },
                { value: 'VISIT', label: term.visit },
              ]}
            />
            {linkType !== 'NONE' && (
              <Select className="mt-2" selectSize="sm" value={linkId} placeholder={linkOptions.length ? 'Choose…' : 'Nothing available for the selected assignee(s)'} options={linkOptions} onChange={setLinkId} />
            )}
          </div>
          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      </div>
    </Dialog>
  );
}
