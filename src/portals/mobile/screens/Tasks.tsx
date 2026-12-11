/* Tasks: my list with due/overdue/returned filters, detail with accept → start → evidence → submit, and quick assignment for managers. */
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Camera, CheckCircle2, ClipboardList, Crosshair, MessageSquare, PenLine, Plus, RotateCcw, Send } from 'lucide-react';
import type { LatLng, Task } from '@/types';
import { isTaskOverdue } from '@/lib/kpi';
import { scopedEmployeeIds } from '@/lib/rbac';
import { notify } from '@/lib/notify';
import { addDays, fmtDate, fmtDateTime, nowISO, todayISO } from '@/lib/time';
import { cn, uid } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/ui';
import { PhotoCapture, SignaturePad } from '@/components/domain/DynamicForm';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { mobileActor, perform } from '../actions';
import { useMobile } from '../store';
import { simulatedFix, useMobileCtx } from '../lib';
import { ChipGroup, KV, MButton, MCard, MEmpty, MField, MHeader, MInput, MList, MOptions, MRow, MScreen, MSection, MSelect, MTextarea, Sheet, SimTag } from '../ui';

const PRIORITY_TONE = { URGENT: 'red', HIGH: 'red', MEDIUM: 'amber', LOW: 'neutral' } as const;

export function TasksScreen() {
  const { ws, me, perms, term } = useMobileCtx();
  const navigate = useNavigate();
  const today = todayISO();
  const [tab, setTab] = useState<'todo' | 'overdue' | 'returned' | 'review' | 'done'>('todo');
  const [assign, setAssign] = useState(false);
  const mine = ws.tasks.filter((t) => t.assigneeId === me.id);
  const groups = {
    todo: mine.filter((t) => ['OPEN', 'ACCEPTED', 'IN_PROGRESS'].includes(t.status)),
    overdue: mine.filter((t) => isTaskOverdue(t.status, t.dueDate)),
    returned: mine.filter((t) => t.status === 'RETURNED'),
    review: mine.filter((t) => t.status === 'SUBMITTED'),
    done: mine.filter((t) => t.status === 'CLOSED'),
  };
  const list = [...groups[tab]].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const canAssign = perms.has('task.record.create') && scopedEmployeeIds(ws, me.id).size > 1;
  return (
    <MScreen
      header={
        <MHeader
          title={`My ${term.tasks.toLowerCase()}`}
          subtitle={`${groups.todo.length} to do · ${groups.overdue.length} overdue`}
          right={
            canAssign ? (
              <button type="button" onClick={() => setAssign(true)} className="flex h-11 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-brand-700 active:bg-brand-50">
                <Plus size={18} /> Assign
              </button>
            ) : undefined
          }
        />
      }
    >
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup
          value={tab}
          onChange={setTab}
          options={[
            { key: 'todo', label: 'To do', count: groups.todo.length },
            { key: 'overdue', label: 'Overdue', count: groups.overdue.length },
            { key: 'returned', label: 'Returned', count: groups.returned.length },
            { key: 'review', label: 'In review', count: groups.review.length },
            { key: 'done', label: 'Closed' },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <MEmpty icon={ClipboardList} title={tab === 'overdue' ? 'Nothing overdue' : `No ${term.tasks.toLowerCase()} here`} />
      ) : (
        <div className="px-4 py-3">
          <MList>
            {list.map((t) => {
              const overdue = isTaskOverdue(t.status, t.dueDate);
              return (
                <MRow
                  key={t.id}
                  onClick={() => navigate(`/m/tasks/${t.id}`)}
                  title={t.title}
                  subtitle={`${t.code} · ${ws.taskCategories.find((c) => c.id === t.categoryId)?.name ?? ''}${t.link ? ` · ${t.link.label}` : ''}`}
                  meta={
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={t.status} />
                      <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority.toLowerCase()}</Badge>
                      <span className={cn('text-[12px]', overdue ? 'font-medium text-red-700' : t.dueDate === today ? 'text-amber-800' : 'text-ink-3')}>{overdue ? `Overdue · ${fmtDate(t.dueDate)}` : t.dueDate === today ? 'Due today' : `Due ${fmtDate(t.dueDate)}`}</span>
                    </div>
                  }
                />
              );
            })}
          </MList>
        </div>
      )}
      {canAssign && <AssignSheet open={assign} onClose={() => setAssign(false)} />}
    </MScreen>
  );
}

