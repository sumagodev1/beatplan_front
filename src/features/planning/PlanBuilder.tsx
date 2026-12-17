/**
 * OA-14 Beat Plan Builder (PHASE8_CONTRACT §2, §8): a calendar of the plan's days (count / capacity, holidays, weekly
 * offs and absences shaded) and the chosen day's visit order with a map. Visits are dragged in order and onto other
 * days; every drag has a keyboard alternative (move up / down, move to position, move to day). The candidate panel
 * finds {customers} by territory, category, class, due-for-visit, beat and text, or by an area drawn on the map (the
 * filters are the keyboard alternative to the lasso). Templates, recurrences and copy-from-plan fill the plan; an
 * impact preview (capacity, duplicates, blocked days, inactive {customers}, monthly cap) comes before saving and
 * submitting. A locked plan changes only through a change request (diff + reason → approval).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useP8Paths } from './paths';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Copy,
  GitPullRequest,
  GripVertical,
  History,
  LayoutTemplate,
  ListOrdered,
  MapPin,
  Plus,
  Repeat,
  Route,
  Save,
  Send,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, Checkbox, Dialog, Drawer, EmptyState, Field, Input, NumberInput, PageHeader, SearchInput, Select, Timeline } from '@/components/ui';
import { MAP_COLORS, MapLegend, SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';
import { ErrorState, LoadingState, Pager, ReasonDialog, useAttemptKey, useDebounced, usePaged } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { beatsApi } from '@/features/orgcore/api';
import { MasterSelect, TerritorySelect, useMaster } from '@/features/orgcore/ui';
import { labelOf } from '@/features/studio/hooks';
import { useUnsavedGuard } from '@/features/studio/unsaved';
import { toast } from '@/store/toast';
import type { LatLng } from '@/types';
import { plansApi, recurrencesApi, templatesApi, type CandidateQuery } from './api';
import { lassoRing } from './geo';
import {
  planState,
  type Candidate,
  type ItemType,
  type PlanBulkResult,
  type PlanDetailWeb,
  type PlanImpact,
  type PlanItem,
  type PlanItemInput,
  type PlanItemPatch,
  type Recurrence,
  type RecurrenceKind,
} from './schemas';
import { ActionDialog, codeText, SourceBadge, StateBadge, usePlanFormat, useP8, weekdayOf } from './ui';
import { useMyId } from './who';
import { DecisionDialog } from './decide';

/** One plan line being edited (the server's item + a stable local key). */
type Draft = {
  key: string;
  id?: string;
  itemType: ItemType;
  customerId: string | null;
  title: string | null;
  date: string;
  sequence: number;
  timeFrom: string | null;
  timeTo: string | null;
  purposeCode: string | null;
  priorityCode: string | null;
  expectedOutcome: string | null;
  beatId: string | null;
  customerName: string | null;
  customerCode: string | null;
  lat: number | null;
  lng: number | null;
  source: PlanItem['source'];
  state: PlanItem['state'] | null;
  carryCount: number;
  origin: PlanItem['origin'];
  visitStatus: string | null;
};
const fromItem = (i: PlanItem, fallbackDate: string): Draft => ({
  key: i.id,
  id: i.id,
  itemType: i.itemType,
  customerId: i.customerId,
  title: i.title,
  date: i.date ?? fallbackDate,
  sequence: i.sequence ?? 0,
  timeFrom: i.timeFrom,
  timeTo: i.timeTo,
  purposeCode: i.purposeCode,
  priorityCode: i.priorityCode,
  expectedOutcome: i.expectedOutcome,
  beatId: i.beatId,
  customerName: i.customerName,
  customerCode: i.customerCode,
  lat: i.customerLat,
  lng: i.customerLng,
  source: i.source,
  state: i.state,
  carryCount: i.origin?.carryForwardCount ?? 0,
  origin: i.origin,
  visitStatus: i.visitStatus,
});
const FIELDS = ['customerId', 'beatId', 'date', 'timeFrom', 'timeTo', 'purposeCode', 'priorityCode', 'expectedOutcome', 'title'] as const;
const toInput = (d: Draft): PlanItemInput => ({
  itemType: d.itemType,
  customerId: d.customerId,
  beatId: d.beatId,
  title: d.title,
  date: d.date,
  sequence: d.sequence,
  timeFrom: d.timeFrom,
  timeTo: d.timeTo,
  purposeCode: d.purposeCode,
  priorityCode: d.priorityCode,
  expectedOutcome: d.expectedOutcome,
});
/** Renumber each day's lines 1..n in their current order. */
const renumber = (list: Draft[]): Draft[] => {
  const seq = new Map<string, number>();
  return list.map((d) => {
    const n = (seq.get(d.date) ?? 0) + 1;
    seq.set(d.date, n);
    return d.sequence === n ? d : { ...d, sequence: n };
  });
};
/**
 * The edit as §11.1 operations: items to remove, patches of kept items (with or without the order), and new items.
 * `withSequence` puts order changes into the patches (change requests, monthly plans); otherwise the order is set per
 * day with PUT …/sequence after the other writes.
 */
function planChange(original: readonly Draft[], items: readonly Draft[], withSequence: boolean) {
  const kept = new Map(items.filter((d) => d.id).map((d) => [d.id!, d]));
  const remove = original.filter((o) => o.id && !kept.has(o.id)).map((o) => o.id!);
  const update: { id: string; patch: PlanItemPatch }[] = [];
  for (const o of original) {
    const d = o.id ? kept.get(o.id) : undefined;
    if (!d) continue;
    const patch: Record<string, unknown> = {};
    for (const f of FIELDS) if (d[f] !== o[f]) patch[f] = d[f];
    if (withSequence && d.sequence !== o.sequence) patch.sequence = d.sequence;
    if (Object.keys(patch).length) update.push({ id: o.id!, patch: patch as PlanItemPatch });
  }
  const add = items.filter((d) => !d.id).map(toInput);
  return { add, remove, update };
}
/** Days whose visit order differs from the original (or that gained / lost visits). */
const reorderedDays = (original: readonly Draft[], items: readonly Draft[]) => {
  const order = (l: readonly Draft[], day: string) =>
    l
      .filter((x) => x.date === day && x.itemType === 'VISIT')
      .map((x) => x.id ?? x.key)
      .join('|');
  const days = new Set([...original, ...items].map((x) => x.date));
  return [...days].filter((d) => order(original, d) !== order(items, d)).sort();
};
const isEmptyChange = (c: ReturnType<typeof planChange>) => !c.add.length && !c.remove.length && !c.update.length;
const daysOf = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};
let localSeq = 0;
const lineName = (d: Pick<Draft, 'customerName' | 'title'>) => d.customerName ?? d.title ?? t('p8.builder.untitled');

/**
 * Saves a direct edit as §11.1 calls, each on the version the last one returned: remove → patch → add → per-day order.
 * New items are matched to their server ids by day and position.
 */
async function saveEdit(plan: PlanDetailWeb, original: readonly Draft[], items: readonly Draft[]): Promise<PlanDetailWeb> {
  const monthly = plan.kind === 'MONTH';
  const change = planChange(original, items, monthly);
  let cur = plan;
  if (change.remove.length) cur = await plansApi.removeItems(plan.id, { itemIds: change.remove, version: cur.version });
  if (change.update.length) cur = await plansApi.updateItems(plan.id, { items: change.update, version: cur.version });
  if (change.add.length) cur = await plansApi.addItems(plan.id, { items: change.add, version: cur.version });
  if (monthly) return cur;
  const known = new Set(original.map((o) => o.id).filter(Boolean));
  for (const day of reorderedDays(original, items)) {
    const wanted = items.filter((x) => x.date === day && x.itemType === 'VISIT');
    if (!wanted.length) continue;
    const fresh = cur.items.filter((i) => i.date === day && i.itemType === 'VISIT' && !known.has(i.id)).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    let k = 0;
    const ids = wanted.map((w) => w.id ?? fresh[k++]?.id).filter((x): x is string => Boolean(x));
    const now = cur.items
      .filter((i) => i.date === day && i.itemType === 'VISIT')
      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
      .map((i) => i.id);
    if (ids.join('|') !== now.join('|') && ids.length === now.length) cur = await plansApi.sequence(plan.id, { date: day, itemIds: ids, version: cur.version });
  }
  return cur;
}

