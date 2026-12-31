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
import { planWarningLines } from './LoadWarnings';
import { Link, useParams } from 'react-router';
import { ORG_P8, useP8Paths } from './paths';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  CalendarDays,
  Copy,
  GitPullRequest,
  GripVertical,
  History,
  LayoutTemplate,
  ListOrdered,
  MapPin,
  MoreHorizontal,
  Plus,
  Repeat,
  Route,
  Save,
  Send,
  SlidersHorizontal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { hasMessage, t, tn, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync, useAsyncFor } from '@/auth/hooks';
import { Badge, Button, Callout, Card, Checkbox, Dialog, Drawer, EmptyState, Field, Input, Menu, NumberInput, PageHeader, SearchInput, Select, Timeline } from '@/components/ui';
import { MAP_COLORS, MapLegend, SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';
import { LoadingState, Pager, ReasonDialog, useAttemptKey, useDebounced, usePaged } from '@/features/platform/ui';
import { ErrorState } from './states';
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
  waitsOnPlan,
  madeByOwner,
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
import { ActionDialog, categoryOf, codeText, OwnPlanBadge, SourceBadge, StateBadge, usePlanFormat, usePlanStates, useP8, weekdayOf } from './ui';
import { impactPolicyOf, savePlanEdit, type PlanEditBody } from './adapters';
import { CLOSED_LOCK_REASONS, countsAsLoad, isFinishedCategory } from './policy';
import { orgDayOf } from '@/lib/time';
import { useMyId } from './who';
import { DecisionDialog } from './decide';
import { MonthlyCommitments } from './MonthlyCommitments';
import { isMovable, PlannedMoveDialog, usePendingMoves } from './PlannedMove';
import { WaitingCallout } from './WaitingWork';

/** One plan line being edited (the server's item + a stable local key). */
export type Draft = {
  key: string;
  id?: string;
  itemType: ItemType;
  customerId: string | null;
  title: string | null;
  date: string;
  /** false: the server item has no day (a monthly commitment for the whole period); `date` is then the period start. */
  hasDate: boolean;
  endDate: string | null;
  /** COMMITMENT: master target_type code + value; `targetRef` = the target / share it is for (optional). */
  metricCode: string | null;
  value: number | null;
  targetRef: string | null;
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
  /** Phase 10 §11.4: the issue a generated visit came from (source ISSUE). */
  originIssueId?: string | null;
};
const fromItem = (i: PlanItem, fallbackDate: string): Draft => ({
  key: i.id,
  id: i.id,
  itemType: i.itemType,
  customerId: i.customerId,
  title: i.title,
  date: i.date ?? fallbackDate,
  hasDate: i.date !== null,
  endDate: i.endDate,
  metricCode: i.metricCode,
  value: i.value,
  targetRef: i.targetRef,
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
  originIssueId: i.originIssueId ?? null,
});
const FIELDS = ['customerId', 'beatId', 'date', 'endDate', 'timeFrom', 'timeTo', 'purposeCode', 'priorityCode', 'expectedOutcome', 'title', 'metricCode', 'value', 'targetRef'] as const;
const toInput = (d: Draft): PlanItemInput => ({
  itemType: d.itemType,
  customerId: d.customerId,
  beatId: d.beatId,
  title: d.title,
  date: d.hasDate ? d.date : null,
  // Commitment / activity fields only when set (visit payloads stay as they were).
  ...(d.endDate !== null ? { endDate: d.endDate } : {}),
  ...(d.metricCode !== null ? { metricCode: d.metricCode } : {}),
  ...(d.value !== null ? { value: d.value } : {}),
  ...(d.targetRef !== null ? { targetRef: d.targetRef } : {}),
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
 * A direct edit as one §11.9 transactional write (code review H4): items to remove, patches of kept items (a move
 * carries its new day), new items, and the full visit order of every changed day (`sequences`: kept ids and
 * `add:<index>` for new items), plus the reason typed in the dialog.
 */
export function editBodyOf(version: number, original: readonly Draft[], items: readonly Draft[], reason: string): PlanEditBody {
  const change = planChange(original, items, false);
  const newIndex = new Map(items.filter((d) => !d.id).map((d, i) => [d.key, i]));
  const sequences = reorderedDays(original, items)
    .map((date) => ({ date, itemIds: items.filter((x) => x.date === date && x.itemType === 'VISIT').map((x) => x.id ?? `add:${newIndex.get(x.key)}`) }))
    .filter((d) => d.itemIds.length > 0);
  // New items get their place from `sequences`, not from a provisional number.
  const add = change.add.map((x) => {
    const { sequence: _s, ...rest } = x as PlanItemInput & { sequence?: number };
    void _s;
    return rest as PlanItemInput;
  });
  return { version, reason, remove: change.remove, update: change.update, add, sequences };
}
/**
 * The reason of the rejection that put the plan in its current state (code review H3): only while the plan is in a
 * CANCELLED-category state, and only a REJECT among the newest versions that share the current status.
 */
/** Reasons the system gives when it closes an own daily plan by itself (§11.9.6 / §11.9.7). */
export const SYSTEM_CANCEL_REASONS = ['WEEK_PLAN_COVERS', 'NON_WORKING_DAY', 'NO_VALID_ITEMS', 'DAY_PASSED'] as const;
export type SystemCancelReason = (typeof SYSTEM_CANCEL_REASONS)[number];
/**
 * The system closed the plan (newest version with the current status: CANCEL without an actor, one of the system
 * reasons): which reason, else null.
 */
export function systemCancelOf(plan: Pick<PlanDetailWeb, 'status' | 'statusCategory' | 'versions'>): SystemCancelReason | null {
  if (plan.statusCategory !== 'CANCELLED') return null;
  const v = [...plan.versions].sort((a, b) => b.version - a.version)[0];
  if (!v || v.status !== plan.status || v.action !== 'CANCEL' || v.actorUserId) return null;
  return (SYSTEM_CANCEL_REASONS as readonly string[]).includes(v.reason ?? '') ? (v.reason as SystemCancelReason) : null;
}
/** §11.9.6: closed because its day passed before a decision. */
export const expiredOf = (plan: Pick<PlanDetailWeb, 'status' | 'statusCategory' | 'versions'>) => systemCancelOf(plan) === 'DAY_PASSED';
/** §11.9.7 ITEMS_LEFT_OUT: published by the system with customers that were no longer available left out. */
export function itemsLeftOutOf(plan: Pick<PlanDetailWeb, 'publishedAt' | 'versions'>): boolean {
  return !!plan.publishedAt && plan.versions.some((v) => v.action === 'PUBLISH' && v.reason === 'ITEMS_LEFT_OUT');
}
/**
 * The reason of a plan version as words. A known code (DAY_PASSED, WEEK_PLAN_COVERS, AUTO_APPROVED, …) reads as its
 * sentence; any other reason of a SYSTEM entry (no actor) is a code we do not know yet and reads as a general
 * sentence, never as the code; a reason a person wrote is shown as written.
 */
export function versionReasonText(reason: string | null, entry?: { actorUserId?: string | null; action?: string }): string | undefined {
  if (!reason) return undefined;
  const key = `p10.planReason.${reason}`;
  if (hasMessage(key)) return t(key as MessageKey);
  const system = entry !== undefined && !entry.actorUserId;
  if (!system) return reason;
  return entry.action === 'CANCEL' ? t('p10.planReason.systemClosed') : t('p10.planReason.systemOther');
}
export function rejectionOf(plan: Pick<PlanDetailWeb, 'status' | 'statusCategory' | 'versions'>): string | null {
  if (plan.statusCategory !== 'CANCELLED') return null;
  for (const v of [...plan.versions].sort((a, b) => b.version - a.version)) {
    if (v.status !== plan.status) return null;
    if (v.action === 'REJECT') return v.reason ?? null;
  }
  return null;
}
/** The day the builder opens on (UI review M6): today inside the period, else the first later day with work, else the first day with work, else the first day. */
export function openingDay(days: readonly string[], items: readonly { date: string }[], today: string): string {
  if (days.includes(today)) return today;
  const busy = new Set(items.map((i) => i.date));
  return days.find((d) => d >= today && busy.has(d)) ?? days.find((d) => busy.has(d)) ?? days[0];
}

export default function PlanBuilderPage() {
  const paths = useP8Paths();
  const { planId = '' } = useParams();
  const p = useP8();
  const res = useAsyncFor(planId, p.planView ? () => plansApi.get(planId) : null, [planId, p.planView]);
  const term = useTerm();
  // The day being looked at survives a reload after a save / move (the workspace is keyed by version).
  const [kept, setKept] = useState<{ planId: string; day: string } | null>(null);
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
  return (
    <Builder
      key={`${res.data.id}:${res.data.version}`}
      plan={res.data}
      reload={res.reload}
      keptDay={kept?.planId === res.data.id ? kept.day : null}
      onDay={(day) => setKept({ planId: res.data!.id, day })}
    />
  );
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
  | { action: string; label: string; reasonRequired: boolean; danger: boolean }
  | { decide: 'APPROVE' | 'REJECT' }
  | { move: PlanItem[] | null };

function Builder({ plan, reload, keptDay = null, onDay }: { plan: PlanDetailWeb; reload: () => void; keptDay?: string | null; onDay?: (day: string) => void }) {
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
  const today = orgDayOf();
  const [day, setDayState] = useState(() => (keptDay && days.includes(keptDay) ? keptDay : openingDay(days, original, today)));
  const setDay = (d: string) => {
    setDayState(d);
    onDay?.(d);
  };
  // §11.2 impact of the saved plan: day capacity (policy) and non-working days (weekly off, holiday, absence).
  const impact = useAsync(() => plansApi.impact(plan.id), [plan.id, plan.version]);
  const dayInfo = useMemo(() => new Map((impact.data?.days ?? []).map((d) => [d.date, d])), [impact.data]);
  const canEdit = plan.editable && (p.planEdit || p.planCreate);
  // A finished plan (DONE / CANCELLED category, or locked for good) takes no change request (code review H3).
  const canRequest = !plan.editable && plan.locked && p.changeRequest && !isFinishedCategory(plan.statusCategory) && !CLOSED_LOCK_REASONS.includes(plan.lockedReason ?? '');
  const editing = canEdit || canRequest;
  const maxPerDay = monthly ? null : (dayInfo.get(day)?.capacity ?? null);
  // The organization's duplicate-visit policy as the server sent it (null = unknown: warn, never drop or block).
  const allowDup = impactPolicyOf(impact.data).allowDuplicateVisits;
  const states = usePlanStates();
  const [dialog, setDialog] = useState<BuilderDialog>(null);
  const itemType: ItemType = monthly ? 'COMMITMENT' : 'VISIT';

  const update = (f: (l: Draft[]) => Draft[]) => setItems((l) => renumber(f(l)));
  const dayItems = items.filter((i) => i.date === day);
  const add = (lines: Omit<Draft, 'key' | 'sequence'>[]) => {
    // Only the server's own "no duplicates" policy keeps a second visit off the day — and says so (code review H2).
    const existing = new Set(items.filter((x) => x.date === day && countsAsLoad(x.state)).map((x) => x.customerId));
    const dup = lines.filter((x) => x.customerId && existing.has(x.customerId));
    const fresh = allowDup === false ? lines.filter((x) => !dup.includes(x)) : lines;
    if (dup.length && allowDup === false) toast.warning(t('p8.builder.dupSkipped', { names: dup.map((x) => lineName(x)).join(', ') }));
    else if (dup.length) toast.info(t('p8.builder.dupAdded', { names: dup.map((x) => lineName(x)).join(', ') }));
    update((l) => [...l, ...fresh.map((x) => ({ ...x, key: `new-${++localSeq}`, sequence: 999 }))].sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence));
  };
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
    hasDate: true,
    endDate: null,
    metricCode: null,
    value: null,
    targetRef: null,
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
    for (const i of items) if (i.itemType !== 'VISIT' || countsAsLoad(i.state)) m.set(i.date, (m.get(i.date) ?? 0) + 1);
    return m;
  }, [items]);
  // Decisions come from the server's `actions[]`, or the approvals engine while it holds the request (code review H3).
  // §11.9.7: the server's `canDecide` (pending approver of the request's current step, or the approve transition);
  // older servers: the plan's actions or the approvals engine as before.
  const canDecide =
    plan.ownerUserId !== me &&
    (plan.canDecide ?? (plan.actions.some((a) => a.action === 'approve' || a.action === 'reject') || (p.planApprove && plan.pendingApproval && Boolean(plan.approvalRequestId))));
  const submit = plan.actions.find((a) => a.action === 'submit');
  const moves = plan.actions.filter((a) => !['submit', 'approve', 'reject'].includes(a.action));
  // Moves into a CANCELLED-category state are destructive: kept apart in an overflow menu, confirmed in a danger dialog.
  const destructive = (to: string) => categoryOf(states, to) === 'CANCELLED';
  const otherActions = moves.filter((a) => !destructive(a.to));
  const dangerActions = moves.filter((a) => destructive(a.to));
  const plannedVisits = items.filter((i) => i.itemType === 'VISIT' && (i.state === 'PLANNED' || i.state === null)).length;
  const who = monthly ? (plan.nodeName ?? '—') : (plan.ownerName ?? '—');
  const subject = `${who} · ${fmt.range(plan.periodStart, plan.periodEnd)}`;
  const rejection = rejectionOf(plan);
  const closedBy = systemCancelOf(plan);
  const pendingChange = plan.changeRequests.find((c) => c.status === 'PENDING') ?? null;
  // §11.9 P8-B4 planned moves: still-PLANNED visits from today on, unless a move of them waits for approval.
  const canMove = p.exceptionAction && !monthly;
  const pendingMoves = usePendingMoves(plan, canMove && p.exceptionView);
  const movable = canMove ? plan.items.filter((x) => isMovable(x, today, pendingMoves, x.id)) : [];
  const movableIds = new Set(movable.map((x) => x.id));

  return (
    <>
      <PageHeader
        icon={Route}
        breadcrumbs={[{ label: term.beatPlans, to: paths.plans }, { label: subject }]}
        title={monthly ? t('p8.builder.titleMonthly', { name: who }) : t('p8.builder.title', { name: who })}
        description={`${codeText('p8.kind', plan.kind)} · ${fmt.range(plan.periodStart, plan.periodEnd)}`}
        badge={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <StateBadge state={planState(plan)} testId="p8-builder-status" />
            {madeByOwner(plan) && <OwnPlanBadge name={who} />}
          </span>
        }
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
                  onClick={() => setDialog({ action: a.action, label: labelOf(a.labels, a.action), reasonRequired: a.reasonRequired, danger: false })}
                  data-testid={`p8-builder-action-${a.action}`}
                >
                  {labelOf(a.labels, a.action)}
                </Button>
              ))}
            {!dirty && movable.length > 0 && (
              <Button size="sm" variant="ghost" icon={ArrowRightLeft} onClick={() => setDialog({ move: null })} data-testid="p8-builder-move-all">
                {t('p8.move.open')}
              </Button>
            )}
            {!dirty && dangerActions.length > 0 && (
              <Menu
                trigger={(props) => (
                  <Button size="sm" variant="ghost" icon={MoreHorizontal} aria-label={t('p8.builder.more')} data-testid="p8-builder-more" {...props}>
                    {t('p8.builder.more')}
                  </Button>
                )}
                items={dangerActions.map((a) => ({
                  label: <span data-testid={`p8-builder-action-${a.action}`}>{labelOf(a.labels, a.action)}</span>,
                  danger: true,
                  onClick: () => setDialog({ action: a.action, label: labelOf(a.labels, a.action), reasonRequired: a.reasonRequired, danger: true }),
                }))}
              />
            )}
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
          <span data-testid="p10-plan-waiting-manager">{t('p10.plan.awaitingManager')}</span>
        </Callout>
      )}
      {madeByOwner(plan) && (
        // §11.9.5 / §11.9.6: an own daily plan is decided in the approvals inbox (or on the plan where the organization
        // has no rule for it); once approved the server publishes it at once (no Publish step); a day that passes
        // without that closes it.
        <Callout
          tone={closedBy ? 'warning' : 'info'}
          className="mb-3"
          title={closedBy ? t(`p10.plan.closed.${closedBy}.title` as MessageKey) : t('p10.plan.ownTitle', { name: who })}
        >
          <span data-testid={closedBy === 'DAY_PASSED' ? 'p10-plan-expired' : closedBy ? 'p10-plan-system-cancelled' : 'p10-plan-own-note'} data-reason={closedBy ?? undefined}>
            {closedBy
              ? t(`p10.plan.closed.${closedBy}` as MessageKey, { name: who })
              : plan.publishedAt
                ? `${t('p10.plan.ownPublished', { name: who, time: fmt.dateTime(plan.publishedAt) })}${itemsLeftOutOf(plan) ? ` ${t('p10.plan.itemsLeftOut')}` : ''}`
                : plan.statusCategory === 'CANCELLED'
                  ? t('p10.plan.ownClosed')
                  : plan.pendingApproval
                    ? canDecide
                      ? t('p10.plan.ownDecideInbox')
                      : t('p10.plan.ownWaitingInbox')
                    : waitsOnPlan(plan)
                      ? canDecide
                        ? t('p10.plan.ownDecide')
                        : t('p10.plan.ownWaiting')
                      : t('p10.plan.ownAfterApproval')}
          </span>
        </Callout>
      )}
      {pendingChange && (
        <Callout tone="info" className="mb-3" title={t('p8.builder.changePending')}>
          <span data-testid="p8-builder-change-pending">{pendingChange.reason}</span>
        </Callout>
      )}
      {!monthly && <WaitingCallout plan={plan} />}
      {plan.kind === 'WEEK' && canEdit && items.length === 0 && impact.data && <BeatGapsCallout gaps={impact.data.beatGaps} total={impact.data.beatGapsTotal} />}
      {pendingMoves.size > 0 && (
        <Callout tone="info" className="mb-3">
          <span data-testid="p8-builder-moves-pending">{tn('p8.move.pendingN', pendingMoves.size)}</span>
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
      {monthly ? (
        <MonthlyCommitments
          plan={plan}
          lines={items}
          editing={editing}
          onAdd={(line) => add([{ ...blank, ...line, customerId: null, customerName: null }])}
          onRemove={remove}
          onChange={(key, patch) => update((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)))}
        />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{ announcements, screenReaderInstructions: { draggable: t('p8.builder.dnd.instructions') } }}
        >
          <Card className="mb-4" data-testid="p8-builder-calendar">
            <h2 className="mb-2 text-sm font-semibold text-ink-1">{t('p8.builder.calendar')}</h2>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7" role="group" aria-label={t('p8.builder.calendar')}>
              {days.map((d) => (
                <DayCell key={d} date={d} count={counts.get(d) ?? 0} max={dayInfo.get(d)?.capacity ?? null} blocked={blocked(d)} selected={d === day} past={d < today} onSelect={() => setDay(d)} />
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
                    {day < today && (
                      <Badge tone="neutral" className="ml-2 align-middle" data-testid="p8-day-past">
                        {t('p8.builder.past')}
                      </Badge>
                    )}
                  </h2>
                  {maxPerDay !== null && <Badge tone={(counts.get(day) ?? 0) > maxPerDay ? 'red' : 'neutral'}>{t('p8.builder.capacity', { n: counts.get(day) ?? 0, max: maxPerDay })}</Badge>}
                </div>
                {blocked(day) && (
                  <Callout tone="warning" className="mb-2">
                    {t('p8.builder.blockedDay', { what: codeText('p8.blocked', blocked(day)!.kind), label: blocked(day)!.label ?? '' })}
                  </Callout>
                )}
                {dayItems.length === 0 ? (
                  <EmptyState compact icon={CalendarDays} title={t('p8.builder.dayEmpty')} description={editing ? t('p8.builder.dayEmptyHint') : undefined} />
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
                          movePending={Boolean(d.id && pendingMoves.has(d.id))}
                          onPlannedMove={!dirty && d.id && movableIds.has(d.id) ? () => setDialog({ move: plan.items.filter((x) => x.id === d.id) }) : undefined}
                          onMove={reorder}
                          onRemove={() => remove(d.key)}
                          onMoveDay={(to) => moveToDay(d.key, to)}
                          onChange={(patch) => update((l) => l.map((x) => (x.key === d.key ? { ...x, ...patch } : x)))}
                        />
                      ))}
                    </ol>
                  </SortableContext>
                )}
              </Card>
            </div>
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
          </div>
        </DndContext>
      )}
      {guard}
      {(dialog === 'save' || dialog === 'submit' || dialog === 'request') && (
        <ImpactConfirm
          plan={plan}
          original={original}
          items={items}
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
          danger={dialog.danger}
          impact={dialog.danger ? tn('p8.builder.cancelImpact', plannedVisits) : null}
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
      {dialog && typeof dialog === 'object' && 'move' in dialog && <PlannedMoveDialog plan={plan} items={dialog.move} onClose={() => setDialog(null)} onDone={reload} />}
    </>
  );
}

