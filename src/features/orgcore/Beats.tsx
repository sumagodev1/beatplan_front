/**
 * OA-13 Beats (PHASE7_CONTRACT §5) on the API: a beat is a named, ordered group of customers in a territory with
 * preferred days, frequency and priority, assigned to people or teams for date ranges. The editor sequences customers
 * by drag and drop, with move up / move down buttons or "move to position" (keyboard alternatives; drag announcements
 * are translated), adds customers found in the beat's territory (or all territories) one by one or all unassigned
 * ones of the territory at once, edits the header and assignments; every change that touches planned work shows the
 * server's impact preview first (future visits, plan items) and is sent only after confirmation, with a reason. A
 * pending order survives tab switches and leaving the page asks first. History is kept on the beat.
 */
import { reasonText } from '@/features/handover/systemReason';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router';
import { AlertTriangle, ArrowDown, ArrowUp, GripVertical, ListOrdered, Pencil, Plus, Route, Save, Upload, UserMinus, UserPlus, X } from 'lucide-react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  FilterBar,
  Input,
  NumberInput,
  PageHeader,
  SearchInput,
  Select,
  Switch,
  Tabs,
  Timeline,
  type Column,
} from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, ReasonDialog, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { masterOptionsApi } from '@/features/studio/api';
import { toast } from '@/store/toast';
import { ApiError } from '@/api';
import { beatsApi, customersApi, searchActiveCustomers, teamsApi, type BeatChange, type BeatInput } from './api';
import { WEEKDAYS, type BeatCustomer, type BeatDetail, type BeatRow, type CustomerRow, type Impact, type Weekday } from './schemas';
import { ImpactDialog, MasterSelect, PersonSelect, TerritorySelect, todayIso, useCloseGuard, useMaster, useOrgFormat, useP7 } from './ui';

const dayShort = (d: Weekday) => t(`p7.day.${d}` as MessageKey);
/** Stops shown before "Show all" (long beats stay usable; move-to-position reaches every stop). */
const SHOWN_STOPS = 100;
/** Most customers "add all unassigned" takes in one go. */
const ADD_ALL_CAP = 500;
const ROUTE_COLOR = 'var(--color-brand-600)';

/** A beat member's name; a member outside the caller's scope (§11.8.6) has none. */
const memberName = (c: BeatCustomer) => (c.outOfScope || c.name === null ? t('p7.beat.hiddenCustomer') : c.name);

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
  const list = usePaged(
    p.beatView ? (pg) => beatsApi.list({ q: dq || undefined, active: f('active') || undefined, territoryNodeId: f('node') || undefined, page: pg, pageSize: 25 }) : null,
    [dq, params.toString()],
    [page, setPage],
  );
  if (!p.beatView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'beat.record.view' } }} />;
  const cols: Column<BeatRow>[] = [
    {
      key: 'name',
      header: t('p7.name'),
      cell: (b) => (
        <div>
          <p className="font-medium text-ink-1">{b.name}</p>
          <p className="font-mono text-[12px] whitespace-nowrap text-ink-3">{b.code}</p>
        </div>
      ),
    },
    { key: 'territory', header: term.territory, cell: (b) => b.territoryName ?? '—', hideBelow: 'md' },
    { key: 'days', header: t('p7.beat.days'), cell: (b) => b.preferredDays.map(dayShort).join(', ') || '—' },
    { key: 'freq', header: t('p7.cust.frequency'), cell: (b) => freq.label(b.frequencyCode), hideBelow: 'lg' },
    { key: 'customers', header: term.customers, cell: (b) => b.customerCount },
    {
      key: 'assignees',
      header: t('p7.beat.assigned'),
      cell: (b) =>
        b.assignees
          .filter((a) => !a.effectiveTo || a.effectiveTo >= todayIso())
          .map((a) => a.name)
          .join(', ') || '—',
      hideBelow: 'md',
    },
    { key: 'active', header: t('p7.status'), cell: (b) => (b.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>) },
  ];
  return (
    <>
      <PageHeader
        icon={Route}
        title={t('p7.beats.title')}
        description={t('p7.beat.subtitle')}
        actions={
          p.beatManage && (
            <div className="flex flex-wrap gap-2">
              <Button icon={Upload} onClick={() => navigate('/org/imports?kind=BEAT')} data-testid="p7-beat-import">
                {t('p7.import.title')}
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p7-beat-add">
                {t('p7.beat.add')}
              </Button>
            </div>
          )
        }
      />
      <FilterBar>
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setF('q', v);
          }}
          placeholder={t('p7.beat.search')}
          className="w-full sm:w-64"
        />
        <Select
          selectSize="sm"
          className="w-32"
          aria-label={t('p7.status')}
          value={f('active')}
          onChange={(v) => setF('active', v)}
          placeholder={t('p7.allStatuses')}
          options={[
            { value: 'true', label: t('p7.active') },
            { value: 'false', label: t('p7.inactive') },
          ]}
        />
        <div className="w-full sm:w-auto">
          <TerritorySelect
            label={term.territory}
            value={f('node') || null}
            name={nodeName}
            onChange={(id, n) => {
              setNodeName(n);
              setF('node', id ?? '');
            }}
            testId="p7-beat-node"
          />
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
          {/* UI review M8: one server page — the server has no beat sort, so the headers do not sort. */}
          <DataTable
            rows={list.data.rows}
            columns={cols}
            rowKey={(b) => b.id}
            pageSize={100}
            sortMode="none"
            onRowClick={(b) => navigate(`/org/beats/${b.id}`)}
            rowLabel={(b) => t('p7.beat.open', { name: b.name })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <BeatCreateDialog onClose={() => setCreating(false)} onSaved={(b) => navigate(`/org/beats/${b.id}`)} />}
    </>
  );
}

