/**
 * OA-13 Beats (PHASE7_CONTRACT §5) on the API: a beat is a named, ordered group of customers in a territory with
 * preferred days, frequency and priority, assigned to people or teams for date ranges. The editor sequences customers
 * by drag and drop or with move up / move down buttons (keyboard alternative), adds / removes customers, edits the
 * header and assignments; every change that touches planned work shows the server's impact preview first (future
 * visits, plan items) and is sent only after confirmation, with a reason. History is kept on the beat.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, GripVertical, Plus, Route, Save, UserMinus, UserPlus, X } from 'lucide-react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, Card, Checkbox, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, SearchInput, Select, Switch, Tabs, Timeline, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager, ReasonDialog, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { ApiError } from '@/api';
import { beatsApi, customersApi, teamsApi, type BeatChange, type BeatInput } from './api';
import { WEEKDAYS, type BeatCustomer, type BeatDetail, type BeatRow, type Impact, type Weekday } from './schemas';
import { ImpactDialog, MasterSelect, PersonSelect, TerritorySelect, todayIso, useMaster, useP7 } from './ui';

const dayShort = (d: Weekday) => t(`p7.day.${d}` as MessageKey);

export default function BeatsPage() {
  const p = useP7();
  const term = useTerm();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 300);
  const f = (k: string) => params.get(k) ?? '';
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const [nodeName, setNodeName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const freq = useMaster('visit_frequency');
  const list = usePaged(p.beatView ? (pg) => beatsApi.list({ q: dq || undefined, active: f('active') || undefined, territoryNodeId: f('node') || undefined, page: pg, pageSize: 25 }) : null, [dq, params.toString()], [page, setPage]);
  if (!p.beatView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'beat.record.view' } }} />;
  const cols: Column<BeatRow>[] = [
    {
      key: 'name',
      header: t('p7.name'),
      cell: (b) => (
        <div>
          <p className="font-medium text-ink-1">{b.name}</p>
          <p className="font-mono text-[12px] text-ink-3">{b.code}</p>
        </div>
      ),
    },
    { key: 'territory', header: term.territory, cell: (b) => b.territoryName ?? '—', hideBelow: 'md' },
    { key: 'days', header: t('p7.beat.days'), cell: (b) => b.preferredDays.map(dayShort).join(', ') || '—' },
    { key: 'freq', header: t('p7.cust.frequency'), cell: (b) => freq.label(b.frequencyCode), hideBelow: 'lg' },
    { key: 'customers', header: term.customers, cell: (b) => b.customerCount },
    { key: 'assignees', header: t('p7.beat.assigned'), cell: (b) => b.assignees.filter((a) => !a.effectiveTo || a.effectiveTo >= todayIso()).map((a) => a.name).join(', ') || '—', hideBelow: 'md' },
    { key: 'active', header: t('p7.status'), cell: (b) => (b.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>) },
  ];
  return (
    <>
      <PageHeader
        icon={Route}
        title={t('p7.beats.title')}
        description={t('p7.beat.subtitle', { customers: term.customers.toLowerCase() })}
        actions={
          p.beatManage && (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p7-beat-add">
              {t('p7.beat.add')}
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchInput value={q} onChange={(v) => { setQ(v); setF('q', v); }} placeholder={t('p7.beat.search')} className="w-full sm:w-64" />
        <Select selectSize="sm" className="w-32" aria-label={t('p7.status')} value={f('active')} onChange={(v) => setF('active', v)} placeholder={t('p7.allStatuses')} options={[{ value: 'true', label: t('p7.active') }, { value: 'false', label: t('p7.inactive') }]} />
        <div className="w-full sm:w-auto">
          <TerritorySelect label={term.territory} value={f('node') || null} name={nodeName} onChange={(id, n) => { setNodeName(n); setF('node', id ?? ''); }} testId="p7-beat-node" />
        </div>
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={Route} title={t('p7.beat.empty')} description={t('p7.beat.emptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(b) => b.id} pageSize={100} onRowClick={(b) => navigate(`/org/beats/${b.id}`)} rowLabel={(b) => t('p7.beat.open', { name: b.name })} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <BeatCreateDialog onClose={() => setCreating(false)} onSaved={(b) => navigate(`/org/beats/${b.id}`)} />}
    </>
  );
}

/** Beat history action (§11.6) in words. */
const beatActionLabel = (a: string) => (t(`p7.bhist.${a}` as MessageKey) === `p7.bhist.${a}` ? a : t(`p7.bhist.${a}` as MessageKey));
/** `changes{}` of a beat history row: the changed field names. */
const beatChangesText = (c: Record<string, unknown>) => Object.keys(c).filter((k) => k !== 'customers' || typeof c[k] !== 'number').join(', ');