export function TaskDetailScreen() {
  const { id = '' } = useParams();
  const { ws, me, term } = useMobileCtx();
  const navigate = useNavigate();
  const sim = useMobile((s) => s.simPosition);
  const t = ws.tasks.find((x) => x.id === id);
  const [photos, setPhotos] = useState<string[]>([]);
  const [gps, setGps] = useState<(LatLng & { accuracyM: number }) | null>(null);
  const [signature, setSignature] = useState('');
  const [comment, setComment] = useState('');
  if (!t) return <MScreen header={<MHeader title={term.task} back />}><MEmpty icon={ClipboardList} title={`${term.task} not found`} /></MScreen>;
  const cat = ws.taskCategories.find((c) => c.id === t.categoryId);
  const ev = cat?.evidence ?? { photo: false, gps: false, signature: false, comment: false };
  const creator = ws.employees.find((e) => e.id === t.createdBy);
  const returns = t.activity.filter((a) => a.type === 'RETURN');
  const lastReturn = returns[returns.length - 1];
  const mineNow = t.assigneeId === me.id;
  const overdue = isTaskOverdue(t.status, t.dueDate);
  const linkedCustomer = t.link?.type === 'CUSTOMER' ? ws.customers.find((c) => c.id === t.link?.id) : undefined;

  const step = (s: 'ACCEPT' | 'START') => perform({ kind: 'TASK_UPDATE', employeeId: me.id, taskId: t.id, step: s, at: nowISO(), baseAssigneeId: t.assigneeId }, { successMessage: s === 'ACCEPT' ? `${term.task} accepted` : `${term.task} started` });
  const submit = () => {
    const missing: string[] = [];
    if (ev.photo && photos.length === 0) missing.push('photo');
    if (ev.gps && !gps) missing.push('GPS location');
    if (ev.signature && !signature) missing.push('signature');
    if (ev.comment && !comment.trim()) missing.push('comment');
    if (missing.length) return toast.error('Evidence missing', `Add: ${missing.join(', ')}`);
    const ok = perform(
      { kind: 'TASK_UPDATE', employeeId: me.id, taskId: t.id, step: 'SUBMIT', at: nowISO(), evidence: { photos: photos.length, gps: gps ? { lat: gps.lat, lng: gps.lng } : undefined, signature: !!signature, comment: comment.trim() || undefined }, baseAssigneeId: t.assigneeId },
      { successMessage: `${term.task} submitted for review` },
    );
    if (ok) {
      setPhotos([]);
      setSignature('');
      setComment('');
      setGps(null);
    }
  };

  return (
    <MScreen
      header={<MHeader title={t.title} subtitle={`${t.code} · ${cat?.name ?? ''}`} back="/m/tasks" />}
      footer={
        mineNow ? (
          t.status === 'OPEN' ? (
            <div className="grid grid-cols-2 gap-2">
              <MButton variant="secondary" onClick={() => step('ACCEPT')}>
                Accept
              </MButton>
              <MButton onClick={() => step('START')}>Start now</MButton>
            </div>
          ) : t.status === 'ACCEPTED' || t.status === 'RETURNED' ? (
            <MButton icon={t.status === 'RETURNED' ? RotateCcw : undefined} onClick={() => step('START')}>
              {t.status === 'RETURNED' ? 'Start rework' : 'Start'}
            </MButton>
          ) : t.status === 'IN_PROGRESS' ? (
            <MButton icon={Send} variant="success" onClick={submit}>
              Submit with evidence
            </MButton>
          ) : undefined
        ) : undefined
      }
    >
      <div className="space-y-3 px-4 py-4">
        {!mineNow && <div className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900">This {term.task.toLowerCase()} is now assigned to {ws.employees.find((e) => e.id === t.assigneeId)?.fullName}.</div>}
        {t.status === 'RETURNED' && lastReturn && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-900">
            <div className="flex items-center gap-1.5 font-semibold">
              <RotateCcw size={15} /> Returned for rework
            </div>
            <p className="mt-0.5">{lastReturn.text}</p>
            <p className="mt-1 text-[11.5px] text-red-800">
              {ws.employees.find((e) => e.id === lastReturn.actorId)?.fullName ?? 'Reviewer'} · {fmtDateTime(lastReturn.at)}
            </p>
          </div>
        )}
        <MCard>
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={t.status} />
            <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority.toLowerCase()} priority</Badge>
            {overdue && <Badge tone="red">Overdue</Badge>}
          </div>
          {t.description && <p className="mb-2 text-[14px] text-ink-2">{t.description}</p>}
          <KV label="Due" value={fmtDate(t.dueDate)} />
          <KV label="Assigned by" value={creator?.fullName ?? '—'} />
          {t.link && <KV label="Linked to" value={linkedCustomer ? <button type="button" className="font-medium text-brand-700" onClick={() => navigate(`/m/customers/${linkedCustomer.id}`)}>{t.link.label}</button> : t.link.label} />}
          <KV label="SLA" value={`${cat?.slaHours ?? '—'} h`} />
        </MCard>

        <MSection title="Evidence required" className="px-0 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {ev.photo && <Badge tone="blue">Photo</Badge>}
            {ev.gps && <Badge tone="blue">GPS</Badge>}
            {ev.signature && <Badge tone="blue">Signature</Badge>}
            {ev.comment && <Badge tone="blue">Comment</Badge>}
            {!ev.photo && !ev.gps && !ev.signature && !ev.comment && <span className="text-[13px] text-ink-3">None — submit when done.</span>}
          </div>
        </MSection>

        {t.status === 'IN_PROGRESS' && mineNow && (
          <MCard className="space-y-4">
            <MField label={<span className="inline-flex items-center gap-1.5"><Camera size={15} /> Photos</span>} required={ev.photo}>
              <PhotoCapture value={photos} onChange={(v) => setPhotos(v as string[])} mobile max={4} />
            </MField>
            <MField label={<span className="inline-flex items-center gap-1.5"><Crosshair size={15} /> Location</span>} required={ev.gps}>
              <div className="flex items-center gap-2">
                <MButton
                  small
                  variant="secondary"
                  block={false}
                  onClick={() => {
                    const f = simulatedFix(ws, me.id, sim, linkedCustomer?.location, 200, `task:${t.id}:${Date.now() % 1000}`);
                    setGps({ ...f.pos, accuracyM: f.accuracyM });
                  }}
                >
                  {gps ? 'Recapture' : 'Capture GPS'}
                </MButton>
                {gps ? <span className="text-[12.5px] text-ink-2 tabular">{gps.lat.toFixed(5)}, {gps.lng.toFixed(5)} · ±{gps.accuracyM} m</span> : <SimTag />}
              </div>
            </MField>
            {(ev.signature || signature) && (
              <MField label={<span className="inline-flex items-center gap-1.5"><PenLine size={15} /> Signature</span>} required={ev.signature}>
                <SignaturePad value={signature} onChange={setSignature} height={120} />
              </MField>
            )}
            <MField label={<span className="inline-flex items-center gap-1.5"><MessageSquare size={15} /> Comment</span>} required={ev.comment}>
              <MTextarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="What was done?" />
            </MField>
          </MCard>
        )}

        {t.status === 'SUBMITTED' && (
          <MCard className="border-sky-200">
            <div className="flex items-center gap-2 text-[14px]">
              <CheckCircle2 size={18} className="text-sky-600" /> Submitted — waiting for review.
            </div>
            <div className="mt-1 text-[12.5px] text-ink-3">
              Evidence: {t.evidence.photos} photo(s){t.evidence.gps ? ', GPS' : ''}
              {t.evidence.signature ? ', signature' : ''}
            </div>
          </MCard>
        )}

        <MSection title="Activity" className="px-0 pt-1 pb-4">
          <MList>
            {[...t.activity].reverse().map((a) => (
              <MRow key={a.id} title={a.text} subtitle={`${ws.employees.find((e) => e.id === a.actorId)?.fullName ?? 'System'} · ${fmtDateTime(a.at)}`} left={<span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', a.type === 'RETURN' ? 'bg-red-500' : a.type === 'EVIDENCE' ? 'bg-emerald-500' : 'bg-slate-300')} />} />
            ))}
          </MList>
        </MSection>
      </div>
    </MScreen>
  );
}

function AssignSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ws, me, term } = useMobileCtx();
  const offline = useMobile((s) => s.offline);
  const team = useMemo(() => {
    const ids = scopedEmployeeIds(ws, me.id);
    return ws.employees.filter((e) => ids.has(e.id) && e.id !== me.id && e.status === 'ACTIVE');
  }, [ws, me.id]);
  const [form, setForm] = useState({ title: '', assigneeId: '', categoryId: '', priority: 'MEDIUM' as Task['priority'], dueDate: addDays(todayISO(), 2), description: '' });
  const save = () => {
    if (offline) return toast.warning('Needs a connection', 'Assigning tasks needs a connection.');
    const assigneeId = form.assigneeId || team[0]?.id;
    const categoryId = form.categoryId || ws.taskCategories[0]?.id;
    if (!form.title.trim() || !assigneeId || !categoryId) return toast.error('Title and assignee are required');
    const at = nowISO();
    const ok = mutateWs(
      (d) => {
        const task: Task = { id: uid('tsk'), code: `TK-${String(4000 + d.tasks.length)}`, title: form.title.trim(), description: form.description, categoryId, assigneeId, createdBy: me.id, priority: form.priority, dueDate: form.dueDate, status: 'OPEN', createdAt: at, updatedAt: at, evidence: { photos: 0, signature: false }, activity: [{ id: uid('act'), at, actorId: me.id, type: 'CREATE', text: 'Assigned from mobile' }] };
        d.tasks.unshift(task);
        notify(d, [assigneeId], { title: `New ${term.task.toLowerCase()} assigned`, body: `${task.code} · ${task.title} · due ${form.dueDate}`, eventKey: 'task.assigned', module: 'Tasks', link: 'tasks', at });
      },
      { actor: mobileActor(ws, me.id), audit: { module: 'Tasks (mobile)', action: 'task.created', target: form.title.trim() } },
    );
    if (ok) {
      toast.success(`${term.task} assigned`);
      setForm({ ...form, title: '', description: '' });
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title={`Assign a ${term.task.toLowerCase()}`} tall footer={<MButton onClick={save}>Assign</MButton>}>
      <div className="space-y-3">
        <MField label="Title" required>
          <MInput value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Check display at outlet" />
        </MField>
        <MField label="Assign to" required>
          <MSelect value={form.assigneeId || team[0]?.id || ''} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })} options={team.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} />
        </MField>
        <MField label="Category" hint="Sets the evidence required">
          <MSelect value={form.categoryId || ws.taskCategories[0]?.id || ''} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} options={ws.taskCategories.map((c) => ({ value: c.id, label: c.name }))} />
        </MField>
        <MField label="Priority">
          <MOptions cols={2} options={['URGENT', 'HIGH', 'MEDIUM', 'LOW']} value={form.priority} onChange={(p) => setForm({ ...form, priority: p as Task['priority'] })} />
        </MField>
        <MField label="Due date">
          <MInput type="date" min={todayISO()} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
        </MField>
        <MField label="Details">
          <MTextarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </MField>
      </div>
    </Sheet>
  );
}