/** Beat history action (§11.6) in words. */
const beatActionLabel = (a: string) => (hasMessage(`p7.bhist.${a}`) ? t(`p7.bhist.${a}` as MessageKey) : a);
/** A changed field of a beat history row in words (UI review M11); unknown keys stay as sent. */
const beatFieldLabel = (k: string) => (hasMessage(`p7.beat.field.${k}`) ? t(`p7.beat.field.${k}` as MessageKey) : k);
/** `changes{}` of a beat history row: the changed fields, in words. */
const beatChangesText = (c: Record<string, unknown>) =>
  Object.keys(c)
    .filter((k) => k !== 'customers' || typeof c[k] !== 'number')
    .map(beatFieldLabel)
    .join(', ');

/** The visit_frequency value marked as the default (`metadata.default`), else the first one (UI review M14). */
function useDefaultFrequency(): string | null {
  const res = useStudioCached('p7-master:visit_frequency', () => masterOptionsApi.values('visit_frequency'));
  const values = res.data?.values ?? [];
  const marked = values.find((v) => v.metadata?.default === true || v.metadata?.isDefault === true);
  return (marked ?? values[0])?.code ?? null;
}

function BeatHeaderFields({
  v,
  set,
  nodeName,
  setNodeName,
  lockCode,
}: {
  v: BeatInput;
  set: (p: Partial<BeatInput>) => void;
  nodeName: string | null;
  setNodeName: (n: string | null) => void;
  lockCode?: boolean;
}) {
  const term = useTerm();
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('p7.code')} hint={lockCode ? undefined : t('p7.beat.codeHint')}>
          <Input
            value={v.code ?? ''}
            disabled={lockCode}
            placeholder={lockCode ? undefined : t('p7.beat.codeAuto')}
            onChange={(e) => set({ code: e.target.value.toUpperCase() })}
            data-testid="p7-beat-code"
          />
        </Field>
        <Field label={t('p7.name')} required>
          <Input value={v.name} onChange={(e) => set({ name: e.target.value })} data-testid="p7-beat-name" />
        </Field>
        <MasterSelect listKey="visit_frequency" label={t('p7.cust.frequency')} value={v.frequencyCode} onChange={(x) => set({ frequencyCode: x })} testId="p7-beat-frequency" />
        <MasterSelect listKey="priority" label={t('p7.cust.priority')} value={v.priorityCode} onChange={(x) => set({ priorityCode: x })} />
      </div>
      <TerritorySelect
        label={term.territory}
        value={v.territoryNodeId ?? null}
        name={nodeName}
        onChange={(id, n) => {
          set({ territoryNodeId: id });
          setNodeName(n);
        }}
        testId="p7-beat-form-node"
      />
      <fieldset>
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('p7.beat.days')}</legend>
        <div className="flex flex-wrap gap-4" data-testid="p7-beat-days">
          {WEEKDAYS.map((d) => (
            <Checkbox
              key={d}
              checked={v.preferredDays.includes(d)}
              onChange={(on) => set({ preferredDays: on ? WEEKDAYS.filter((x) => x === d || v.preferredDays.includes(x)) : v.preferredDays.filter((x) => x !== d) })}
              label={dayShort(d)}
            />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function BeatCreateDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (b: BeatDetail) => void }) {
  const defaultFreq = useDefaultFrequency();
  // `frequencyCode` undefined = not touched: the master's default applies.
  const [v, setV] = useState<BeatInput>({ code: '', name: '', territoryNodeId: null, preferredDays: [], frequencyCode: undefined, priorityCode: null });
  const shown: BeatInput = { ...v, frequencyCode: v.frequencyCode === undefined ? defaultFreq : v.frequencyCode };
  const [nodeName, setNodeName] = useState<string | null>(null);
  const missing = [!v.name.trim() && t('p7.name')].filter((x): x is string => Boolean(x));
  const attemptKey = useAttemptKey();
  const dirty = Boolean(v.code?.trim() || v.name.trim() || v.territoryNodeId || v.preferredDays.length || v.frequencyCode !== undefined || v.priorityCode);
  const close = useCloseGuard(dirty, onClose);
  return (
    <ReasonDialog
      open
      title={t('p7.beat.add')}
      confirmLabel={t('p7.save')}
      canConfirm={missing.length === 0}
      missing={missing}
      onClose={() => void close()}
      onConfirm={async (reason) => {
        const body = { ...shown, code: v.code?.trim() || undefined, customerIds: [], reason };
        const b = await beatsApi.create(body, attemptKey('beat.create', null, body));
        invalidateStudio();
        toast.success(t('p7.saved'));
        onSaved(b);
        onClose();
      }}
    >
      <div data-testid="p7-beat-create">
        <BeatHeaderFields v={shown} set={(p) => setV((x) => ({ ...x, ...p }))} nodeName={nodeName} setNodeName={setNodeName} />
      </div>
    </ReasonDialog>
  );
}

/* ---------------- editor ---------------- */
type Pending = { title: string; change: BeatChange; run: (confirmImpact: boolean, reason: string) => Promise<BeatDetail> };

export function BeatEditorPage() {
  const { beatId = '' } = useParams();
  const p = useP7();
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const res = useStudioCached(`p7-beat:${beatId}`, () => beatsApi.get(beatId), p.beatView);
  if (!p.beatView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'beat.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error))
      return (
        <EmptyState
          icon={Route}
          heading="h1"
          title={t('p7.beat.notFound')}
          action={
            <Link to="/org/beats" className="text-brand-700 underline underline-offset-2">
              {t('p7.beat.back')}
            </Link>
          }
        />
      );
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  const b = res.data;
  // Keyed by version: a saved change (new version) starts a fresh workspace; tab switches keep the pending order.
  return <BeatWorkspace key={`${b.id}:${b.version}`} beat={b} canEdit={p.beatManage} canAssign={p.beatAssign} />;
}

/**
 * Leaving the beat (another page) with an unsaved order asks first (UI review M7). Switching the beat's tabs only
 * changes the query and keeps the order, so it is not blocked. Same dialog and wording as `useUnsavedGuard`.
 */
function useLeaveGuard(dirty: boolean): ReactNode {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);
  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty) blocker.proceed();
  }, [blocker, dirty]);
  return (
    <Dialog
      open={blocker.state === 'blocked'}
      onClose={() => blocker.reset?.()}
      title={t('st.unsaved.title')}
      description={t('p7.beat.unsavedOrder')}
      size="sm"
      tone="danger"
      icon={AlertTriangle}
      footer={
        <>
          <Button variant="primary" onClick={() => blocker.reset?.()} data-testid="unsaved-stay">
            {t('st.unsaved.stay')}
          </Button>
          <Button variant="danger" onClick={() => blocker.proceed?.()} data-testid="unsaved-leave">
            {t('st.unsaved.leave')}
          </Button>
        </>
      }
    />
  );
}