function BeatHeaderFields({ v, set, nodeName, setNodeName, lockCode }: { v: BeatInput; set: (p: Partial<BeatInput>) => void; nodeName: string | null; setNodeName: (n: string | null) => void; lockCode?: boolean }) {
  const term = useTerm();
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('p7.code')} hint={lockCode ? undefined : t('p7.beat.codeHint')}>
          <Input value={v.code ?? ''} disabled={lockCode} placeholder={lockCode ? undefined : t('p7.beat.codeAuto')} onChange={(e) => set({ code: e.target.value.toUpperCase() })} data-testid="p7-beat-code" />
        </Field>
        <Field label={t('p7.name')} required>
          <Input value={v.name} onChange={(e) => set({ name: e.target.value })} data-testid="p7-beat-name" />
        </Field>
        <MasterSelect listKey="visit_frequency" label={t('p7.cust.frequency')} value={v.frequencyCode} onChange={(x) => set({ frequencyCode: x })} />
        <MasterSelect listKey="priority" label={t('p7.cust.priority')} value={v.priorityCode} onChange={(x) => set({ priorityCode: x })} />
      </div>
      <TerritorySelect label={term.territory} value={v.territoryNodeId ?? null} name={nodeName} onChange={(id, n) => { set({ territoryNodeId: id }); setNodeName(n); }} testId="p7-beat-form-node" />
      <fieldset>
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('p7.beat.days')}</legend>
        <div className="flex flex-wrap gap-4" data-testid="p7-beat-days">
          {WEEKDAYS.map((d) => (
            <Checkbox key={d} checked={v.preferredDays.includes(d)} onChange={(on) => set({ preferredDays: on ? WEEKDAYS.filter((x) => x === d || v.preferredDays.includes(x)) : v.preferredDays.filter((x) => x !== d) })} label={dayShort(d)} />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function BeatCreateDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (b: BeatDetail) => void }) {
  const [v, setV] = useState<BeatInput>({ code: '', name: '', territoryNodeId: null, preferredDays: [], frequencyCode: 'WEEKLY', priorityCode: null });
  const [nodeName, setNodeName] = useState<string | null>(null);
  const missing = [!v.name.trim() && t('p7.name')].filter((x): x is string => Boolean(x));
  const attemptKey = useAttemptKey();
  return (
    <ReasonDialog
      open
      title={t('p7.beat.add')}
      confirmLabel={t('p7.save')}
      canConfirm={missing.length === 0}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const body = { ...v, code: v.code?.trim() || undefined, customerIds: [], reason };
        const b = await beatsApi.create(body, attemptKey(body));
        invalidateStudio();
        toast.success(t('p7.saved'));
        onSaved(b);
        onClose();
      }}
    >
      <div data-testid="p7-beat-create">
        <BeatHeaderFields v={v} set={(p) => setV((x) => ({ ...x, ...p }))} nodeName={nodeName} setNodeName={setNodeName} />
      </div>
    </ReasonDialog>
  );
}

/* ---------------- editor ---------------- */
type Pending = { title: string; change: BeatChange; run: (confirmImpact: boolean, reason: string) => Promise<BeatDetail> };