export default function PlanBuilderPage() {
  const paths = useP8Paths();
  const { planId = '' } = useParams();
  const p = useP8();
  const res = useAsync(p.planView ? () => plansApi.get(planId) : null, [planId, p.planView]);
  const term = useTerm();
  if (!p.planView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error))
      return (
        <EmptyState
          icon={Route}
          heading="h1"
          title={t('p8.builder.notFound')}
          action={
            <Link to={paths.plans} className="text-brand-700 underline underline-offset-2">
              {t('p8.builder.back', { plans: term.beatPlans })}
            </Link>
          }
        />
      );
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  // Keyed by version: a saved change starts a fresh workspace.
  return <Builder key={`${res.data.id}:${res.data.version}`} plan={res.data} reload={res.reload} />;
}

type BuilderDialog =
  | null
  | 'save'
  | 'submit'
  | 'request'
  | 'template'
  | 'saveTemplate'
  | 'copy'
  | 'recurrence'
  | 'versions'
  | 'generate'
  | { action: string; label: string; reasonRequired: boolean }
  | { decide: 'APPROVE' | 'REJECT' };

function Builder({ plan, reload }: { plan: PlanDetailWeb; reload: () => void }) {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const me = useMyId();
  const original = useMemo(
    () => renumber(plan.items.map((i) => fromItem(i, plan.periodStart)).sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence)),
    [plan.items, plan.periodStart],
  );
  const [items, setItems] = useState<Draft[]>(original);
  const monthly = plan.kind === 'MONTH';
  const change = useMemo(() => planChange(original, items, true), [original, items]);
  const dirty = !isEmptyChange(change);
  const guard = useUnsavedGuard(dirty);
  const days = useMemo(() => daysOf(plan.periodStart, plan.periodEnd), [plan.periodStart, plan.periodEnd]);
  const [day, setDay] = useState(days[0]);
  // §11.2 impact of the saved plan: day capacity (policy) and non-working days (weekly off, holiday, absence).
  const impact = useAsync(() => plansApi.impact(plan.id), [plan.id, plan.version]);
  const dayInfo = useMemo(() => new Map((impact.data?.days ?? []).map((d) => [d.date, d])), [impact.data]);
  const canEdit = plan.editable && (p.planEdit || p.planCreate);
  const canRequest = !plan.editable && plan.locked && p.changeRequest && !['COMPLETED', 'CANCELLED'].includes(plan.status);
  const editing = canEdit || canRequest;
  const maxPerDay = monthly ? null : (dayInfo.get(day)?.capacity ?? null);
  // The duplicate-visit policy is not readable here: the builder never adds a customer twice to one day (GAPS).
  const allowDup = false;
  const [dialog, setDialog] = useState<BuilderDialog>(null);
  const itemType: ItemType = monthly ? 'COMMITMENT' : 'VISIT';

  const update = (f: (l: Draft[]) => Draft[]) => setItems((l) => renumber(f(l)));
  const dayItems = items.filter((i) => i.date === day);
  const add = (lines: Omit<Draft, 'key' | 'sequence'>[]) =>
    update((l) => {
      const existing = new Set(l.filter((x) => x.date === day).map((x) => x.customerId));
      const fresh = lines.filter((x) => !x.customerId || !existing.has(x.customerId) || allowDup);
      return [...l, ...fresh.map((x) => ({ ...x, key: `new-${++localSeq}`, sequence: 999 }))].sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence);
    });
  const blank = {
    id: undefined,
    itemType,
    beatId: null,
    timeFrom: null,
    timeTo: null,
    purposeCode: null,
    priorityCode: null,
    expectedOutcome: null,
    customerCode: null,
    lat: null,
    lng: null,
    source: 'MANUAL' as const,
    state: null,
    carryCount: 0,
    origin: null,
    visitStatus: null,
  };
  const moveToDay = (key: string, to: string) =>
    update((l) => [...l.filter((x) => x.key !== key), { ...l.find((x) => x.key === key)!, date: to, sequence: 999 }].sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence));
  const reorder = (from: number, to: number) =>
    update((l) => {
      const mine = l.filter((x) => x.date === day);
      const moved = arrayMove(mine, from, to);
      let k = 0;
      return l.map((x) => (x.date === day ? moved[k++] : x));
    });
  const remove = (key: string) => update((l) => l.filter((x) => x.key !== key));
  const blocked = (d: string): { kind: string; label: string | null } | null => {
    const x = dayInfo.get(d);
    return x && !x.working ? { kind: x.reason ?? 'NOT_WORKING_DAY', label: null } : null;
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const nameOfKey = (id: string | number) => lineName(items.find((x) => x.key === id) ?? { customerName: null, title: null });
  const indexOf = (id: string | number) => dayItems.findIndex((x) => x.key === id);
  const target = (id: string | number) => (String(id).startsWith('day:') ? t('p8.builder.dnd.day', { day: fmt.date(String(id).slice(4)) }) : t('p8.builder.dnd.pos', { pos: indexOf(id) + 1 }));
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('p8.builder.dnd.start', { name: nameOfKey(active.id), pos: indexOf(active.id) + 1 }),
    onDragOver: ({ active, over }) => (over ? t('p8.builder.dnd.over', { name: nameOfKey(active.id), where: target(over.id) }) : t('p8.builder.dnd.outside', { name: nameOfKey(active.id) })),
    onDragEnd: ({ active, over }) => (over ? t('p8.builder.dnd.end', { name: nameOfKey(active.id), where: target(over.id) }) : t('p8.builder.dnd.cancel', { name: nameOfKey(active.id) })),
    onDragCancel: ({ active }) => t('p8.builder.dnd.cancel', { name: nameOfKey(active.id) }),
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const over = String(e.over.id);
    if (over.startsWith('day:')) {
      if (over.slice(4) !== day) moveToDay(String(e.active.id), over.slice(4));
      return;
    }
    reorder(indexOf(e.active.id), indexOf(e.over.id));
  };

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.date, (m.get(i.date) ?? 0) + 1);
    return m;
  }, [items]);
  const canDecide = p.planApprove && plan.status === 'SUBMITTED' && plan.ownerUserId !== me;
  const submit = plan.actions.find((a) => a.action === 'submit');
  const otherActions = plan.actions.filter((a) => !['submit', 'approve', 'reject'].includes(a.action));
  const who = monthly ? (plan.nodeName ?? '—') : (plan.ownerName ?? '—');
  const subject = `${who} · ${fmt.range(plan.periodStart, plan.periodEnd)}`;
  const rejection = plan.status === 'REJECTED' ? (plan.versions.find((v) => v.action === 'REJECT')?.reason ?? null) : null;
  const pendingChange = plan.changeRequests.find((c) => c.status === 'PENDING') ?? null;

  return (
    <>
      <PageHeader
        icon={Route}
        breadcrumbs={[{ label: term.beatPlans, to: paths.plans }, { label: subject }]}
        title={monthly ? t('p8.builder.titleMonthly', { name: who }) : t('p8.builder.title', { name: who })}
        description={`${codeText('p8.kind', plan.kind)} · ${fmt.range(plan.periodStart, plan.periodEnd)}`}
        badge={<StateBadge state={planState(plan)} testId="p8-builder-status" />}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" icon={History} onClick={() => setDialog('versions')} data-testid="p8-builder-versions">
              {t('p8.builder.versions')}
            </Button>
            {canDecide && (
              <>
                <Button size="sm" variant="ghost" icon={X} onClick={() => setDialog({ decide: 'REJECT' })} data-testid="p8-builder-reject">
                  {t('p8.decide.reject')}
                </Button>
                <Button size="sm" variant="success" onClick={() => setDialog({ decide: 'APPROVE' })} data-testid="p8-builder-approve">
                  {t('p8.decide.approve')}
                </Button>
              </>
            )}
            {!dirty &&
              otherActions.map((a) => (
                <Button
                  key={a.action}
                  size="sm"
                  onClick={() => setDialog({ action: a.action, label: labelOf(a.labels, a.action), reasonRequired: a.reasonRequired })}
                  data-testid={`p8-builder-action-${a.action}`}
                >
                  {labelOf(a.labels, a.action)}
                </Button>
              ))}
            {canEdit && (
              <Button size="sm" variant={dirty ? 'primary' : 'secondary'} icon={Save} disabled={!dirty} onClick={() => setDialog('save')} data-testid="p8-builder-save">
                {t('p8.builder.save')}
              </Button>
            )}
            {canRequest && (
              <Button
                size="sm"
                variant="primary"
                icon={GitPullRequest}
                disabled={!dirty || Boolean(pendingChange)}
                title={pendingChange ? t('p8.builder.changePending') : undefined}
                onClick={() => setDialog('request')}
                data-testid="p8-builder-request"
              >
                {t('p8.builder.requestChange')}
              </Button>
            )}
            {submit && (
              <Button
                size="sm"
                variant="primary"
                icon={Send}
                disabled={dirty}
                title={dirty ? t('p8.builder.saveFirst') : undefined}
                onClick={() => setDialog('submit')}
                data-testid="p8-builder-submit"
              >
                {labelOf(submit.labels, submit.action)}
              </Button>
            )}
          </div>
        }
      />
      {rejection && (
        <Callout tone="warning" title={t('p8.builder.rejected')} className="mb-3">
          <span data-testid="p8-builder-rejection">{rejection}</span>
        </Callout>
      )}
      {plan.locked && plan.lockedReason && (
        <Callout tone="info" className="mb-3" title={t('p8.builder.locked')}>
          <span data-testid="p8-builder-locked">{t(`p8.plan.lockedReason.${plan.lockedReason}` as MessageKey)}</span> {canRequest ? t('p8.builder.lockedHint') : null}
        </Callout>
      )}
      {plan.pendingApproval && !canDecide && (
        <Callout tone="info" className="mb-3">
          {t('p8.plan.inInbox')}
        </Callout>
      )}
      {pendingChange && (
        <Callout tone="info" className="mb-3" title={t('p8.builder.changePending')}>
          <span data-testid="p8-builder-change-pending">{pendingChange.reason}</span>
        </Callout>
      )}
      {dirty && (
        <p className="mb-2 text-xs font-medium text-amber-800" role="status" data-testid="p8-builder-dirty">
          {canRequest ? t('p8.builder.unsavedRequest') : t('p8.builder.unsaved')}
        </p>
      )}
      {editing && !monthly && (
        <div className="mb-3 flex flex-wrap gap-2">
          {canEdit && (
            <>
              {plan.kind === 'WEEK' && (
                <Button size="sm" icon={Wand2} disabled={dirty} title={dirty ? t('p8.builder.saveFirst') : undefined} onClick={() => setDialog('generate')} data-testid="p8-builder-generate">
                  {t('p8.builder.generate')}
                </Button>
              )}
              <Button
                size="sm"
                icon={LayoutTemplate}
                disabled={dirty}
                title={dirty ? t('p8.builder.saveFirst') : undefined}
                onClick={() => setDialog('template')}
                data-testid="p8-builder-apply-template"
              >
                {t('p8.builder.applyTemplate')}
              </Button>
              <Button size="sm" icon={Copy} disabled={dirty} title={dirty ? t('p8.builder.saveFirst') : undefined} onClick={() => setDialog('copy')} data-testid="p8-builder-copy">
                {t('p8.builder.copy')}
              </Button>
            </>
          )}
          {p.templateManage && (
            <>
              <Button size="sm" variant="ghost" icon={LayoutTemplate} disabled={dirty || items.length === 0} onClick={() => setDialog('saveTemplate')} data-testid="p8-builder-save-template">
                {t('p8.builder.saveTemplate')}
              </Button>
              <Button size="sm" variant="ghost" icon={Repeat} onClick={() => setDialog('recurrence')} data-testid="p8-builder-recurrence">
                {t('p8.builder.recurrences')}
              </Button>
            </>
          )}
        </div>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('p8.builder.dnd.instructions') } }}
      >
        <Card className="mb-4" data-testid="p8-builder-calendar">
          <h2 className="mb-2 text-sm font-semibold text-ink-1">{t('p8.builder.calendar')}</h2>
          <div
            className={monthly ? 'grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7' : 'grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7'}
            role="group"
            aria-label={t('p8.builder.calendar')}
          >
            {days.map((d) => (
              <DayCell key={d} date={d} count={counts.get(d) ?? 0} max={monthly ? null : (dayInfo.get(d)?.capacity ?? null)} blocked={blocked(d)} selected={d === day} onSelect={() => setDay(d)} />
            ))}
          </div>
          <CalendarLegend />
        </Card>
        <div className={editing ? 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]' : 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]'}>
          <div className="space-y-4">
            <Card data-testid="p8-builder-day">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-base font-semibold text-ink-1">
                  {weekdayOf(day)} {fmt.date(day)}
                </h2>
                {maxPerDay !== null && <Badge tone={dayItems.length > maxPerDay ? 'red' : 'neutral'}>{t('p8.builder.capacity', { n: dayItems.length, max: maxPerDay })}</Badge>}
              </div>
              {blocked(day) && (
                <Callout tone="warning" className="mb-2">
                  {t('p8.builder.blockedDay', { what: codeText('p8.blocked', blocked(day)!.kind), label: blocked(day)!.label ?? '' })}
                </Callout>
              )}
              {dayItems.length === 0 ? (
                <EmptyState
                  compact
                  icon={CalendarDays}
                  title={t('p8.builder.dayEmpty')}
                  description={editing ? (monthly ? t('p8.builder.dayEmptyMonthly') : t('p8.builder.dayEmptyHint')) : undefined}
                />
              ) : (
                <SortableContext items={dayItems.map((x) => x.key)} strategy={verticalListSortingStrategy}>
                  <ol aria-label={t('p8.builder.dayList', { day: fmt.date(day) })} data-testid="p8-builder-items">
                    {dayItems.map((d, i) => (
                      <ItemRow
                        key={d.key}
                        d={d}
                        i={i}
                        n={dayItems.length}
                        days={days}
                        canEdit={editing}
                        onMove={reorder}
                        onRemove={() => remove(d.key)}
                        onMoveDay={(to) => moveToDay(d.key, to)}
                        onChange={(patch) => update((l) => l.map((x) => (x.key === d.key ? { ...x, ...patch } : x)))}
                      />
                    ))}
                  </ol>
                </SortableContext>
              )}
              {editing && monthly && <AddCommitment day={day} onAdd={(title) => add([{ ...blank, title, customerId: null, customerName: null, date: day }])} />}
            </Card>
          </div>
          {!monthly && (
            <div className="space-y-4">
              {editing ? (
                <Candidates
                  plan={plan}
                  day={day}
                  dayItems={dayItems}
                  allowDup={allowDup}
                  onAdd={(cs) =>
                    add(
                      cs.map((c) => ({ ...blank, customerId: c.customerId, customerName: c.name, customerCode: c.code, lat: c.lat, lng: c.lng, date: day, beatId: c.beatIds[0] ?? null, title: null })),
                    )
                  }
                />
              ) : (
                <DayMap items={dayItems} />
              )}
            </div>
          )}
        </div>
      </DndContext>
      {guard}
      {(dialog === 'save' || dialog === 'submit' || dialog === 'request') && (
        <ImpactConfirm
          plan={plan}
          original={original}
          items={items}
          allowDup={allowDup}
          mode={dialog}
          submitLabel={submit ? labelOf(submit.labels, submit.action) : ''}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog && typeof dialog === 'object' && 'action' in dialog && (
        <TransitionDialog
          plan={plan}
          action={dialog.action}
          label={dialog.label}
          reasonRequired={dialog.reasonRequired}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog && typeof dialog === 'object' && 'decide' in dialog && (
        <DecisionDialog
          approvalRequestId={plan.pendingApproval ? plan.approvalRequestId : null}
          direct={(comment) => plansApi.transition(plan.id, { action: dialog.decide === 'APPROVE' ? 'approve' : 'reject', comment, version: plan.version })}
          decision={dialog.decide}
          subject={subject}
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      )}
      {dialog === 'template' && <ApplyTemplate plan={plan} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'saveTemplate' && <SaveTemplate plan={plan} onClose={() => setDialog(null)} />}
      {dialog === 'copy' && <CopyPlan plan={plan} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'recurrence' && <Recurrences plan={plan} day={day} dayItems={dayItems} onClose={() => setDialog(null)} />}
      {dialog === 'generate' && <GeneratePlan plan={plan} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'versions' && <Versions plan={plan} onClose={() => setDialog(null)} />}
    </>
  );
}