/** Runs a write: first without confirmation; a 409 IMPACT_CONFIRMATION_REQUIRED (or a preview) shows the impact. */
function useImpactFlow(beat: BeatDetail) {
  const [pending, setPending] = useState<(Pending & { impact: Impact | null; error: unknown; note?: string }) | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async (x: Pending, note?: string) => {
    setReason('');
    setPending({ ...x, impact: null, error: null, note });
    try {
      const impact = await beatsApi.impact(beat.id, x.change);
      setPending({ ...x, impact, error: null, note });
    } catch (e) {
      setPending({ ...x, impact: null, error: e, note });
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
    <ImpactDialog
      open
      title={pending.title}
      impact={pending.impact}
      error={pending.error}
      loading={busy}
      confirmLabel={t('p7.beat.confirm')}
      onClose={() => setPending(null)}
      onConfirm={confirm}
      testId="p7-beat-impact"
    >
      {pending.note && (
        <p className="mt-3 text-sm text-ink-2" data-testid="p7-beat-impact-note">
          {pending.note}
        </p>
      )}
      <Field label={t('p7.reason')} required className="mt-3">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-beat-reason" />
      </Field>
    </ImpactDialog>
  );
  return { start, dialog };
}

function BeatWorkspace({ beat, canEdit, canAssign }: { beat: BeatDetail; canEdit: boolean; canAssign: boolean }) {
  const term = useTerm();
  const fmt = useOrgFormat();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : params.get('tab') === 'assignments' ? 'assignments' : 'customers';
  const flow = useImpactFlow(beat);
  // The pending visiting order lives here (not in the tab), so switching tabs keeps it (UI review M7).
  const [order, setOrder] = useState<BeatCustomer[]>(beat.customers);
  const [editing, setEditing] = useState(false);
  const dirty = order.map((c) => c.customerId).join() !== beat.customers.map((c) => c.customerId).join();
  const guard = useLeaveGuard(dirty);
  return (
    <>
      <PageHeader
        icon={Route}
        title={beat.name}
        badge={beat.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>}
        description={[beat.code, beat.territoryName, beat.preferredDays.map(dayShort).join(', ')].filter(Boolean).join(' · ')}
        breadcrumbs={[{ label: t('p7.beats.title'), to: '/org/beats' }, { label: beat.name }]}
        actions={
          canEdit && (
            <Button icon={Pencil} onClick={() => setEditing(true)} data-testid="p7-beat-edit">
              {t('p7.beat.editDetails')}
            </Button>
          )
        }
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
          { key: 'customers', label: dirty ? t('p7.beat.tabUnsaved', { tab: term.customers }) : term.customers, count: order.length },
          { key: 'assignments', label: t('p7.beat.assignments'), count: beat.assignees.filter((a) => !a.effectiveTo || a.effectiveTo >= todayIso()).length },
          { key: 'history', label: t('p7.emp.tab.history') },
        ]}
      />
      {tab !== 'customers' && dirty && (
        <div className="mb-3" data-testid="p7-beat-pending-note">
          <Callout tone="warning">{t('p7.beat.pendingElsewhere')}</Callout>
        </div>
      )}
      {tab === 'customers' && <CustomersTab beat={beat} order={order} setOrder={setOrder} dirty={dirty} canEdit={canEdit} start={flow.start} />}
      {tab === 'assignments' && <AssignmentsTab beat={beat} canEdit={canAssign} start={flow.start} />}
      {tab === 'history' && (
        <Card data-testid="p7-beat-history">
          {beat.history.length ? (
            <Timeline
              items={beat.history.map((h) => ({
                id: h.id,
                title: beatActionLabel(h.action),
                meta: [fmt.dateTime(h.at), h.actorName, t('p7.beat.versionN', { v: h.version })].filter(Boolean).join(' · '),
                body: [beatChangesText(h.changes), reasonText(h.reason, h.systemReason)].filter(Boolean).join(' · ') || undefined,
              }))}
            />
          ) : (
            <EmptyState compact title={t('p7.hist.empty')} />
          )}
        </Card>
      )}
      {editing && <BeatHeaderDialog beat={beat} onClose={() => setEditing(false)} start={flow.start} />}
      {flow.dialog}
      {guard}
    </>
  );
}