export function BeatEditorPage() {
  const { beatId = '' } = useParams();
  const p = useP7();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : params.get('tab') === 'assignments' ? 'assignments' : 'customers';
  const res = useStudioCached(`p7-beat:${beatId}`, () => beatsApi.get(beatId), p.beatView);
  if (!p.beatView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'beat.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error)) return <EmptyState icon={Route} heading="h1" title={t('p7.beat.notFound')} action={<Link to="/org/beats" className="text-brand-700 hover:underline">{t('p7.beat.back')}</Link>} />;
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  const b = res.data;
  return (
    <>
      <PageHeader
        icon={Route}
        title={b.name}
        badge={b.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>}
        description={[b.code, b.territoryName, b.preferredDays.map(dayShort).join(', ')].filter(Boolean).join(' · ')}
        breadcrumbs={[{ label: t('p7.beats.title'), to: '/org/beats' }, { label: b.name }]}
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => {
          const n = new URLSearchParams(params);
          n.set('tab', k);
          setParams(n, { replace: true });
        }}
        items={[
          { key: 'customers', label: term.customers, count: b.customers.length },
          { key: 'assignments', label: t('p7.beat.assignments'), count: b.assignees.filter((a) => !a.effectiveTo || a.effectiveTo >= todayIso()).length },
          { key: 'history', label: t('p7.emp.tab.history') },
        ]}
      />
      <BeatWorkspace key={`${b.id}:${b.version}`} beat={b} tab={tab} canEdit={p.beatManage} canAssign={p.beatAssign} />
    </>
  );
}

/** Runs a write: first without confirmation; a 409 IMPACT_CONFIRMATION_REQUIRED (or a preview) shows the impact. */
function useImpactFlow(beat: BeatDetail) {
  const [pending, setPending] = useState<(Pending & { impact: Impact | null; error: unknown }) | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async (x: Pending) => {
    setReason('');
    setPending({ ...x, impact: null, error: null });
    try {
      const impact = await beatsApi.impact(beat.id, x.change);
      setPending({ ...x, impact, error: null });
    } catch (e) {
      setPending({ ...x, impact: null, error: e });
    }
  };
  const confirm = async () => {
    if (!pending) return;
    if (!reason.trim()) return setPending({ ...pending, error: new ApiError({ code: 'VALIDATION_FAILED', message: t('p7.reasonRequired'), status: 400 }) });
    setBusy(true);
    try {
      await pending.run(true, reason);
      setPending(null);
      invalidateStudio();
      toast.success(t('p7.saved'));
    } catch (e) {
      setPending({ ...pending, error: e });
    } finally {
      setBusy(false);
    }
  };
  const dialog = pending && (
    <ImpactDialog open title={pending.title} impact={pending.impact} error={pending.error} loading={busy} confirmLabel={t('p7.beat.confirm')} onClose={() => setPending(null)} onConfirm={confirm} testId="p7-beat-impact">
      <Field label={t('p7.reason')} required className="mt-3">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-beat-reason" />
      </Field>
    </ImpactDialog>
  );
  return { start, dialog };
}

function BeatWorkspace({ beat, tab, canEdit, canAssign }: { beat: BeatDetail; tab: string; canEdit: boolean; canAssign: boolean }) {
  const flow = useImpactFlow(beat);
  return (
    <>
      {tab === 'customers' && <CustomersTab beat={beat} canEdit={canEdit} start={flow.start} />}
      {tab === 'assignments' && <AssignmentsTab beat={beat} canEdit={canAssign} start={flow.start} />}
      {tab === 'history' && (
        <Card data-testid="p7-beat-history">
          {beat.history.length ? (
            <Timeline items={beat.history.map((h) => ({ id: h.id, title: beatActionLabel(h.action), meta: `${new Date(h.at).toLocaleString()}${h.actorName ? ` · ${h.actorName}` : ''} · v${h.version}`, body: [beatChangesText(h.changes), h.reason].filter(Boolean).join(' · ') || undefined }))} />
          ) : (
            <EmptyState compact title={t('p7.hist.empty')} />
          )}
        </Card>
      )}
      {flow.dialog}
    </>
  );
}