function DayCell({
  date,
  count,
  max,
  blocked,
  selected,
  onSelect,
}: {
  date: string;
  count: number;
  max: number | null;
  blocked: { kind: string; label: string | null } | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const fmt = usePlanFormat();
  const { setNodeRef, isOver } = useDroppable({ id: `day:${date}` });
  const over = max !== null && count > max;
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-testid={`p8-day-${date}`}
      data-blocked={blocked ? blocked.kind : undefined}
      className={`flex min-h-16 flex-col items-start rounded-lg border px-2 py-1.5 text-left text-[13px] transition-colors ${selected ? 'border-brand-600 bg-mint ring-1 ring-brand-600' : 'border-line bg-surface hover:bg-mint'} ${blocked ? 'bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,var(--color-slate-100,#eef2f6)_6px,var(--color-slate-100,#eef2f6)_12px)]' : ''} ${isOver ? 'ring-2 ring-brand-500' : ''}`}
    >
      <span className="font-medium text-ink-1">
        {weekdayOf(date)} {fmt.date(date)}
      </span>
      <span className={over ? 'font-semibold text-red-700' : 'text-ink-3'}>{max === null ? t('p8.builder.countOnly', { n: count }) : t('p8.builder.capacity', { n: count, max })}</span>
      {blocked && <span className="text-xs text-amber-800">{blocked.label ?? codeText('p8.blocked', blocked.kind)}</span>}
    </button>
  );
}