function DayCell({
  date,
  count,
  max,
  blocked,
  selected,
  past,
  onSelect,
}: {
  date: string;
  count: number;
  max: number | null;
  blocked: { kind: string; label: string | null } | null;
  selected: boolean;
  past: boolean;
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
      data-past={past || undefined}
      aria-label={past ? `${weekdayOf(date)} ${fmt.date(date)} · ${t('p8.builder.past')}` : undefined}
      className={`flex min-h-16 ${past && !selected ? 'border-dashed' : ''} flex-col items-start rounded-lg border px-2 py-1.5 text-left text-[13px] transition-colors ${selected ? 'border-brand-600 bg-mint ring-1 ring-brand-600' : 'border-line bg-surface hover:bg-mint'} ${blocked ? 'bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,var(--color-slate-100,#eef2f6)_6px,var(--color-slate-100,#eef2f6)_12px)]' : ''} ${isOver ? 'ring-2 ring-brand-500' : ''}`}
    >
      <span className="font-medium text-ink-1">
        {weekdayOf(date)} {fmt.date(date)}
      </span>
      <span className={over ? 'font-semibold text-red-700' : 'text-ink-3'}>{max === null ? t('p8.builder.countOnly', { n: count }) : t('p8.builder.capacity', { n: count, max })}</span>
      {blocked && <span className="text-xs text-amber-800">{blocked.label ?? codeText('p8.blocked', blocked.kind)}</span>}
      {past && <span className="text-xs text-ink-3">{t('p8.builder.past')}</span>}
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
  movePending = false,
  onPlannedMove,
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
  /** A planned move of this {visit} waits for approval (§11.9 P8-B4). */
  movePending?: boolean;
  /** Reassign / reschedule this saved, still-planned {visit} (exception.record.action). */
  onPlannedMove?: () => void;
  onMove: (from: number, to: number) => void;
  onRemove: () => void;
  onMoveDay: (to: string) => void;
  onChange: (patch: Partial<Draft>) => void;
}) {
  const fmt = usePlanFormat();
  const paths = useP8Paths();
  const perms = useP8();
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
          {d.customerCode && <span className="ml-2 font-mono text-[12px] whitespace-nowrap text-ink-3">{d.customerCode}</span>}
          <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
            {/* UI review L9: "From issue" opens the issue where the portal has an issue screen and the person may see it. */}
            {d.source === 'ISSUE' && d.originIssueId && perms.issueView && paths.issue(d.originIssueId) !== paths.plans ? (
              <Link to={paths.issue(d.originIssueId)} className="rounded focus-visible:outline-2 focus-visible:outline-brand-600" data-testid="p10-item-issue-link" aria-label={t('p10.plan.openIssue')}>
                <SourceBadge source={d.source} />
              </Link>
            ) : (
              <SourceBadge source={d.source} />
            )}
            {d.carryCount > 0 && <Badge tone="amber">{t('p8.builder.carried', { n: d.carryCount })}</Badge>}
            {d.priorityCode && <Badge tone="neutral">{priority.label(d.priorityCode)}</Badge>}
            {movePending && (
              <span data-testid="p8-item-move-pending">
                <Badge tone="amber">{t('p8.move.pending')}</Badge>
              </span>
            )}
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
        {onPlannedMove && (
          <Button
            size="xs"
            variant="ghost"
            icon={ArrowRightLeft}
            className="min-h-6 min-w-6"
            onClick={onPlannedMove}
            aria-label={t('p8.move.openOf', { name })}
            data-testid={`p8-item-planned-move-${i + 1}`}
          />
        )}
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
              icon={SlidersHorizontal}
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
function Candidates({ plan, day, dayItems, allowDup, onAdd }: { plan: PlanDetailWeb; day: string; dayItems: Draft[]; allowDup: boolean | null; onAdd: (c: Candidate[]) => void }) {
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
  // Searchable beat filter (code review L2): the first 50 matches of what is typed, never a silent cap of the whole list.
  const [beatQ, setBeatQ] = useState('');
  const dBeatQ = useDebounced(beatQ.trim(), 250);
  const [beatName, setBeatName] = useState<string | null>(null);
  const beats = useAsync(() => beatsApi.list({ active: 'true', q: dBeatQ || undefined, pageSize: 50 }), [dBeatQ]);
  const beatOptions = (beats.data?.rows ?? []).map((b) => ({ value: b.id, label: b.name }));
  if (f.beat && !beatOptions.some((o) => o.value === f.beat)) beatOptions.unshift({ value: f.beat, label: beatName ?? t('p7.selected') });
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
  const inDay = new Set(dayItems.filter((d) => countsAsLoad(d.state)).map((d) => d.customerId));
  /** Only the server's own "no duplicates" policy keeps a planned {customer} from being picked again. */
  const blockedPick = (id: string) => inDay.has(id) && allowDup === false;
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
            <div className="flex flex-col gap-2 sm:flex-row">
              <SearchInput value={beatQ} onChange={setBeatQ} placeholder={t('p8.cand.searchBeat', { beat: term.beat })} className="sm:w-40" />
              <Select
                value={f.beat}
                onChange={(v) => {
                  setBeatName(beatOptions.find((o) => o.value === v)?.label ?? null);
                  setF({ ...f, beat: v });
                }}
                placeholder={t('p8.any')}
                options={beatOptions}
                aria-label={term.beat}
                data-testid="p8-cand-beat"
              />
            </div>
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
              {/* Scrollable region: focusable so a keyboard user can scroll it (axe scrollable-region-focusable). */}
              <div className="max-h-96 overflow-y-auto" tabIndex={0} role="region" aria-label={t('p8.cand.listRegion')} data-testid="p8-cand-region">
                <ul aria-label={t('p8.cand.title')} data-testid="p8-cand-list">
                  {rows.map((c) => (
                    <li key={c.customerId} className="flex items-start gap-2 border-b border-line py-1.5 last:border-0">
                      <Checkbox checked={picked.has(c.customerId)} disabled={blockedPick(c.customerId)} onChange={() => toggle(c.customerId)} aria-label={t('p8.cand.pick', { name: c.name })} />
                      <span className="min-w-0 flex-1 text-[13px]">
                        <span className="font-medium text-ink-1">{c.name}</span>
                        {c.code && <span className="ml-1 font-mono text-[12px] whitespace-nowrap text-ink-3">{c.code}</span>}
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
              </div>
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
  /**
   * Capacity / duplicates found by this preview. A warning only (code review H1): the preview cannot see everything the
   * server checks, so the server's 400 CAPACITY_EXCEEDED / DUPLICATE_VISIT decides, never this flag.
   */
  serious: boolean;
}
/**
 * Applies the saved plan's §11.2 impact (day capacity and working days) to the draft. Only lines that are load count
 * (new, or PLANNED / EXECUTED / MISSED / PENDING — the server's live states): carried-forward, rescheduled, reassigned
 * and cancelled lines are history. Duplicates are checked unless the server's policy allows them (`allowDup` true).
 */
export function checkDraft(impact: PlanImpact, original: readonly Draft[], items: readonly Draft[], allowDup: boolean | null): DraftCheck {
  const days = new Map(impact.days.map((d) => [d.date, d]));
  const visits = items.filter((i) => i.itemType === 'VISIT' && countsAsLoad(i.state));
  const byDay = new Map<string, Draft[]>();
  for (const i of visits) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  const capacity: DraftCheck['capacity'] = [];
  const duplicates: DraftCheck['duplicates'] = [];
  const nonWorking: DraftCheck['nonWorking'] = [];
  for (const [date, list] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const d = days.get(date);
    if (d?.capacity != null && list.length > d.capacity) capacity.push({ date, planned: list.length, max: d.capacity });
    if (d && !d.working) nonWorking.push({ date, reason: d.reason ?? 'NOT_WORKING_DAY', n: list.length });
    if (allowDup !== true) {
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
    serious: capacity.length > 0 || duplicates.length > 0,
  };
}

/**
 * What saving / submitting / requesting would do. The §11.2 impact (`GET /admin/plans/:id/impact`) checks the saved
 * plan; the builder applies its day capacity and working days to the draft, so likely problems show before the write.
 * The preview warns; the server decides (its refusal shows in the dialog).
 */
function ImpactConfirm({
  plan,
  original,
  items,
  mode,
  submitLabel,
  onClose,
  onDone,
}: {
  plan: PlanDetailWeb;
  original: readonly Draft[];
  items: readonly Draft[];
  mode: 'save' | 'submit' | 'request';
  submitLabel: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const change = useMemo(() => planChange(original, items, true), [original, items]);
  const res = useAsync(() => plansApi.impact(plan.id), []);
  const allowDup = impactPolicyOf(res.data).allowDuplicateVisits;
  const check = useMemo(() => (res.data ? checkDraft(res.data, original, items, allowDup) : null), [res.data, original, items, allowDup]);
  // The server refuses it too (PLAN_EMPTY): a weekly plan without work is not sent for approval.
  const empty = mode === 'submit' && plan.kind === 'WEEK' && items.length === 0;
  const title = mode === 'submit' ? submitLabel : mode === 'request' ? t('p8.builder.requestChange') : t('p8.builder.save');
  const key = useAttemptKey();
  return (
    <ReasonDialog
      open
      title={title}
      confirmLabel={title}
      reasonLabel={mode === 'submit' ? t('p8.builder.submitNote') : t('p.reason')}
      defaultReason={mode === 'submit' ? t('p8.builder.submitDefault') : mode === 'save' ? t('p8.builder.saveDefault') : ''}
      canConfirm={!empty && (Boolean(check) || Boolean(res.error))}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (mode === 'save') {
          // One transaction (§11.9): all of the edit or none of it.
          const body = editBodyOf(plan.version, original, items, reason);
          await savePlanEdit(plan, body, key('plan.edit', plan.id, body));
        } else if (mode === 'request') {
          const b = { ...change, version: plan.version, reason };
          await plansApi.requestChange(plan.id, b, key('plan.requestChange', plan.id, b));
        } else {
          const b = { action: 'submit', comment: reason || null, version: plan.version };
          await plansApi.transition(plan.id, b, key('plan.transition', plan.id, b));
        }
        toast.success(mode === 'save' ? t('p8.builder.saved') : mode === 'request' ? t('p8.builder.requested') : t('p8.builder.submitted'));
        onDone();
      }}
    >
      {empty && (
        <Callout tone="danger" className="mb-3">
          <span data-testid="p8-submit-empty">{t('err.CONFLICT.PLAN_EMPTY')}</span>
        </Callout>
      )}
      <div data-testid="p8-impact">{res.error && !res.data ? <ErrorState error={res.error} onRetry={res.reload} compact /> : !check ? <LoadingState /> : <ImpactSummary check={check} />}</div>
      {res.data && res.data.targetWarnings.length > 0 && <TargetWarnings warnings={res.data.targetWarnings} submitting={mode === 'submit'} />}
    </ReasonDialog>
  );
}

/** §11.10: saved monthly commitments above the node's share of the target (a warning, or a refusal under policy BLOCK). */
function TargetWarnings({ warnings, submitting }: { warnings: PlanImpact['targetWarnings']; submitting: boolean }) {
  const fmt = usePlanFormat();
  const types = useMaster('target_type');
  const blocking = warnings.some((w) => w.blocking);
  return (
    <Callout tone={blocking ? 'danger' : 'warning'} className="mt-2" title={t('p8.commit.overTargetTitle')}>
      <ul className="space-y-0.5" data-testid="p8-impact-target-warnings">
        {warnings.map((w) => {
          const unit = types.metaOf(w.metricCode)?.unit as string | undefined;
          return (
            <li key={w.metricCode}>
              {t('p8.commit.overTargetLine', { metric: types.label(w.metricCode), committed: fmt.unit(w.allocated, unit), target: fmt.unit(w.parentValue, unit), over: fmt.unit(-w.remaining, unit) })}
            </li>
          );
        })}
      </ul>
      {blocking && <p className="mt-1 font-medium">{submitting ? t('p8.commit.overTargetBlocks') : t('p8.commit.overTargetBlocksLater')}</p>}
    </Callout>
  );
}

/** Why the owner's beats filled nothing into an empty weekly plan (impact `beatGaps`), with the way to fix it. */
export function BeatGapsCallout({ gaps, total }: { gaps: PlanImpact['beatGaps']; total?: number | null }) {
  const org = useP8Paths() === ORG_P8;
  if (!gaps.length) return null;
  const more = (total ?? 0) - gaps.length;
  // Without the right to see beats the server sends the reason only, no name.
  const text = (g: (typeof gaps)[number]) => {
    const key = g.beatName || g.code === 'NO_BEATS' ? `p8.gap.${g.code}` : `p8.gap.${g.code}.unnamed`;
    return hasMessage(key) ? t(key as MessageKey, { name: g.beatName ?? '' }) : (g.beatName ?? g.code);
  };
  return (
    <Callout tone="warning" className="mb-3" title={t('p8.gap.title')}>
      <ul className="list-disc space-y-1 pl-4" data-testid="p8-beat-gaps">
        {gaps.map((g) => (
          <li key={`${g.code}:${g.beatId ?? ''}`} data-code={g.code}>
            {text(g)}{' '}
            {org && (g.beatId || g.code === 'NO_BEATS') && (
              <Link to={g.beatId ? `/org/beats/${g.beatId}` : '/org/beats'} className="text-brand-700 underline underline-offset-2">
                {t(g.beatId ? 'p8.gap.open' : 'p8.gap.openAll')}
              </Link>
            )}
          </li>
        ))}
        {more > 0 && <li data-testid="p8-beat-gaps-more">{t('p8.gap.more', { n: more })}</li>}
      </ul>
    </Callout>
  );
}

export function ImpactSummary({ check }: { check: DraftCheck }) {
  const fmt = usePlanFormat();
  const lines: { tone: 'warning'; text: string; testId: string }[] = [
    ...check.capacity.map((c) => ({ tone: 'warning' as const, text: t('p8.impact.capacity', { day: fmt.date(c.date), n: c.planned, max: c.max }), testId: 'p8-impact-capacity' })),
    ...check.duplicates.map((d) => ({ tone: 'warning' as const, text: t('p8.impact.duplicate', { day: fmt.date(d.date), name: d.name, n: d.n }), testId: 'p8-impact-duplicate' })),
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
            <li key={i} className="flex items-start gap-2 text-[13px] text-amber-800" data-testid={l.testId}>
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              {l.text}
            </li>
          ))}
        </ul>
      )}
      {check.serious && (
        <Callout tone="warning" title={t('p8.impact.likely')}>
          <span data-testid="p8-impact-warning">{t('p8.impact.likelyHint')}</span>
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
  danger,
  impact,
  onClose,
  onDone,
}: {
  plan: PlanDetailWeb;
  action: string;
  label: string;
  reasonRequired: boolean;
  /** A move into a CANCELLED-category state: danger tone and what it does (UI review M5). */
  danger: boolean;
  impact: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const key = useAttemptKey();
  return (
    <ReasonDialog
      open
      title={label}
      confirmLabel={label}
      tone={danger ? 'danger' : undefined}
      cancelLabel={danger ? t('p8.goBack') : undefined}
      minReason={reasonRequired ? 1 : 0}
      reasonLabel={t('p8.builder.comment')}
      onClose={onClose}
      onConfirm={async (comment) => {
        const b = { action, comment: comment || null, version: plan.version };
        await plansApi.transition(plan.id, b, key('plan.transition', plan.id, b));
        toast.success(t('p8.builder.moved', { action: label }));
        onDone();
      }}
    >
      {danger && impact && (
        <Callout tone="danger" className="mb-2">
          <span data-testid="p8-transition-impact">{impact}</span>
        </Callout>
      )}
    </ReasonDialog>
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
        bulkToast(await plansApi.generate(plan.id, body, key('plan.generate', plan.id, body)), t('p8.gen.done'));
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
                  <span className="mr-auto font-medium text-ink-1">{r.customerName ?? '—'}</span>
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
          meta: `${fmt.dateTime(v.at)} · ${v.actorName ?? (v.actorUserId ? '—' : t('p9.system'))} · ${t('p8.versions.items', { n: v.itemCount })}`,
          body: v.warnings.length ? (
            <>
              {versionReasonText(v.reason, v)}
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-2" data-testid="p8-version-warnings">
                {planWarningLines(v.warnings, fmt).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </>
          ) : (
            versionReasonText(v.reason, v)
          ),
        }))}
      />
    );
  return (
    <Drawer open onClose={onClose} title={t('p8.builder.versions')} width="md">
      <div data-testid="p8-versions">{body}</div>
    </Drawer>
  );
}