function SortRow({ c, i, n, canEdit, move, remove }: { c: BeatCustomer; i: number; n: number; canEdit: boolean; move: (from: number, to: number) => void; remove: (i: number) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: c.customerId, disabled: !canEdit });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`flex items-center gap-2 border-b border-line bg-surface px-2 py-1.5 last:border-0 ${isDragging ? 'shadow-md' : ''}`} data-testid={`p7-beat-cust-${i + 1}`}>
      {canEdit && (
        <button type="button" className="flex h-8 w-6 cursor-grab items-center justify-center text-ink-4" aria-label={t('p7.beat.dragOf', { name: c.name })} {...attributes} {...listeners}>
          <GripVertical size={14} aria-hidden />
        </button>
      )}
      <span className="w-6 text-right font-mono text-[12px] text-ink-3">{i + 1}</span>
      <span className="min-w-0 flex-1">
        <Link to={`/org/customers/${c.customerId}`} className="font-medium text-ink-1 hover:underline">
          {c.name}
        </Link>
        <span className="ml-2 font-mono text-[12px] text-ink-3">{c.code}</span>
      </span>
      {canEdit && (
        <span className="flex gap-1">
          <Button size="xs" variant="ghost" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={t('p7.beat.up', { name: c.name })} data-testid={`p7-beat-up-${i + 1}`} />
          <Button size="xs" variant="ghost" icon={ArrowDown} disabled={i === n - 1} onClick={() => move(i, i + 1)} aria-label={t('p7.beat.down', { name: c.name })} data-testid={`p7-beat-down-${i + 1}`} />
          <Button size="xs" variant="ghost" icon={X} onClick={() => remove(i)} aria-label={t('p7.beat.removeOf', { name: c.name })} />
        </span>
      )}
    </li>
  );
}