function SortRow({
  c,
  i,
  n,
  canEdit,
  move,
  remove,
  moveTo,
}: {
  c: BeatCustomer;
  i: number;
  n: number;
  canEdit: boolean;
  move: (from: number, to: number) => void;
  remove: (i: number) => void;
  moveTo: (i: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: c.customerId, disabled: !canEdit });
  const name = memberName(c);
  const hidden = c.outOfScope || c.name === null;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 border-b border-line bg-surface px-2 py-1.5 last:border-0 ${isDragging ? 'shadow-md' : ''}`}
      data-testid={`p7-beat-cust-${i + 1}`}
    >
      {canEdit && (
        <button
          type="button"
          className="flex h-8 w-8 shrink-0 cursor-grab items-center justify-center rounded text-ink-4 hover:bg-mint"
          aria-label={t('p7.beat.dragOf', { name, pos: i + 1 })}
          {...attributes}
          {...listeners}
        >
          <GripVertical size={16} aria-hidden />
        </button>
      )}
      <span className="w-8 shrink-0 text-right font-mono text-[12px] text-ink-3">{i + 1}</span>
      <span className="min-w-0 flex-1">
        {hidden ? (
          <span className="text-ink-3 italic" data-testid="p7-beat-hidden-member">
            {name}
          </span>
        ) : (
          <Link to={`/org/customers/${c.customerId}`} className="font-medium text-ink-1 underline decoration-brand-300 underline-offset-2 hover:decoration-brand-700">
            {name}
          </Link>
        )}
        {c.code && <span className="ml-2 font-mono text-[12px] whitespace-nowrap text-ink-3">{c.code}</span>}
        {/* §11.9.5: an inactive customer stays on the beat here but is left out of the phone's beat. */}
        {c.active === false && (
          <span className="ml-2" title={t('p7.beat.inactiveMemberHint')} data-testid="p7-beat-inactive-member">
            <Badge tone="neutral">{t('p7.beat.inactiveMember')}</Badge>
            <span className="sr-only">{t('p7.beat.inactiveMemberHint')}</span>
          </span>
        )}
      </span>
      {canEdit && (
        <span className="flex shrink-0 gap-1">
          <Button
            size="xs"
            variant="ghost"
            icon={ArrowUp}
            className="min-h-6 min-w-6"
            disabled={i === 0}
            onClick={() => move(i, i - 1)}
            aria-label={t('p7.beat.up', { name })}
            data-testid={`p7-beat-up-${i + 1}`}
          />
          <Button
            size="xs"
            variant="ghost"
            icon={ArrowDown}
            className="min-h-6 min-w-6"
            disabled={i === n - 1}
            onClick={() => move(i, i + 1)}
            aria-label={t('p7.beat.down', { name })}
            data-testid={`p7-beat-down-${i + 1}`}
          />
          <Button
            size="xs"
            variant="ghost"
            icon={ListOrdered}
            className="min-h-6 min-w-6"
            disabled={n < 2}
            onClick={() => moveTo(i)}
            aria-label={t('p7.beat.moveToOf', { name })}
            data-testid={`p7-beat-moveto-${i + 1}`}
          />
          <Button size="xs" variant="ghost" icon={X} className="min-h-6 min-w-6" onClick={() => remove(i)} aria-label={t('p7.beat.removeOf', { name })} />
        </span>
      )}
    </li>
  );
}

/** "Move to position": one action for any distance (UI review M6) — Top, Bottom or a stop number. */
function MoveToDialog({ c, from, n, onClose, onMove }: { c: BeatCustomer; from: number; n: number; onClose: () => void; onMove: (to: number) => void }) {
  const [pos, setPos] = useState<number | null>(from + 1);
  const ok = pos !== null && Number.isInteger(pos) && pos >= 1 && pos <= n;
  const go = (to: number) => {
    onMove(to);
    onClose();
  };
  return (
    <Dialog
      open
      size="sm"
      onClose={onClose}
      title={t('p7.beat.moveToOf', { name: memberName(c) })}
      description={t('p7.beat.moveToNow', { pos: from + 1, n })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!ok} onClick={() => go(pos! - 1)} data-testid="p7-beat-moveto-confirm">
            {t('p7.beat.moveToApply')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="p7-beat-moveto-dialog">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={from === 0} onClick={() => go(0)} data-testid="p7-beat-moveto-top">
            {t('p7.beat.moveTop')}
          </Button>
          <Button size="sm" disabled={from === n - 1} onClick={() => go(n - 1)} data-testid="p7-beat-moveto-bottom">
            {t('p7.beat.moveBottom')}
          </Button>
        </div>
        <Field label={t('p7.beat.moveToPos', { n })} error={pos !== null && !ok ? t('p7.beat.moveToRange', { n }) : null}>
          <NumberInput value={pos} min={1} max={n} onChange={setPos} invalid={pos !== null && !ok} aria-label={t('p7.beat.moveToPos', { n })} />
        </Field>
      </div>
    </Dialog>
  );
}

function CustomersTab({
  beat,
  order,
  setOrder,
  dirty,
  canEdit,
  start,
}: {
  beat: BeatDetail;
  order: BeatCustomer[];
  setOrder: (f: (l: BeatCustomer[]) => BeatCustomer[]) => void;
  dirty: boolean;
  canEdit: boolean;
  start: (x: Pending, note?: string) => void;
}) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const [showAll, setShowAll] = useState(false);
  const [moving, setMoving] = useState<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const move = (from: number, to: number) => setOrder((l) => arrayMove(l, from, to));
  const indexOf = (id: string | number) => order.findIndex((c) => c.customerId === id);
  const nameOf = (id: string | number) => {
    const c = order.find((x) => x.customerId === id);
    return c ? memberName(c) : String(id);
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(indexOf(e.active.id), indexOf(e.over.id));
  };
  // UI review M6: translated announcements with names and stop numbers instead of raw ids.
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('p7.beat.dnd.start', { name: nameOf(active.id), pos: indexOf(active.id) + 1 }),
    onDragOver: ({ active, over }) => (over ? t('p7.beat.dnd.over', { name: nameOf(active.id), pos: indexOf(over.id) + 1 }) : t('p7.beat.dnd.outside', { name: nameOf(active.id) })),
    onDragEnd: ({ active, over }) => (over ? t('p7.beat.dnd.end', { name: nameOf(active.id), pos: indexOf(over.id) + 1 }) : t('p7.beat.dnd.cancel', { name: nameOf(active.id) })),
    onDragCancel: ({ active }) => t('p7.beat.dnd.cancel', { name: nameOf(active.id) }),
  };
  const markers = useMemo(
    () => order.flatMap((c, i) => (c.lat !== null && c.lng !== null ? [{ id: c.customerId, pos: { lat: c.lat, lng: c.lng }, kind: 'stop' as const, text: String(i + 1), title: memberName(c) }] : [])),
    [order],
  );
  const saveIds = (ids: string[], title: string, note?: string) =>
    start(
      { title, change: { op: 'SEQUENCE', customerIds: ids }, run: (confirmImpact, reason) => beatsApi.setCustomers(beat.id, { customerIds: ids, confirmImpact, version: beat.version, reason }) },
      note,
    );
  // Members outside the caller's scope stay in the order (§11.8.6): the sequence keeps every id.
  const save = () =>
    saveIds(
      order.map((c) => c.customerId),
      t('p7.beat.saveSequence'),
    );
  const visible = showAll || order.length <= SHOWN_STOPS ? order : order.slice(0, SHOWN_STOPS);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <Card data-testid="p7-beat-customers">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p7.beat.sequence')}</h2>
          {canEdit && dirty && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setOrder(() => beat.customers)} data-testid="p7-beat-discard-seq">
                {t('p7.discard')}
              </Button>
              <Button size="sm" variant="primary" icon={Save} onClick={save} data-testid="p7-beat-save-seq">
                {t('p7.beat.saveSequence')}
              </Button>
            </>
          )}
        </div>
        {canEdit && <p className="mb-2 text-xs text-ink-3">{t('p7.beat.sequenceHint')}</p>}
        {beat.hiddenCustomers > 0 && (
          <p className="mb-2 text-xs text-ink-3" data-testid="p7-beat-hidden-count">
            {t('p7.beat.hiddenCount', { n: beat.hiddenCustomers })}
          </p>
        )}
        {canEdit && dirty && <p className="mb-2 text-xs font-medium text-amber-800">{t('p7.unsaved')}</p>}
        {order.length === 0 ? (
          <EmptyState compact title={t('p7.beat.noCustomers')} />
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
            accessibility={{ announcements, screenReaderInstructions: { draggable: t('p7.beat.dnd.instructions') } }}
          >
            <SortableContext items={visible.map((c) => c.customerId)} strategy={verticalListSortingStrategy}>
              <ol aria-label={t('p7.beat.sequence')}>
                {visible.map((c, i) => (
                  <SortRow key={c.customerId} c={c} i={i} n={order.length} canEdit={canEdit} move={move} moveTo={setMoving} remove={(k) => setOrder((l) => l.filter((_, j) => j !== k))} />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
        {visible.length < order.length && (
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShowAll(true)} data-testid="p7-beat-show-all">
            {t('p7.beat.showAll', { n: order.length })}
          </Button>
        )}
        {canEdit && <AddCustomers beat={beat} order={order} setOrder={setOrder} saveIds={saveIds} />}
      </Card>
      <Card>
        <SimulatedMap markers={markers} paths={markers.length > 1 ? [{ id: 'route', points: markers.map((m) => m.pos), color: ROUTE_COLOR }] : []} height={360} seed={`beat-${beat.id}`} showLabels />
      </Card>
      {moving !== null && order[moving] && <MoveToDialog c={order[moving]} from={moving} n={order.length} onClose={() => setMoving(null)} onMove={(to) => move(moving, to)} />}
    </div>
  );
}

const toMember = (c: CustomerRow, seq: number): BeatCustomer => ({
  customerId: c.id,
  sequence: seq,
  name: c.name,
  code: c.code ?? null,
  status: c.status,
  lat: c.lat,
  lng: c.lng,
  assignedUserId: c.assignedUserId,
  outOfScope: false,
  active: c.active,
});

/**
 * Finding customers to add (UI review H5): searches the beat's territory (with an "all territories" switch), shows
 * territory, city and assignee on each result, loading and "no results" states; "add all unassigned" takes the
 * territory's active customers nobody looks after and previews the new order on the server before saving.
 */
function AddCustomers({
  beat,
  order,
  setOrder,
  saveIds,
}: {
  beat: BeatDetail;
  order: BeatCustomer[];
  setOrder: (f: (l: BeatCustomer[]) => BeatCustomer[]) => void;
  saveIds: (ids: string[], title: string, note?: string) => void;
}) {
  const term = useTerm();
  const [adding, setAdding] = useState('');
  const [allTerritories, setAllTerritories] = useState(!beat.territoryNodeId);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<unknown>(null);
  const dq = useDebounced(adding.trim(), 250);
  const node = !allTerritories && beat.territoryNodeId ? beat.territoryNodeId : undefined;
  // PHASE8 §11.7: the server filters active statuses (customer_status metadata.active) in one request.
  const found = useAsync(dq.length >= 2 ? () => searchActiveCustomers({ q: dq, territoryNodeId: node }, 10) : null, [dq, node]);
  const onBeat = new Set(order.map((x) => x.customerId));
  const rows = (found.data ?? []).filter((c) => !onBeat.has(c.id));
  const addAll = async () => {
    if (!beat.territoryNodeId) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const picked: CustomerRow[] = [];
      const seen = new Set<string>();
      let capped = false;
      // PHASE8 §11.7: active customers only (`active=true`), paged; a Set keeps "add all" linear.
      for (let page = 1; ; page++) {
        const res = await customersApi.list({ territoryNodeId: beat.territoryNodeId, unassigned: 'true', active: 'true', page, pageSize: 100 });
        for (const c of res.rows)
          if (!onBeat.has(c.id) && !seen.has(c.id)) {
            seen.add(c.id);
            picked.push(c);
          }
        if (picked.length >= ADD_ALL_CAP) {
          capped = picked.length > ADD_ALL_CAP || res.hasMore;
          picked.length = Math.min(picked.length, ADD_ALL_CAP);
          break;
        }
        if (!res.hasMore || res.rows.length === 0) break;
      }
      if (!picked.length) {
        toast.info(t('p7.beat.addAllNone'));
        return;
      }
      const next = [...order, ...picked.map((c, i) => toMember(c, order.length + i + 1))];
      setOrder(() => next);
      const note = capped ? t('p7.beat.addAllCapped', { n: picked.length, max: ADD_ALL_CAP }) : t('p7.beat.addAllNote', { n: picked.length });
      saveIds(
        next.map((c) => c.customerId),
        t('p7.beat.addAllTitle', { n: picked.length }),
        note,
      );
    } catch (e) {
      setBulkError(e);
    } finally {
      setBulkBusy(false);
    }
  };
  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3" data-testid="p7-beat-add-customers">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <SearchInput value={adding} onChange={setAdding} placeholder={t('p7.beat.addSearch')} className="w-full" />
        </div>
        {beat.territoryNodeId && <Switch size="sm" checked={allTerritories} onChange={setAllTerritories} label={t('p7.beat.allTerritories')} />}
      </div>
      <p className="text-xs text-ink-3" data-testid="p7-beat-add-scope">
        {node ? t('p7.beat.searchIn', { name: beat.territoryName ?? term.territory }) : t('p7.beat.searchAll')}
      </p>
      {dq.length >= 2 &&
        (found.loading && !found.data ? (
          <p className="text-sm text-ink-3" role="status" data-testid="p7-beat-add-loading">
            {t('p7.beat.searching')}
          </p>
        ) : found.error ? (
          <ActionError error={found.error} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-ink-3" role="status" data-testid="p7-beat-add-none">
            {node ? t('p7.beat.noMatchIn', { q: dq, name: beat.territoryName ?? term.territory }) : t('p7.beat.noMatch', { q: dq })}
          </p>
        ) : (
          <ul className="space-y-1" data-testid="p7-beat-add-results">
            {rows.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-lg px-1 py-1 text-sm hover:bg-mint/50" data-testid="p7-beat-add-row">
                <span className="mr-auto min-w-0">
                  <span className="font-medium text-ink-1">{c.name}</span> {c.code && <span className="font-mono text-[12px] whitespace-nowrap text-ink-3">{c.code}</span>}
                  <span className="block text-xs text-ink-3">
                    {[c.territoryName ?? t('p7.beat.noTerritory'), c.city, c.assignedUserName ?? t('p7.beat.unassignedPerson')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <Button size="xs" icon={Plus} className="min-h-6" onClick={() => setOrder((l) => [...l, toMember(c, l.length + 1)])} aria-label={t('p7.beat.addOf', { name: c.name })}>
                  {t('st.add')}
                </Button>
              </li>
            ))}
          </ul>
        ))}
      {beat.territoryNodeId && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" icon={Plus} loading={bulkBusy} onClick={() => void addAll()} data-testid="p7-beat-add-all">
            {t('p7.beat.addAll', { name: beat.territoryName ?? term.territory })}
          </Button>
          <span className="text-xs text-ink-3">{t('p7.beat.addAllHint', { max: ADD_ALL_CAP })}</span>
        </div>
      )}
      <ActionError error={bulkError} />
    </div>
  );
}

/** "Edit beat details" from the page header (UI review L9): a dialog; saving goes through the impact preview. */
function BeatHeaderDialog({ beat, onClose, start }: { beat: BeatDetail; onClose: () => void; start: (x: Pending) => void }) {
  const initial: BeatInput = {
    code: beat.code,
    name: beat.name,
    territoryNodeId: beat.territoryNodeId,
    preferredDays: beat.preferredDays,
    frequencyCode: beat.frequencyCode,
    priorityCode: beat.priorityCode,
    active: beat.active,
  };
  const [v, setV] = useState<BeatInput>(initial);
  const [nodeName, setNodeName] = useState<string | null>(beat.territoryName ?? null);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const close = useCloseGuard(dirty, onClose);
  const patch: Partial<BeatInput> = {
    name: v.name,
    territoryNodeId: v.territoryNodeId,
    preferredDays: v.preferredDays,
    frequencyCode: v.frequencyCode,
    priorityCode: v.priorityCode,
    active: v.active,
  };
  return (
    <Dialog
      open
      size="lg"
      onClose={() => void close()}
      title={t('p7.beat.editDetails')}
      footer={
        <>
          <Button variant="ghost" onClick={() => void close()}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            icon={Save}
            disabled={!v.name.trim() || !dirty}
            onClick={() => {
              onClose();
              start({
                title: t('p7.beat.editDetails'),
                change: beat.active && v.active === false ? { op: 'DEACTIVATE' } : { op: 'UPDATE', patch },
                run: (confirmImpact, reason) => beatsApi.update(beat.id, { ...patch, confirmImpact, version: beat.version, reason }),
              });
            }}
            data-testid="p7-beat-header-save"
          >
            {t('p7.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="p7-beat-header-form">
        <BeatHeaderFields v={v} set={(p) => setV((x) => ({ ...x, ...p }))} nodeName={nodeName} setNodeName={setNodeName} lockCode />
        <Switch checked={v.active ?? true} onChange={(on) => setV((x) => ({ ...x, active: on }))} label={t('p7.active')} />
      </div>
    </Dialog>
  );
}

function AssignmentsTab({ beat, canEdit, start }: { beat: BeatDetail; canEdit: boolean; start: (x: Pending) => void }) {
  const fmt = useOrgFormat();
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
                  <span className="font-medium text-ink-1">{a.name ?? t('p7.beat.unknownTarget')}</span>
                  <span className="text-xs text-ink-3">{t('p7.dates', { from: fmt.date(a.effectiveFrom), to: a.effectiveTo ? fmt.date(a.effectiveTo) : t('p7.open') })}</span>
                  {ended && <Badge>{t('p7.ended')}</Badge>}
                  {reasonText(a.reason, a.systemReason) && <span className="text-xs text-ink-3">{reasonText(a.reason, a.systemReason)}</span>}
                  {canEdit && !ended && (
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={UserMinus}
                      className="ml-auto min-h-6"
                      onClick={() => setEndOf({ id: a.id, name: a.name ?? t('p7.beat.unknownTarget') })}
                      aria-label={t('p7.beat.endOf', { name: a.name ?? t('p7.beat.unknownTarget') })}
                    >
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
                  start({
                    title: t('p7.beat.endOf', { name: a.name }),
                    change: { op: 'UNASSIGN', assignmentId: a.id, effectiveTo: endDate },
                    run: (confirmImpact, reason) => beatsApi.unassign(beat.id, a.id, { effectiveTo: endDate, confirmImpact, version: beat.version, reason }),
                  });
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
            <Tabs
              size="sm"
              value={kind}
              onChange={(k) => {
                setKind(k);
                setTarget(null);
              }}
              items={[
                { key: 'USER', label: t('p7.beat.kind.USER') },
                { key: 'TEAM', label: t('p7.beat.kind.TEAM') },
              ]}
            />
            {kind === 'USER' ? (
              <PersonSelect label={t('p7.teams.person')} value={target} onChange={(id) => setTarget(id)} allowNone={false} testId="p7-beat-assign-user" />
            ) : (
              <Field label={t('p7.beat.kind.TEAM')}>
                <Select
                  value={target ?? ''}
                  onChange={(x) => setTarget(x || null)}
                  options={(teams.data ?? []).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))}
                  placeholder={t('p7.choose')}
                />
              </Field>
            )}
            <Field label={t('p7.terr.from')} required hint={fmt.date(from)}>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Button
              variant="primary"
              icon={UserPlus}
              disabled={!target || !from}
              onClick={() =>
                start({
                  title: t('p7.beat.assign'),
                  change: { op: 'ASSIGN', kind, targetId: target!, effectiveFrom: from },
                  run: (confirmImpact, reason) => {
                    const body = { kind, targetId: target!, effectiveFrom: from, version: beat.version, reason };
                    return beatsApi.assign(beat.id, { ...body, confirmImpact }, attemptKey('beat.assign', beat.id, body));
                  },
                })
              }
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