function CalendarLegend() {
  return (
    <p className="mt-2 text-xs text-ink-3" data-testid="p8-calendar-legend">
      {t('p8.builder.legend')}
    </p>
  );
}

function ItemRow({
  d,
  i,
  n,
  days,
  canEdit,
  onMove,
  onRemove,
  onMoveDay,
  onChange,
}: {
  d: Draft;
  i: number;
  n: number;
  days: string[];
  canEdit: boolean;
  onMove: (from: number, to: number) => void;
  onRemove: () => void;
  onMoveDay: (to: string) => void;
  onChange: (patch: Partial<Draft>) => void;
}) {
  const fmt = usePlanFormat();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: d.key, disabled: !canEdit });
  const [moving, setMoving] = useState(false);
  const [details, setDetails] = useState(false);
  const purpose = useMaster('visit_purpose');
  const priority = useMaster('priority');
  const name = lineName(d);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`border-b border-line bg-surface px-1 py-1.5 last:border-0 ${isDragging ? 'shadow-md' : ''}`}
      data-testid={`p8-item-${i + 1}`}
      data-source={d.source}
    >
      <div className="flex items-center gap-2">
        {canEdit && (
          <button
            type="button"
            className="flex h-8 w-8 shrink-0 cursor-grab items-center justify-center rounded text-ink-4 hover:bg-mint"
            aria-label={t('p8.builder.dragOf', { name, pos: i + 1 })}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={16} aria-hidden />
          </button>
        )}
        <span className="w-6 shrink-0 text-right font-mono text-[12px] text-ink-3">{i + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="font-medium text-ink-1">{name}</span>
          {d.customerCode && <span className="ml-2 font-mono text-[12px] text-ink-3">{d.customerCode}</span>}
          <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
            <SourceBadge source={d.source} />
            {d.carryCount > 0 && <Badge tone="amber">{t('p8.builder.carried', { n: d.carryCount })}</Badge>}
            {d.priorityCode && <Badge tone="neutral">{priority.label(d.priorityCode)}</Badge>}
            {d.state && d.state !== 'PLANNED' && <Badge tone={d.state === 'EXECUTED' ? 'green' : d.state === 'MISSED' ? 'red' : 'amber'}>{codeText('p8.itemState', d.state)}</Badge>}
          </span>
          {(d.timeFrom || d.purposeCode) && (
            <span className="block text-xs text-ink-3">
              {[d.timeFrom && d.timeTo ? `${fmt.time(d.timeFrom)}–${fmt.time(d.timeTo)}` : d.timeFrom ? fmt.time(d.timeFrom) : null, d.purposeCode ? purpose.label(d.purposeCode) : null]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
          {d.origin && d.origin.date && (
            <span className="block text-xs text-ink-3" data-testid="p8-item-history">
              {t('p8.builder.from', {
                list: [`${fmt.date(d.origin.date)}${d.origin.userName ? ` (${d.origin.userName})` : ''}`, ...d.origin.moves.flatMap((m) => (m.toDate ? [fmt.date(m.toDate)] : []))].join(' → '),
              })}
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
              onClick={() => onMove(i, i - 1)}
              aria-label={t('p8.builder.up', { name })}
              data-testid={`p8-item-up-${i + 1}`}
            />
            <Button
              size="xs"
              variant="ghost"
              icon={ArrowDown}
              className="min-h-6 min-w-6"
              disabled={i === n - 1}
              onClick={() => onMove(i, i + 1)}
              aria-label={t('p8.builder.down', { name })}
              data-testid={`p8-item-down-${i + 1}`}
            />
            <Button
              size="xs"
              variant="ghost"
              icon={ListOrdered}
              className="min-h-6 min-w-6"
              onClick={() => setMoving(true)}
              aria-label={t('p8.builder.moveOf', { name })}
              data-testid={`p8-item-move-${i + 1}`}
            />
            <Button
              size="xs"
              variant="ghost"
              icon={MapPin}
              className="min-h-6 min-w-6"
              aria-expanded={details}
              onClick={() => setDetails((v) => !v)}
              aria-label={t('p8.builder.detailsOf', { name })}
              data-testid={`p8-item-details-${i + 1}`}
            />
            <Button size="xs" variant="ghost" icon={Trash2} className="min-h-6 min-w-6" onClick={onRemove} aria-label={t('p8.builder.removeOf', { name })} data-testid={`p8-item-remove-${i + 1}`} />
          </span>
        )}
      </div>
      {details && canEdit && (
        <div className="mt-2 grid gap-2 pl-16 sm:grid-cols-2" data-testid="p8-item-form">
          <Field label={t('p8.item.timeFrom')}>
            <Input type="time" inputSize="sm" value={d.timeFrom ?? ''} onChange={(e) => onChange({ timeFrom: e.target.value || null })} />
          </Field>
          <Field label={t('p8.item.timeTo')}>
            <Input type="time" inputSize="sm" value={d.timeTo ?? ''} onChange={(e) => onChange({ timeTo: e.target.value || null })} />
          </Field>
          <MasterSelect listKey="visit_purpose" label={t('p8.item.purpose')} value={d.purposeCode} onChange={(v) => onChange({ purposeCode: v })} />
          <MasterSelect listKey="priority" label={t('p8.item.priority')} value={d.priorityCode} onChange={(v) => onChange({ priorityCode: v })} />
          <Field label={t('p8.item.outcome')} className="sm:col-span-2">
            <Input inputSize="sm" value={d.expectedOutcome ?? ''} maxLength={300} onChange={(e) => onChange({ expectedOutcome: e.target.value || null })} />
          </Field>
        </div>
      )}
      {moving && <MoveDialog name={name} pos={i} n={n} date={d.date} days={days} onClose={() => setMoving(false)} onMove={(to) => onMove(i, to)} onMoveDay={onMoveDay} />}
    </li>
  );
}

/** Keyboard alternative to dragging: a position in the day, or another day. */
function MoveDialog({
  name,
  pos,
  n,
  date,
  days,
  onClose,
  onMove,
  onMoveDay,
}: {
  name: string;
  pos: number;
  n: number;
  date: string;
  days: string[];
  onClose: () => void;
  onMove: (to: number) => void;
  onMoveDay: (d: string) => void;
}) {
  const fmt = usePlanFormat();
  const [to, setTo] = useState<number | null>(pos + 1);
  const [toDay, setToDay] = useState(date);
  const posOk = to !== null && Number.isInteger(to) && to >= 1 && to <= n;
  const apply = () => {
    if (toDay !== date) onMoveDay(toDay);
    else if (posOk) onMove(to! - 1);
    onClose();
  };
  return (
    <Dialog
      open
      size="sm"
      onClose={onClose}
      title={t('p8.builder.moveOf', { name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={toDay === date && !posOk} onClick={apply} data-testid="p8-move-apply">
            {t('p8.builder.moveApply')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="p8-move-dialog">
        <Field label={t('p8.builder.moveDay')}>
          <Select value={toDay} onChange={setToDay} options={days.map((d) => ({ value: d, label: `${weekdayOf(d)} ${fmt.date(d)}` }))} data-testid="p8-move-day" />
        </Field>
        {toDay === date && (
          <Field label={t('p8.builder.movePos', { n })} error={to !== null && !posOk ? t('p8.builder.moveRange', { n }) : null}>
            <NumberInput value={to} min={1} max={n} onChange={setTo} invalid={to !== null && !posOk} aria-label={t('p8.builder.movePos', { n })} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function AddCommitment({ day, onAdd }: { day: string; onAdd: (title: string) => void }) {
  const fmt = usePlanFormat();
  const [title, setTitle] = useState('');
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        onAdd(title.trim());
        setTitle('');
      }}
    >
      <Field label={t('p8.builder.commitment', { day: fmt.date(day) })} className="min-w-64 flex-1">
        <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-testid="p8-commitment-title" />
      </Field>
      <Button type="submit" icon={Plus} disabled={!title.trim()} data-testid="p8-commitment-add">
        {t('p8.builder.addCommitment')}
      </Button>
    </form>
  );
}

function DayMap({ items, extra = [], lasso = [], onMapClick }: { items: Draft[]; extra?: MapMarker[]; lasso?: LatLng[]; onMapClick?: (p: LatLng) => void }) {
  const markers: MapMarker[] = [
    ...items.flatMap((d, i) => (d.lat !== null && d.lng !== null ? [{ id: d.key, pos: { lat: d.lat, lng: d.lng }, kind: 'stop' as const, text: String(i + 1), title: lineName(d) }] : [])),
    ...extra,
  ];
  const stops = markers.filter((m) => m.kind === 'stop');
  return (
    <Card padded={false} data-testid="p8-builder-map">
      <SimulatedMap
        markers={markers}
        paths={stops.length > 1 ? [{ id: 'route', points: stops.map((m) => m.pos), color: MAP_COLORS.route }] : []}
        polygons={lasso.length > 1 ? [{ id: 'lasso', points: lasso, color: MAP_COLORS.draft, dotted: true }] : []}
        height={320}
        seed="plan"
        onMapClick={onMapClick}
        legend={
          <MapLegend
            items={[
              { key: 'stop', label: t('p8.map.stop'), color: MAP_COLORS.route, shape: 'stop' },
              { key: 'cand', label: t('p8.map.candidate'), color: MAP_COLORS.customer, shape: 'dot' },
              ...(lasso.length ? [{ key: 'lasso', label: t('p8.map.area'), color: MAP_COLORS.draft, shape: 'dotted' as const }] : []),
            ]}
          />
        }
      />
    </Card>
  );
}

/** Candidate {customers} (§11.2): filters (the keyboard alternative to the lasso), search, area drawn on the map. */
function Candidates({ plan, day, dayItems, allowDup, onAdd }: { plan: PlanDetailWeb; day: string; dayItems: Draft[]; allowDup: boolean; onAdd: (c: Candidate[]) => void }) {
  const term = useTerm();
  const fmt = usePlanFormat();
  const [f, setF] = useState<{ territory: { id: string | null; name: string | null }; category: string | null; cls: string | null; beat: string; due: boolean }>({
    territory: { id: null, name: null },
    category: null,
    cls: null,
    beat: '',
    due: false,
  });
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const [drawing, setDrawing] = useState(false);
  const [points, setPoints] = useState<LatLng[]>([]);
  const [area, setArea] = useState<[number, number][] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const beats = useAsync(() => beatsApi.list({ active: 'true', pageSize: 100 }), []);
  const query: CandidateQuery = {
    date: day,
    territoryNodeId: f.territory.id ?? undefined,
    category: f.category ?? undefined,
    customerClass: f.cls ?? undefined,
    beatId: f.beat || undefined,
    dueOnly: f.due || undefined,
    q: dq || undefined,
    // The server closes the ring itself (3–200 points).
    polygon: area ? area.slice(0, -1) : undefined,
    pageSize: 25,
  };
  const list = usePaged((pg) => plansApi.candidates(plan.id, { ...query, page: pg }), [plan.id, JSON.stringify(query)]);
  const inDay = new Set(dayItems.map((d) => d.customerId));
  const rows = list.data?.rows ?? [];
  const pickedRows = rows.filter((r) => picked.has(r.customerId));
  const extra: MapMarker[] = rows.flatMap((c) =>
    c.lat !== null && c.lng !== null && !inDay.has(c.customerId)
      ? [
          {
            id: `c-${c.customerId}`,
            pos: { lat: c.lat, lng: c.lng },
            kind: 'customer' as const,
            color: MAP_COLORS.customer,
            title: c.name,
            selected: picked.has(c.customerId),
            onClick: () => toggle(c.customerId),
          },
        ]
      : [],
  );
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const finishArea = () => {
    setArea(lassoRing(points));
    setDrawing(false);
  };
  return (
    <>
      <DayMap
        items={dayItems}
        extra={extra}
        lasso={drawing ? points : area ? area.map(([lng, lat]) => ({ lat, lng })) : []}
        onMapClick={drawing ? (pt) => setPoints((l) => (l.length < 200 ? [...l, pt] : l)) : undefined}
      />
      <Card data-testid="p8-candidates">
        <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.cand.title')}</h2>
        <div className="mb-2 flex flex-wrap gap-2" data-testid="p8-lasso">
          {!drawing ? (
            <Button
              size="sm"
              icon={MapPin}
              onClick={() => {
                setPoints([]);
                setDrawing(true);
              }}
              data-testid="p8-lasso-start"
            >
              {t('p8.cand.drawArea')}
            </Button>
          ) : (
            <>
              <span className="self-center text-xs text-ink-3" role="status">
                {t('p8.cand.drawing', { n: points.length })}
              </span>
              <Button size="sm" variant="primary" disabled={points.length < 3} onClick={finishArea} data-testid="p8-lasso-finish">
                {t('p8.cand.useArea')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDrawing(false)}>
                {t('common.cancel')}
              </Button>
            </>
          )}
          {area && !drawing && (
            <Button size="sm" variant="ghost" icon={X} onClick={() => setArea(null)} data-testid="p8-lasso-clear">
              {t('p8.cand.clearArea')}
            </Button>
          )}
        </div>
        <p className="mb-2 text-xs text-ink-3">{t('p8.cand.filterHint')}</p>
        <div className="grid gap-2">
          <SearchInput value={q} onChange={setQ} placeholder={t('p8.cand.search')} />
          <TerritorySelect label={term.territory} value={f.territory.id} name={f.territory.name} onChange={(id, name) => setF({ ...f, territory: { id, name } })} testId="p8-cand-territory" />
          <div className="grid gap-2 sm:grid-cols-2">
            <MasterSelect
              listKey="customer_category"
              label={t('p8.cand.category')}
              value={f.category}
              onChange={(v) => setF({ ...f, category: v })}
              placeholder={t('p8.any')}
              testId="p8-cand-category"
            />
            <MasterSelect listKey="customer_class" label={t('p8.cand.class')} value={f.cls} onChange={(v) => setF({ ...f, cls: v })} placeholder={t('p8.any')} testId="p8-cand-class" />
          </div>
          <Field label={term.beat}>
            <Select
              value={f.beat}
              onChange={(v) => setF({ ...f, beat: v })}
              placeholder={t('p8.any')}
              options={(beats.data?.rows ?? []).map((b) => ({ value: b.id, label: b.name }))}
              data-testid="p8-cand-beat"
            />
          </Field>
          <Checkbox checked={f.due} onChange={(v) => setF({ ...f, due: v })} label={t('p8.cand.due')} data-testid="p8-cand-due" />
        </div>
        <div className="mt-3">
          {list.error && !list.data ? (
            <ErrorState error={list.error} onRetry={list.reload} compact />
          ) : !list.data ? (
            <LoadingState />
          ) : rows.length === 0 ? (
            <EmptyState compact title={t('p8.cand.empty')} />
          ) : (
            <>
              <ul className="max-h-96 overflow-y-auto" aria-label={t('p8.cand.title')} data-testid="p8-cand-list">
                {rows.map((c) => (
                  <li key={c.customerId} className="flex items-start gap-2 border-b border-line py-1.5 last:border-0">
                    <Checkbox
                      checked={picked.has(c.customerId)}
                      disabled={inDay.has(c.customerId) && !allowDup}
                      onChange={() => toggle(c.customerId)}
                      aria-label={t('p8.cand.pick', { name: c.name })}
                    />
                    <span className="min-w-0 flex-1 text-[13px]">
                      <span className="font-medium text-ink-1">{c.name}</span>
                      {c.code && <span className="ml-1 font-mono text-[12px] text-ink-3">{c.code}</span>}
                      <span className="ml-1 inline-flex gap-1">
                        {c.due && <Badge tone="amber">{t('p8.cand.dueBadge')}</Badge>}
                        {inDay.has(c.customerId) ? (
                          <Badge tone="blue">{t('p8.cand.inDay')}</Badge>
                        ) : c.plannedDates.length > 0 ? (
                          <Badge tone="neutral">{t('p8.cand.inPlanOn', { days: c.plannedDates.map((d) => fmt.date(d)).join(', ') })}</Badge>
                        ) : null}
                      </span>
                      <span className="block text-xs text-ink-3">
                        {[
                          c.lastVisitDate ? t('p8.cand.last', { date: fmt.date(c.lastVisitDate) }) : t('p8.cand.never'),
                          c.everyNDays ? t('p8.cand.every', { n: c.everyNDays }) : null,
                          c.nextDueDate ? t('p8.cand.nextDue', { date: fmt.date(c.nextDueDate) }) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} className="px-0" />
            </>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={Plus}
            disabled={pickedRows.length === 0}
            onClick={() => {
              onAdd(pickedRows);
              setPicked(new Set());
            }}
            data-testid="p8-cand-add"
          >
            {t('p8.cand.add', { n: pickedRows.length, day: fmt.date(day) })}
          </Button>
          {rows.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(rows.filter((r) => !inDay.has(r.customerId)).map((r) => r.customerId)))} data-testid="p8-cand-all">
              {t('p8.cand.pickAll')}
            </Button>
          )}
        </div>
      </Card>
    </>
  );
}

/** What the draft would look like: counts of the change, and the §11.2 checks (day capacity, duplicates, non-working days). */
export interface DraftCheck {
  added: number;
  removed: number;
  moved: number;
  capacity: { date: string; planned: number; max: number }[];
  duplicates: { date: string; name: string; n: number }[];
  nonWorking: { date: string; reason: string; n: number }[];
  inactive: number;
  /** Capacity / duplicates: the server refuses these writes (400). */
  blocking: boolean;
}
/** Applies the saved plan's §11.2 impact (day capacity and working days) to the draft. */
export function checkDraft(impact: PlanImpact, original: readonly Draft[], items: readonly Draft[], allowDup: boolean): DraftCheck {
  const days = new Map(impact.days.map((d) => [d.date, d]));
  const visits = items.filter((i) => i.itemType === 'VISIT');
  const byDay = new Map<string, Draft[]>();
  for (const i of visits) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  const capacity: DraftCheck['capacity'] = [];
  const duplicates: DraftCheck['duplicates'] = [];
  const nonWorking: DraftCheck['nonWorking'] = [];
  for (const [date, list] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const d = days.get(date);
    if (d?.capacity != null && list.length > d.capacity) capacity.push({ date, planned: list.length, max: d.capacity });
    if (d && !d.working) nonWorking.push({ date, reason: d.reason ?? 'NOT_WORKING_DAY', n: list.length });
    if (!allowDup) {
      const seen = new Map<string, Draft[]>();
      for (const i of list) if (i.customerId) seen.set(i.customerId, [...(seen.get(i.customerId) ?? []), i]);
      for (const l of seen.values()) if (l.length > 1) duplicates.push({ date, name: lineName(l[0]), n: l.length });
    }
  }
  const keep = new Set(items.map((i) => i.id).filter(Boolean));
  const before = new Map(original.filter((o) => o.id).map((o) => [o.id!, o]));
  const inactiveIds = new Set(impact.inactiveCustomers.flatMap((x) => (x.customerId ? [x.customerId] : [])));
  return {
    added: items.filter((i) => !i.id).length,
    removed: original.filter((o) => o.id && !keep.has(o.id)).length,
    moved: items.filter((i) => {
      const o = i.id ? before.get(i.id) : undefined;
      return o && (o.date !== i.date || o.sequence !== i.sequence);
    }).length,
    capacity,
    duplicates,
    nonWorking,
    inactive: items.filter((i) => i.customerId && inactiveIds.has(i.customerId)).length,
    blocking: capacity.length > 0 || duplicates.length > 0,
  };
}

/**
 * What saving / submitting / requesting would do. The §11.2 impact (`GET /admin/plans/:id/impact`) checks the saved
 * plan; the builder applies its day capacity and working days to the draft, so problems show before the write.
 */
function ImpactConfirm({
  plan,
  original,
  items,
  allowDup,
  mode,
  submitLabel,
  onClose,
  onDone,
}: {
  plan: PlanDetailWeb;
  original: readonly Draft[];
  items: readonly Draft[];
  allowDup: boolean;
  mode: 'save' | 'submit' | 'request';
  submitLabel: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const change = useMemo(() => planChange(original, items, true), [original, items]);
  const res = useAsync(() => plansApi.impact(plan.id), []);
  const check = useMemo(() => (res.data ? checkDraft(res.data, original, items, allowDup) : null), [res.data, original, items, allowDup]);
  const title = mode === 'submit' ? submitLabel : mode === 'request' ? t('p8.builder.requestChange') : t('p8.builder.save');
  const blocking = check?.blocking ?? false;
  return (
    <ReasonDialog
      open
      title={title}
      confirmLabel={title}
      reasonLabel={mode === 'submit' ? t('p8.builder.submitNote') : t('p.reason')}
      defaultReason={mode === 'submit' ? t('p8.builder.submitDefault') : mode === 'save' ? t('p8.builder.saveDefault') : ''}
      canConfirm={Boolean(check) && !blocking}
      missing={blocking ? [t('p8.impact.fixFirst')] : undefined}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (mode === 'save') await saveEdit(plan, original, items);
        else if (mode === 'request') await plansApi.requestChange(plan.id, { ...change, version: plan.version, reason });
        else await plansApi.transition(plan.id, { action: 'submit', comment: reason || null, version: plan.version });
        toast.success(mode === 'save' ? t('p8.builder.saved') : mode === 'request' ? t('p8.builder.requested') : t('p8.builder.submitted'));
        onDone();
      }}
    >
      <div data-testid="p8-impact">{res.error && !res.data ? <ErrorState error={res.error} onRetry={res.reload} compact /> : !check ? <LoadingState /> : <ImpactSummary check={check} />}</div>
    </ReasonDialog>
  );
}

export function ImpactSummary({ check }: { check: DraftCheck }) {
  const fmt = usePlanFormat();
  const lines: { tone: 'danger' | 'warning'; text: string; testId: string }[] = [
    ...check.capacity.map((c) => ({ tone: 'danger' as const, text: t('p8.impact.capacity', { day: fmt.date(c.date), n: c.planned, max: c.max }), testId: 'p8-impact-capacity' })),
    ...check.duplicates.map((d) => ({ tone: 'danger' as const, text: t('p8.impact.duplicate', { day: fmt.date(d.date), name: d.name, n: d.n }), testId: 'p8-impact-duplicate' })),
    ...check.nonWorking.map((c) => ({
      tone: 'warning' as const,
      text: t('p8.impact.conflict', { day: fmt.date(c.date), what: codeText('p8.blocked', c.reason), n: c.n }),
      testId: 'p8-impact-conflict',
    })),
    ...(check.inactive ? [{ tone: 'warning' as const, text: t('p8.impact.inactiveN', { n: check.inactive }), testId: 'p8-impact-inactive' }] : []),
  ];
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink-2" data-testid="p8-impact-counts">
        {t('p8.impact.counts', { added: check.added, removed: check.removed, moved: check.moved })}
      </p>
      {lines.length === 0 ? (
        <Callout tone="success">{t('p8.impact.clean')}</Callout>
      ) : (
        <ul className="space-y-1">
          {lines.map((l, i) => (
            <li key={i} className={`flex items-start gap-2 text-[13px] ${l.tone === 'danger' ? 'text-red-700' : 'text-amber-800'}`} data-testid={l.testId}>
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              {l.text}
            </li>
          ))}
        </ul>
      )}
      {check.blocking && (
        <Callout tone="danger" title={t('p8.impact.blocking')}>
          {t('p8.impact.blockingHint')}
        </Callout>
      )}
    </div>
  );
}

function TransitionDialog({
  plan,
  action,
  label,
  reasonRequired,
  onClose,
  onDone,
}: {
  plan: PlanDetailWeb;
  action: string;
  label: string;
  reasonRequired: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  return (
    <ReasonDialog
      open
      title={label}
      confirmLabel={label}
      minReason={reasonRequired ? 1 : 0}
      reasonLabel={t('p8.builder.comment')}
      onClose={onClose}
      onConfirm={async (comment) => {
        await plansApi.transition(plan.id, { action, comment: comment || null, version: plan.version });
        toast.success(t('p8.builder.moved', { action: label }));
        onDone();
      }}
    />
  );
}

/** Copy, template and generation results: what was added, and why the rest was skipped (never silent, §11.2). */
function bulkToast(r: PlanBulkResult, done: string) {
  const why = new Map<string, number>();
  for (const s of r.skipped) why.set(s.reason, (why.get(s.reason) ?? 0) + 1);
  const detail = [...why.entries()].map(([k, n]) => `${codeText('p8.skip', k)} (${n})`).join(', ');
  if (r.skipped.length) toast.warning(t('p8.bulk.result', { done, added: r.added, n: r.skipped.length }), detail);
  else toast.success(t('p8.bulk.resultClean', { done, added: r.added }));
}

function GeneratePlan({ plan, onClose, onDone }: { plan: PlanDetailWeb; onClose: () => void; onDone: () => void }) {
  const key = useAttemptKey();
  return (
    <ActionDialog
      title={t('p8.builder.generate')}
      description={t('p8.gen.hint')}
      confirmLabel={t('p8.builder.generate')}
      onClose={onClose}
      onConfirm={async () => {
        const body = { version: plan.version };
        bulkToast(await plansApi.generate(plan.id, body, key(body)), t('p8.gen.done'));
        onDone();
      }}
    />
  );
}

function ApplyTemplate({ plan, onClose, onDone }: { plan: PlanDetailWeb; onClose: () => void; onDone: () => void }) {
  const res = useAsync(() => templatesApi.list({ ownerUserId: plan.ownerUserId ?? undefined }), []);
  const [id, setId] = useState('');
  const rows = res.data?.rows ?? [];
  return (
    <ActionDialog
      title={t('p8.builder.applyTemplate')}
      description={t('p8.tpl.applyHint')}
      confirmLabel={t('p8.tpl.apply')}
      disabled={!id}
      onClose={onClose}
      onConfirm={async () => {
        bulkToast(await plansApi.applyTemplate(plan.id, { templateId: id, version: plan.version }), t('p8.tpl.applied'));
        onDone();
      }}
    >
      {res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} compact />
      ) : !res.data ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState compact icon={LayoutTemplate} title={t('p8.tpl.empty')} />
      ) : (
        <Field label={t('p8.tpl.template')} required>
          <Select
            value={id}
            onChange={setId}
            placeholder={t('p7.choose')}
            options={rows.map((x) => ({ value: x.id, label: t('p8.tpl.option', { name: labelOf(x.labels, x.name), n: x.itemCount }) }))}
            data-testid="p8-tpl-select"
          />
        </Field>
      )}
    </ActionDialog>
  );
}

function SaveTemplate({ plan, onClose }: { plan: PlanDetailWeb; onClose: () => void }) {
  const [name, setName] = useState('');
  return (
    <ActionDialog
      title={t('p8.builder.saveTemplate')}
      description={t('p8.tpl.saveHint')}
      confirmLabel={t('p8.tpl.save')}
      disabled={!name.trim()}
      onClose={onClose}
      onConfirm={async () => {
        await templatesApi.create({ name: name.trim(), fromPlanId: plan.id, ownerUserId: plan.ownerUserId });
        toast.success(t('p8.tpl.saved'));
        onClose();
      }}
    >
      <Field label={t('p8.tpl.name')} required>
        <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="p8-tpl-name" />
      </Field>
    </ActionDialog>
  );
}

function CopyPlan({ plan, onClose, onDone }: { plan: PlanDetailWeb; onClose: () => void; onDone: () => void }) {
  const fmt = usePlanFormat();
  const res = useAsync(() => plansApi.list({ kind: plan.kind, ownerUserId: plan.ownerUserId ?? undefined, pageSize: 20 }), []);
  const [id, setId] = useState('');
  const options = (res.data?.rows ?? [])
    .filter((r) => r.id !== plan.id && r.itemCount > 0)
    .map((r) => ({ value: r.id, label: t('p8.copy.option', { period: fmt.range(r.periodStart, r.periodEnd), n: r.itemCount }) }));
  return (
    <ActionDialog
      title={t('p8.builder.copy')}
      description={t('p8.copy.hint')}
      confirmLabel={t('p8.copy.apply')}
      disabled={!id}
      onClose={onClose}
      onConfirm={async () => {
        bulkToast(await plansApi.copyFrom(plan.id, { sourcePlanId: id, version: plan.version }), t('p8.copy.done'));
        onDone();
      }}
    >
      {res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} compact />
      ) : !res.data ? (
        <LoadingState />
      ) : options.length === 0 ? (
        <EmptyState compact icon={Copy} title={t('p8.copy.empty')} />
      ) : (
        <Field label={t('p8.copy.source')} required>
          <Select value={id} onChange={setId} placeholder={t('p7.choose')} options={options} data-testid="p8-copy-select" />
        </Field>
      )}
    </ActionDialog>
  );
}

const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
const isoWeekday = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const weekdayName = (n: number | null | undefined) => (n ? t(`p7.day.${WEEKDAYS[n - 1]}` as MessageKey) : '—');
/** §11.2 recurrences: one {customer}, one pattern; generation adds them to the person's weekly plans. */
function Recurrences({ plan, day, dayItems, onClose }: { plan: PlanDetailWeb; day: string; dayItems: Draft[]; onClose: () => void }) {
  const owner = plan.ownerUserId ?? '';
  const res = useAsync(() => recurrencesApi.list({ ownerUserId: owner }), [owner]);
  const [adding, setAdding] = useState(false);
  const [act, setAct] = useState<{ r: Recurrence; kind: 'toggle' | 'remove' } | null>(null);
  const rows = res.data?.rows ?? [];
  const customers = [...new Map(dayItems.flatMap((d) => (d.customerId ? [[d.customerId, lineName(d)] as const] : []))).entries()];
  return (
    <Drawer open onClose={onClose} title={t('p8.builder.recurrences')} description={t('p8.rec.hint')} width="lg">
      <div data-testid="p8-recurrences">
        {res.error ? (
          <ErrorState error={res.error} onRetry={res.reload} compact />
        ) : !res.data ? (
          <LoadingState />
        ) : rows.length === 0 ? (
          <EmptyState compact icon={Repeat} title={t('p8.rec.empty')} />
        ) : (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-line p-2 text-[13px]" data-testid="p8-rec-row">
                <div className="flex items-center gap-2">
                  <span className="mr-auto font-medium text-ink-1">{r.customerName ?? r.customerId}</span>
                  <Badge tone={r.active ? 'green' : 'neutral'}>{r.active ? t('p8.rec.active') : t('p8.rec.paused')}</Badge>
                  <Button size="xs" onClick={() => setAct({ r, kind: 'toggle' })}>
                    {r.active ? t('p8.rec.pause') : t('p8.rec.resume')}
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setAct({ r, kind: 'remove' })} aria-label={t('p8.rec.removeOf', { name: r.customerName ?? '' })}>
                    {t('p8.rec.remove')}
                  </Button>
                </div>
                <p className="text-ink-3">{t(`p8.rec.kind.${r.pattern}` as MessageKey, { days: weekdayName(r.weekday), n: r.intervalWeeks ?? 2, day: r.dayOfMonth ?? '' })}</p>
              </li>
            ))}
          </ul>
        )}
        <Button className="mt-3" icon={Plus} disabled={customers.length === 0} onClick={() => setAdding(true)} data-testid="p8-rec-new">
          {t('p8.rec.new')}
        </Button>
        {customers.length === 0 && <p className="mt-1 text-xs text-ink-3">{t('p8.rec.needItems')}</p>}
      </div>
      {adding && <NewRecurrence owner={owner} start={day < plan.periodStart ? plan.periodStart : day} customers={customers} onClose={() => setAdding(false)} onDone={res.reload} />}
      {act && (
        <ActionDialog
          title={act.kind === 'remove' ? t('p8.rec.remove') : act.r.active ? t('p8.rec.pause') : t('p8.rec.resume')}
          description={act.r.customerName ?? undefined}
          tone={act.kind === 'remove' ? 'danger' : 'primary'}
          confirmLabel={act.kind === 'remove' ? t('p8.rec.remove') : act.r.active ? t('p8.rec.pause') : t('p8.rec.resume')}
          onClose={() => setAct(null)}
          onConfirm={async () => {
            if (act.kind === 'remove') await recurrencesApi.remove(act.r.id, act.r.version);
            else await recurrencesApi.update(act.r.id, { active: !act.r.active, version: act.r.version });
            setAct(null);
            res.reload();
          }}
        />
      )}
    </Drawer>
  );
}