function CustomersTab({ beat, canEdit, start }: { beat: BeatDetail; canEdit: boolean; start: (x: Pending) => void }) {
  const term = useTerm();
  const [order, setOrder] = useState<BeatCustomer[]>(beat.customers);
  const [adding, setAdding] = useState('');
  const dq = useDebounced(adding.trim(), 250);
  const found = useStudioCached(`p7-beat-find:${beat.territoryNodeId ?? ''}:${dq}`, () => customersApi.list({ q: dq, status: 'ACTIVE', pageSize: 10 }), canEdit && dq.length >= 2);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const dirty = order.map((c) => c.customerId).join() !== beat.customers.map((c) => c.customerId).join();
  const move = (from: number, to: number) => setOrder((l) => arrayMove(l, from, to));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = order.findIndex((c) => c.customerId === e.active.id);
    const to = order.findIndex((c) => c.customerId === e.over!.id);
    move(from, to);
  };
  const markers = useMemo(() => order.filter((c) => c.lat !== null && c.lng !== null).map((c, i) => ({ id: c.customerId, pos: { lat: c.lat!, lng: c.lng! }, kind: 'stop' as const, text: String(i + 1), title: c.name })), [order]);
  const save = () => {
    const ids = order.map((c) => c.customerId);
    start({ title: t('p7.beat.saveSequence'), change: { op: 'SEQUENCE', customerIds: ids }, run: (confirmImpact, reason) => beatsApi.setCustomers(beat.id, { customerIds: ids, confirmImpact, version: beat.version, reason }) });
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <Card data-testid="p7-beat-customers">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p7.beat.sequence')}</h2>
          {canEdit && dirty && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setOrder(beat.customers)}>
                {t('p7.discard')}
              </Button>
              <Button size="sm" variant="primary" icon={Save} onClick={save} data-testid="p7-beat-save-seq">
                {t('p7.beat.saveSequence')}
              </Button>
            </>
          )}
        </div>
        {canEdit && <p className="mb-2 text-xs text-ink-3">{t('p7.beat.sequenceHint')}</p>}
        {order.length === 0 ? (
          <EmptyState compact title={t('p7.beat.noCustomers', { customers: term.customers.toLowerCase() })} />
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={order.map((c) => c.customerId)} strategy={verticalListSortingStrategy}>
              <ol aria-label={t('p7.beat.sequence')}>
                {order.map((c, i) => (
                  <SortRow key={c.customerId} c={c} i={i} n={order.length} canEdit={canEdit} move={move} remove={(k) => setOrder((l) => l.filter((_, j) => j !== k))} />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
        {canEdit && (
          <div className="mt-3 border-t border-line pt-3">
            <SearchInput value={adding} onChange={setAdding} placeholder={t('p7.beat.addSearch', { customers: term.customers.toLowerCase() })} className="w-full" />
            {dq.length >= 2 && (
              <ul className="mt-2 space-y-1" data-testid="p7-beat-add-results">
                {(found.data?.rows ?? [])
                  .filter((c) => !order.some((x) => x.customerId === c.id))
                  .map((c) => (
                    <li key={c.id} className="flex items-center gap-2 text-sm">
                      <span className="mr-auto">
                        {c.name} <span className="font-mono text-[12px] text-ink-3">{c.code}</span>
                      </span>
                      <Button size="xs" icon={Plus} onClick={() => setOrder((l) => [...l, { customerId: c.id, sequence: l.length + 1, name: c.name, code: c.code ?? '', status: c.status, lat: c.lat, lng: c.lng, assignedUserId: c.assignedUserId }])} aria-label={t('p7.beat.addOf', { name: c.name })}>
                        {t('st.add')}
                      </Button>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}
      </Card>
      <Card>
        <SimulatedMap markers={markers} paths={markers.length > 1 ? [{ id: 'route', points: markers.map((m) => m.pos), color: '#257de0' }] : []} height={360} seed={`beat-${beat.id}`} showLabels />
        <BeatHeaderCard beat={beat} canEdit={canEdit} start={start} />
      </Card>
    </div>
  );
}

function BeatHeaderCard({ beat, canEdit, start }: { beat: BeatDetail; canEdit: boolean; start: (x: Pending) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<BeatInput>({ code: beat.code, name: beat.name, territoryNodeId: beat.territoryNodeId, preferredDays: beat.preferredDays, frequencyCode: beat.frequencyCode, priorityCode: beat.priorityCode, active: beat.active });
  const [nodeName, setNodeName] = useState<string | null>(beat.territoryName ?? null);
  if (!canEdit) return null;
  if (!editing)
    return (
      <Button size="sm" className="mt-3" onClick={() => setEditing(true)} data-testid="p7-beat-edit">
        {t('p7.beat.editDetails')}
      </Button>
    );
  const patch: Partial<BeatInput> = { name: v.name, territoryNodeId: v.territoryNodeId, preferredDays: v.preferredDays, frequencyCode: v.frequencyCode, priorityCode: v.priorityCode, active: v.active };
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3" data-testid="p7-beat-header-form">
      <BeatHeaderFields v={v} set={(p) => setV((x) => ({ ...x, ...p }))} nodeName={nodeName} setNodeName={setNodeName} lockCode />
      <Switch checked={v.active ?? true} onChange={(on) => setV((x) => ({ ...x, active: on }))} label={t('p7.active')} />
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" variant="primary" icon={Save} disabled={!v.name.trim()} onClick={() => start({ title: t('p7.beat.editDetails'), change: beat.active && v.active === false ? { op: 'DEACTIVATE' } : { op: 'UPDATE', patch }, run: (confirmImpact, reason) => beatsApi.update(beat.id, { ...patch, confirmImpact, version: beat.version, reason }) })} data-testid="p7-beat-header-save">
          {t('p7.save')}
        </Button>
      </div>
    </div>
  );
}

function AssignmentsTab({ beat, canEdit, start }: { beat: BeatDetail; canEdit: boolean; start: (x: Pending) => void }) {
  const [kind, setKind] = useState<'USER' | 'TEAM'>('USER');
  const [target, setTarget] = useState<string | null>(null);
  const [from, setFrom] = useState(todayIso());
  const teams = useStudioCached('p7-teams', () => teamsApi.list(), canEdit);
  const [endOf, setEndOf] = useState<{ id: string; name: string } | null>(null);
  const [endDate, setEndDate] = useState(todayIso());
  const attemptKey = useAttemptKey();
  const today = todayIso();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card data-testid="p7-beat-assignees">
        <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.beat.assignments')}</h2>
        {beat.assignees.length === 0 ? (
          <EmptyState compact title={t('p7.beat.noAssignees')} />
        ) : (
          <ul>
            {beat.assignees.map((a) => {
              const ended = a.effectiveTo !== null && a.effectiveTo < today;
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0">
                  <Badge>{t(`p7.beat.kind.${a.kind}` as MessageKey)}</Badge>
                  <span className="font-medium text-ink-1">{a.name ?? a.targetId}</span>
                  <span className="text-xs text-ink-3">{t('p7.dates', { from: a.effectiveFrom, to: a.effectiveTo ?? t('p7.open') })}</span>
                  {ended && <Badge>{t('p7.ended')}</Badge>}
                  {canEdit && !ended && (
                    <Button size="xs" variant="ghost" icon={UserMinus} className="ml-auto" onClick={() => setEndOf({ id: a.id, name: a.name ?? a.targetId })} aria-label={t('p7.beat.endOf', { name: a.name ?? a.targetId })}>
                      {t('p7.terr.end')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {endOf && (
          <Callout tone="warning" className="mt-3" title={t('p7.beat.endOf', { name: endOf.name })}>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('p7.terr.lastDay')}>
                <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </Field>
              <Button size="sm" variant="ghost" onClick={() => setEndOf(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  const a = endOf;
                  setEndOf(null);
                  start({ title: t('p7.beat.endOf', { name: a.name }), change: { op: 'UNASSIGN', assignmentId: a.id, effectiveTo: endDate }, run: (confirmImpact, reason) => beatsApi.unassign(beat.id, a.id, { effectiveTo: endDate, confirmImpact, version: beat.version, reason }) });
                }}
                data-testid="p7-beat-end-next"
              >
                {t('p7.life.next')}
              </Button>
            </div>
          </Callout>
        )}
      </Card>
      {canEdit && (
        <Card data-testid="p7-beat-assign-form">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.beat.assign')}</h2>
          <div className="space-y-3">
            <Tabs size="sm" value={kind} onChange={(k) => { setKind(k); setTarget(null); }} items={[{ key: 'USER', label: t('p7.beat.kind.USER') }, { key: 'TEAM', label: t('p7.beat.kind.TEAM') }]} />
            {kind === 'USER' ? (
              <PersonSelect label={t('p7.teams.person')} value={target} onChange={(id) => setTarget(id)} allowNone={false} testId="p7-beat-assign-user" />
            ) : (
              <Field label={t('p7.beat.kind.TEAM')}>
                <Select value={target ?? ''} onChange={(x) => setTarget(x || null)} options={(teams.data ?? []).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} placeholder={t('p7.choose')} />
              </Field>
            )}
            <Field label={t('p7.terr.from')} required>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Button
              variant="primary"
              icon={UserPlus}
              disabled={!target || !from}
              onClick={() => start({ title: t('p7.beat.assign'), change: { op: 'ASSIGN', kind, targetId: target!, effectiveFrom: from }, run: (confirmImpact, reason) => {
                    const body = { kind, targetId: target!, effectiveFrom: from, version: beat.version, reason };
                    return beatsApi.assign(beat.id, { ...body, confirmImpact }, attemptKey(body));
                  } })}
              data-testid="p7-beat-assign"
            >
              {t('p7.beat.assign')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