function NewRecurrence({ owner, start, customers, onClose, onDone }: { owner: string; start: string; customers: (readonly [string, string])[]; onClose: () => void; onDone: () => void }) {
  const [customerId, setCustomerId] = useState(customers[0]?.[0] ?? '');
  const [pattern, setPattern] = useState<RecurrenceKind>('WEEKLY');
  const [weekday, setWeekday] = useState(String(isoWeekday(start)));
  const [interval, setInterval] = useState<number | null>(2);
  const [dom, setDom] = useState<number | null>(Number(start.slice(8)));
  const ok = Boolean(customerId) && (pattern !== 'EVERY_N_WEEKS' || Boolean(interval && interval >= 2 && interval <= 8)) && (pattern !== 'MONTHLY_DAY' || Boolean(dom && dom >= 1 && dom <= 31));
  return (
    <ActionDialog
      title={t('p8.rec.new')}
      description={t('p8.rec.newHint')}
      confirmLabel={t('p8.rec.create')}
      disabled={!ok}
      onClose={onClose}
      onConfirm={async () => {
        await recurrencesApi.create({
          ownerUserId: owner,
          customerId,
          pattern,
          weekday: pattern === 'MONTHLY_DAY' ? null : Number(weekday),
          intervalWeeks: pattern === 'EVERY_N_WEEKS' ? interval : null,
          dayOfMonth: pattern === 'MONTHLY_DAY' ? dom : null,
          startDate: start,
        });
        toast.success(t('p8.rec.created'));
        onDone();
        onClose();
      }}
    >
      <div className="space-y-3" data-testid="p8-rec-form">
        <Field label={t('p8.rec.customer')} required>
          <Select value={customerId} onChange={setCustomerId} options={customers.map(([id, name]) => ({ value: id, label: name }))} data-testid="p8-rec-customer" />
        </Field>
        <Field label={t('p8.rec.pattern')}>
          <Select
            value={pattern}
            onChange={(v) => setPattern(v as RecurrenceKind)}
            options={(['WEEKLY', 'EVERY_N_WEEKS', 'MONTHLY_DAY'] as const).map((k) => ({ value: k, label: t(`p8.rec.pattern.${k}` as MessageKey) }))}
            data-testid="p8-rec-pattern"
          />
        </Field>
        {pattern !== 'MONTHLY_DAY' && (
          <Field label={t('p8.rec.weekday')}>
            <Select value={weekday} onChange={setWeekday} options={WEEKDAYS.map((d, i) => ({ value: String(i + 1), label: t(`p7.day.${d}` as MessageKey) }))} data-testid="p8-rec-weekday" />
          </Field>
        )}
        {pattern === 'EVERY_N_WEEKS' && (
          <Field label={t('p8.rec.interval')}>
            <NumberInput value={interval} min={2} max={8} onChange={setInterval} aria-label={t('p8.rec.interval')} />
          </Field>
        )}
        {pattern === 'MONTHLY_DAY' && (
          <Field label={t('p8.rec.dayOfMonth')} hint={t('p8.rec.dayOfMonthHint')}>
            <NumberInput value={dom} min={1} max={31} onChange={setDom} aria-label={t('p8.rec.dayOfMonth')} />
          </Field>
        )}
      </div>
    </ActionDialog>
  );
}

function Versions({ plan, onClose }: { plan: PlanDetailWeb; onClose: () => void }) {
  const fmt = usePlanFormat();
  const res = useAsync(() => plansApi.versions(plan.id), [plan.id]);
  let body: ReactNode;
  if (res.error) body = <ErrorState error={res.error} onRetry={res.reload} compact />;
  else if (!res.data) body = <LoadingState />;
  else if (res.data.length === 0) body = <EmptyState compact title={t('p8.versions.empty')} />;
  else
    body = (
      <Timeline
        items={res.data.map((v) => ({
          id: String(v.version) + v.at,
          title: `${codeText('p8.versionAction', v.action)} · ${t('p8.versions.n', { v: v.version })}`,
          meta: `${fmt.dateTime(v.at)} · ${v.actorName ?? '—'} · ${t('p8.versions.items', { n: v.itemCount })}`,
          body: v.reason ?? undefined,
        }))}
      />
    );
  return (
    <Drawer open onClose={onClose} title={t('p8.builder.versions')} width="md">
      <div data-testid="p8-versions">{body}</div>
    </Drawer>
  );
}
