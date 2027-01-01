/**
 * Targets (PHASE8_CONTRACT §4, §8; shapes §11.3). A target is set per period, reporting node and target type; its value
 * is split down the reporting line — to the child nodes of a node or the people placed there — in an allocation editor
 * that shows what is left to allocate live (more than the parent → EXCEEDS_PARENT, explained, never saved). Each target
 * shows Target / Planned / Actual / Gap / Achievement, can be published (people see published targets in the app) and
 * keeps its change history. The Achievement tab reads the KPI engine for a node of the reporting tree.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ChevronRight, Equal, History, Plus, Save, Send, Target, Undo2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { isForbidden, isNotFound } from '@/features/platform/errors';
import { targetAnchorOf } from './adapters';
import { useMyId } from './who';
import { useAsync, useAsyncFor } from '@/auth/hooks';
import { Button, Callout, Card, DataTable, Drawer, EmptyState, Field, FilterBar, Input, NumberInput, PageHeader, Select, Tabs, Timeline, type Column } from '@/components/ui';
import { LoadingState, Pager, ReasonDialog, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';
import { ErrorState } from './states';
import { DeniedState } from '@/features/rbac/ui';
import { labelOf } from '@/features/studio/hooks';
import { useUnsavedGuard } from '@/features/studio/unsaved';
import { TerritorySelect, useMaster } from '@/features/orgcore/ui';
import { hierarchyApi } from '@/features/hierarchy/api';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { targetsApi } from './api';
import type { TargetAchievement, TargetAllocation, TargetDetail, TargetHistoryEntry, TargetRow } from './schemas';
import { AchievementValue, ActionDialog, ActualValue, codeText, currentPeriod, KpiCells, PeriodPicker, PlannedValue, StateBadge, usePeriods, usePlanFormat, useP8 } from './ui';

/** The target's state in the published `target` workflow (§11.9: labels and category from the server). */
function TargetStatus({ target }: { target: Pick<TargetRow, 'status' | 'statusLabels' | 'statusCategory'> }) {
  return <StateBadge state={{ key: target.status, labels: target.statusLabels, category: target.statusCategory }} />;
}
/** A target in force (past the workflow's OPEN states) changes its value only after it is taken back (409 TARGET_PUBLISHED). */
const inForce = (target: Pick<TargetRow, 'statusCategory'>) => target.statusCategory !== 'OPEN';

type TargetKind = 'MONTH' | 'WEEK';
/** Kinds a target is set for (§11.3 `periodKind`; engine vocabulary). */
const TARGET_KINDS: TargetKind[] = ['MONTH', 'WEEK'];

/** Equal split of `total` over `n` shares: whole numbers for counts (the remainder goes to the first shares), cents otherwise. */
export function equalSplit(total: number, n: number, whole: boolean): number[] {
  if (n <= 0) return [];
  if (whole) {
    const t0 = Math.round(total);
    const each = Math.floor(t0 / n);
    const extra = t0 - each * n;
    return Array.from({ length: n }, (_, i) => each + (i < extra ? 1 : 0));
  }
  const each = Math.floor((total / n) * 100) / 100;
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? Math.round((total - each * (n - 1)) * 100) / 100 : each));
}
/** Whether a placement overlaps the target's period (people placed there for part of it can hold a share). */
export const overlapsPeriod = (a: { effectiveFrom: string; effectiveTo: string | null }, start: string, end: string) => a.effectiveFrom <= end && (a.effectiveTo === null || a.effectiveTo >= start);

export default function TargetsPage() {
  const p = useP8();
  const [params, setParams] = useSearchParams();
  const askedKind: TargetKind = params.get('kind') === 'WEEK' ? 'WEEK' : 'MONTH';
  const asked = usePeriods(askedKind, p.targetView);
  // a notice names its period only: one that is not a month is looked for among the weeks
  const missing = !params.get('kind') && params.get('period') && asked.data && !asked.data.some((x) => x.id === params.get('period'));
  const weeks = usePeriods('WEEK', Boolean(p.targetView && missing));
  // until the weeks are known it is not known whether there is such a period
  const weeksAsked = Boolean(missing) && !weeks.data;
  const isWeek = Boolean(missing && weeks.data?.some((x) => x.id === params.get('period')));
  const kind: TargetKind = isWeek ? 'WEEK' : askedKind;
  const periods = isWeek ? weeks : asked;
  const types = useMaster('target_type');
  const setP = (k: string, v: string, extra: Record<string, string> = {}) => {
    const n = new URLSearchParams(params);
    for (const [key, val] of Object.entries({ [k]: v, ...extra })) {
      if (val) n.set(key, val);
      else n.delete(key);
    }
    if (k !== 'tab') n.delete('page');
    setParams(n, { replace: true });
  };
  if (!p.targetView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'target.record.view' } }} />;
  const tab = params.get('tab') === 'achievement' ? 'achievement' : 'targets';
  const periodId = params.get('period') || currentPeriod(periods.data, orgDayOf())?.id || '';
  const period = periods.data?.find((x) => x.id === periodId) ?? null;
  const typeCode = params.get('type') ?? '';
  return (
    <>
      <PageHeader icon={Target} title={t('p8.targets.title')} description={t('p8.targets.subtitle')} />
      {periods.error && !periods.data ? (
        <ErrorState error={periods.error} onRetry={periods.reload} />
      ) : weeksAsked && weeks.error ? (
        <ErrorState error={weeks.error} onRetry={weeks.reload} />
      ) : !periods.data || weeksAsked ? (
        <LoadingState />
      ) : (
        <>
          <FilterBar>
            <Select
              selectSize="sm"
              className="w-32"
              aria-label={t('p8.targets.periodKind')}
              value={kind}
              onChange={(v) => setP('kind', v === 'MONTH' ? '' : v, { period: '', target: '', alloc: '' })}
              options={TARGET_KINDS.map((k) => ({ value: k, label: t(`p8.kind.${k}` as MessageKey) }))}
              data-testid="p8-targets-kind"
            />
            <PeriodPicker
              periods={periods.data}
              value={periodId}
              onChange={(v) => setP('period', v, { target: '', alloc: '' })}
              label={kind === 'MONTH' ? t('p8.targets.month') : t('p8.kind.WEEK')}
              testId="p8-targets-period"
            />
            {tab === 'targets' && (
              <Select
                selectSize="sm"
                className="w-48"
                aria-label={t('p8.targets.type')}
                value={typeCode}
                onChange={(v) => setP('type', v, { target: '', alloc: '' })}
                placeholder={t('p8.targets.allTypes')}
                options={types.options}
                data-testid="p8-targets-type"
              />
            )}
          </FilterBar>
          <Tabs
            className="mb-4"
            value={tab}
            onChange={(v) => setP('tab', v === 'targets' ? '' : v)}
            items={[
              { key: 'targets', label: t('p8.targets.tab.targets') },
              { key: 'achievement', label: t('p8.targets.tab.achievement') },
            ]}
          />
          {!period && <EmptyState icon={Target} title={t('p8.period.noneHere')} />}
          {tab === 'targets' && period && (
            <TargetsTab
              kind={kind}
              periodId={period.id}
              closed={period.status === 'CLOSED'}
              typeCode={typeCode}
              selected={params.get('target')}
              alloc={params.get('alloc')}
              onSelect={(id) => setP('target', id, { alloc: '' })}
              onAlloc={(id) => setP('alloc', id ?? '')}
            />
          )}
          {tab === 'achievement' && period && <Achievement
              key={`${params.get('user') ?? ''}|${params.get('node') ?? ''}`}
              periodId={period.id}
              userId={params.get('user')}
              nodeId={params.get('node')}
              onNode={(id) => setP('node', id ?? '', { user: '' })}
            />}
        </>
      )}
    </>
  );
}

/**
 * Employee portal `me-targets` (§11.0; code review M7): my published shares of the period — Target / Planned / Actual /
 * Gap / Achievement — live on the API (`GET /admin/targets/achievement?userId=me`).
 */
export function MyTargetsPage() {
  const p = useP8();
  const fmt = usePlanFormat();
  const me = useMyId();
  const [params, setParams] = useSearchParams();
  // a shortfall notice opens the period it is about; choosing month or week goes back to today's
  const periodId = params.get('period');
  const [chosen, setKind] = useState<TargetKind>('MONTH');
  const res = useAsync(
    p.targetView && me ? () => targetsApi.achievement(periodId ? { periodId, userId: me } : { periodKind: chosen, date: orgDayOf(), userId: me }) : null,
    [chosen, periodId, me, p.targetView],
  );
  const kind: TargetKind = periodId && res.data ? (res.data.periodKind === 'WEEK' ? 'WEEK' : 'MONTH') : chosen;
  if (!p.targetView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'target.record.view' } }} />;
  const cols: Column<TargetAchievement>[] = [
    { key: 'type', header: t('p8.targets.type'), cell: (r) => <span className="font-medium text-ink-1">{labelOf(r.type.labels, r.typeCode)}</span> },
    { key: 'target', header: t('p8.kpi.target'), align: 'right', cell: (r) => fmt.figure(r, 'target', r.type.unit) },
    { key: 'planned', header: t('p8.kpi.planned'), align: 'right', hideBelow: 'md', cell: (r) => <PlannedValue kpi={r} unit={r.type.unit} /> },
    { key: 'actual', header: t('p8.kpi.actual'), align: 'right', cell: (r) => <ActualValue kpi={r} unit={r.type.unit} /> },
    { key: 'gap', header: t('p8.kpi.gap'), align: 'right', hideBelow: 'sm', cell: (r) => fmt.figure(r, 'gap', r.type.unit) },
    { key: 'ach', header: t('p8.kpi.achievement'), align: 'right', cell: (r) => <AchievementValue kpi={r} kpiKey={r.type.kpiKey} /> },
  ];
  return (
    <>
      <PageHeader icon={Target} title={t('p8.me.targets')} description={t('p8.me.targetsHint')} />
      <FilterBar>
        <Select
          selectSize="sm"
          className="w-32"
          aria-label={t('p8.targets.periodKind')}
          value={kind}
          onChange={(v) => {
            setKind(v === 'WEEK' ? 'WEEK' : 'MONTH');
            if (periodId) setParams({}, { replace: true });
          }}
          options={TARGET_KINDS.map((k) => ({ value: k, label: t(`p8.kind.${k}` as MessageKey) }))}
          data-testid="p8-my-targets-kind"
        />
      </FilterBar>
      {!me ? (
        <div data-testid="p8-me-no-user">
          <EmptyState icon={Target} title={t('p8.me.noUser')} description={t('p8.me.noUserHint')} />
        </div>
      ) : res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState />
      ) : (
        <>
          <p className="mb-2 text-[13px] text-ink-3" data-testid="p8-my-targets-period">
            {fmt.period(res.data.periodKind, res.data.periodStart, res.data.periodEnd)} · {t('p8.targets.asOf', { time: fmt.dateTime(res.data.asOf) })}
          </p>
          {/* The user guide points here, also when there is no target yet. */}
          <div data-testid="p8-my-targets">
            {res.data.items.length === 0 ? (
              <EmptyState icon={Target} title={t('p8.targets.noAchievement')} />
            ) : (
              <Card padded={false}>
                <DataTable rows={res.data.items} columns={cols} rowKey={(r) => r.typeCode} sortMode="none" pageSize={50} />
              </Card>
            )}
          </div>
        </>
      )}
    </>
  );
}

function TargetsTab({
  kind,
  periodId,
  closed,
  typeCode,
  selected,
  alloc,
  onSelect,
  onAlloc,
}: {
  kind: TargetKind;
  periodId: string;
  closed: boolean;
  typeCode: string;
  selected: string | null;
  alloc: string | null;
  onSelect: (id: string) => void;
  onAlloc: (id: string | null) => void;
}) {
  const p = useP8();
  const fmt = usePlanFormat();
  const [page, setPage] = useUrlPage();
  const list = usePaged((pg) => targetsApi.list({ periodId, typeCode: typeCode || undefined, page: pg, pageSize: 25 }), [periodId, typeCode], [page, setPage]);
  const [creating, setCreating] = useState(false);
  // The target opened below can be changed and shared out: only the chosen period's own list counts.
  const rows = list.current?.rows ?? [];
  const current = selected ?? rows[0]?.id ?? null;
  const cols: Column<TargetRow>[] = [
    {
      key: 'type',
      header: t('p8.targets.type'),
      cell: (r) => (
        <button
          type="button"
          className="inline-flex min-h-6 items-center text-left font-medium text-brand-700 underline underline-offset-2"
          onClick={() => onSelect(r.id)}
          aria-current={r.id === current ? 'true' : undefined}
        >
          {labelOf(r.type.labels, r.typeCode)}
        </button>
      ),
    },
    { key: 'node', header: t('p8.targets.node'), cell: (r) => r.nodeName ?? '—' },
    { key: 'value', header: t('p8.kpi.target'), align: 'right', cell: (r) => fmt.unit(r.value, r.type.unit) },
    { key: 'allocated', header: t('p8.targets.allocated'), align: 'right', hideBelow: 'md', cell: (r) => fmt.unit(r.allocated, r.type.unit) },
    { key: 'remaining', header: t('p8.targets.remainingCol'), align: 'right', hideBelow: 'lg', cell: (r) => fmt.unit(r.remaining, r.type.unit) },
    { key: 'status', header: t('p8.plan.status'), cell: (r) => <TargetStatus target={r} /> },
  ];
  return (
    <div className="space-y-4">
      {p.targetEdit && !closed && (
        <div className="flex justify-end">
          <Button icon={Plus} onClick={() => setCreating(true)} data-testid="p8-target-new">
            {t('p8.targets.new')}
          </Button>
        </div>
      )}
      {closed && <Callout>{t('p8.targets.closed')}</Callout>}
      {list.error && !list.current ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.current ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState icon={Target} title={t('p8.targets.empty')} description={p.targetEdit && !closed ? t('p8.targets.emptyHint') : undefined} />
      ) : (
        <Card padded={false} data-testid="p8-target-list">
          <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} sortMode="none" pageSize={100} rowClassName={(r) => (r.id === current ? 'bg-brand-50' : undefined)} />
          <Pager page={list.page} pageSize={list.current.pageSize} total={list.current.total} hasMore={list.current.hasMore} onPage={list.setPage} />
        </Card>
      )}
      {current && <TargetPanel key={current} id={current} closed={closed} alloc={alloc} onAlloc={onAlloc} onChanged={list.reload} />}
      {creating && (
        <NewTarget
          kind={kind}
          periodId={periodId}
          typeCode={typeCode}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            list.reload();
            onSelect(id);
          }}
        />
      )}
    </div>
  );
}

function TargetPanel({ id, closed, alloc, onAlloc, onChanged }: { id: string; closed: boolean; alloc: string | null; onAlloc: (id: string | null) => void; onChanged: () => void }) {
  const res = useAsync(() => targetsApi.get(id), [id]);
  const reload = () => {
    res.reload();
    onChanged();
  };
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  // A manager opens the target at their own share (§11.9 `myShare`); the URL's `alloc` wins once they drill.
  const at = alloc ?? targetAnchorOf(res.data);
  return <TargetEditor key={`${res.data.id}:${res.data.version}:${at ?? ''}`} target={res.data} closed={closed} alloc={at} onAlloc={onAlloc} reload={reload} />;
}

/** One child row of the allocation editor: a child node or a person placed at the parent's node. */
interface Share {
  key: string;
  nodeId: string | null;
  userId: string | null;
  name: string;
  meta: string | null;
  current: TargetAllocation | null;
}

function TargetEditor({ target, closed, alloc, onAlloc, reload }: { target: TargetDetail; closed: boolean; alloc: string | null; onAlloc: (id: string | null) => void; reload: () => void }) {
  const p = useP8();
  const fmt = usePlanFormat();
  const key = useAttemptKey();
  const type = target.type;
  const sum = type.aggregation === 'SUM';
  const byId = useMemo(() => new Map(target.allocations.map((a) => [a.id, a])), [target.allocations]);
  const parent = alloc ? (byId.get(alloc) ?? null) : null;
  const parentNode = parent ? parent.nodeId : target.nodeId;
  const parentValue = parent ? parent.value : target.value;
  const parentName = parent ? (parent.nodeName ?? parent.userName ?? '—') : (target.nodeName ?? '—');
  // The caller's own share: the top of what they see (§11.9 viewerScope SHARE never shows the levels above).
  const anchor = targetAnchorOf(target);
  const atAnchor = (parent?.id ?? null) === anchor;
  const path: TargetAllocation[] = [];
  for (let a = parent; a; a = a.parentAllocationId && a.id !== anchor ? (byId.get(a.parentAllocationId) ?? null) : null) path.unshift(a);
  const showRoot = target.viewerScope === 'TARGET';
  // Who can hold a share: child nodes of the parent's node and the people placed there (§11.3 NOT_CHILD / NOT_PLACED).
  // Every child node (paged), and people placed there at any time in the period (code review M9). A 403 / 404 on the
  // hierarchy (a manager who may not read it) is no error: the saved shares show, read-only (UI review M9).
  type Kids = [Awaited<ReturnType<typeof hierarchyApi.nodes>>['rows'], Awaited<ReturnType<typeof hierarchyApi.nodeAssignments>>, boolean];
  const candidates = useAsyncFor(`${parentNode ?? ''}:${atAnchor}`, async (): Promise<Kids> => {
    // At the anchor the server lists who may hold a share (§11.9 `allocatable`); below it the tree is read.
    if (!parentNode || atAnchor) return [[], [], false];
    const soft = <T,>(pr: Promise<T>, empty: T): Promise<[T, boolean]> =>
      pr.then((v) => [v, false] as [T, boolean]).catch((e) => (isForbidden(e) || isNotFound(e) ? ([empty, true] as [T, boolean]) : Promise.reject(e)));
    const allNodes = async () => {
      const out: Kids[0] = [];
      for (let pg = 1; pg <= 20; pg++) {
        const r = await hierarchyApi.nodes(REPORTING_TREE, { parentId: parentNode, status: 'ACTIVE' }, pg, 100);
        out.push(...r.rows);
        if (!r.hasMore) break;
      }
      return out;
    };
    const [[nodes, a], [people, b]] = await Promise.all([
      soft(allNodes(), [] as Kids[0]),
      soft(
        hierarchyApi.nodeAssignments(parentNode).then((l) => l.filter((x) => overlapsPeriod(x, target.periodStart, target.periodEnd))),
        [] as Kids[1],
      ),
    ]);
    return [nodes, people, a || b];
  }, [parentNode, atAnchor]);
  const limited = !atAnchor && (candidates.data?.[2] ?? false);
  const existing = useMemo(() => target.allocations.filter((a) => a.parentAllocationId === (parent?.id ?? null)), [target.allocations, parent]);
  const shares: Share[] = useMemo(() => {
    const out: Share[] = [];
    if (atAnchor) {
      for (const a of target.allocatable)
        out.push({
          key: a.kind === 'NODE' ? `n:${a.nodeId}` : `u:${a.userId}`,
          nodeId: a.kind === 'NODE' ? a.nodeId : null,
          userId: a.kind === 'USER' ? a.userId : null,
          name: a.name,
          meta: a.kind === 'NODE' ? t('p8.targets.level') : t('p8.targets.person'),
          current: (a.allocationId ? existing.find((x) => x.id === a.allocationId) : null) ?? null,
        });
    }
    const [nodes, people] = candidates.data ?? [[], [], false];
    for (const n of nodes) out.push({ key: `n:${n.id}`, nodeId: n.id, userId: null, name: n.name, meta: t('p8.targets.level'), current: existing.find((a) => a.nodeId === n.id) ?? null });
    for (const a of people)
      if (!out.some((s) => s.userId === a.userId))
        out.push({ key: `u:${a.userId}`, nodeId: null, userId: a.userId, name: a.userName, meta: a.roleName ?? t('p8.targets.person'), current: existing.find((x) => x.userId === a.userId) ?? null });
    for (const a of existing)
      if (!out.some((s) => s.current?.id === a.id))
        out.push({ key: a.nodeId ? `n:${a.nodeId}` : `u:${a.userId}`, nodeId: a.nodeId, userId: a.userId, name: a.nodeName ?? a.userName ?? '—', meta: null, current: a });
    return out;
  }, [candidates.data, existing, atAnchor, target.allocatable]);
  const initial = useMemo(() => Object.fromEntries(shares.map((s) => [s.key, s.current?.value ?? null])), [shares]);
  const [values, setValues] = useState<Record<string, number | null>>({});
  const valueOf = (s: Share) => (s.key in values ? values[s.key] : initial[s.key]);
  const dirty = shares.some((s) => (valueOf(s) ?? null) !== (s.current?.value ?? null));
  const guard = useUnsavedGuard(dirty);
  // What is left comes from the saved shares (target.allocations under this parent), with the edits applied.
  const total =
    existing.reduce((acc, a) => {
      const s = shares.find((x) => x.current?.id === a.id);
      return acc + (s ? (valueOf(s) ?? 0) : a.value);
    }, 0) + shares.filter((s) => !s.current).reduce((acc, s) => acc + (valueOf(s) ?? 0), 0);
  const remaining = sum ? Math.round((parentValue - total) * 100) / 100 : null;
  const exceeds = remaining !== null && remaining < 0;
  const leaf = Boolean(parent?.userId);
  const canAllocate = p.targetAllocate && !closed && !leaf && !limited && !target.approvalRequestId;
  const [dialog, setDialog] = useState<null | 'allocate' | 'value' | 'history' | TargetRow['actions'][number]>(null);
  const equal = () => {
    if (!shares.length) return;
    const parts = equalSplit(parentValue, shares.length, type.unit === 'COUNT');
    setValues(Object.fromEntries(shares.map((s, i) => [s.key, parts[i]])));
  };
  const cols: Column<Share>[] = [
    {
      key: 'name',
      header: t('p8.targets.share'),
      cell: (s) => (
        <div>
          {s.current && s.nodeId ? (
            <button type="button" className="font-medium text-brand-700 underline underline-offset-2" onClick={() => onAlloc(s.current!.id)} data-testid="p8-target-drill">
              {s.name}
            </button>
          ) : (
            <span className="font-medium text-ink-1">{s.name}</span>
          )}
          {s.meta && <p className="text-xs text-ink-3">{s.meta}</p>}
        </div>
      ),
    },
    { key: 'current', header: t('p8.targets.current'), align: 'right', cell: (s) => fmt.unit(s.current?.value ?? null, type.unit) },
    {
      key: 'new',
      header: t('p8.targets.allocate'),
      cell: (s) =>
        canAllocate ? (
          <NumberInput
            value={valueOf(s) ?? null}
            min={0}
            max={type.unit === 'PERCENT' ? 100 : undefined}
            step={1}
            onChange={(v) => setValues((x) => ({ ...x, [s.key]: v }))}
            aria-label={t('p8.targets.allocateOf', { name: s.name })}
            invalid={exceeds}
          />
        ) : (
          fmt.unit(s.current?.value ?? null, type.unit)
        ),
    },
    { key: 'below', header: t('p8.targets.remainingCol'), align: 'right', hideBelow: 'md', cell: (s) => fmt.unit(s.current?.remaining ?? null, type.unit) },
  ];
  return (
    <div className="space-y-4">
      <Card data-testid="p8-target-focus">
        <div className="mb-3 flex flex-wrap items-start gap-2">
          <div className="mr-auto">
            <h2 className="text-base font-semibold text-ink-1">
              {labelOf(type.labels, type.code)} · {target.nodeName ?? '—'}
            </h2>
            <p className="text-[13px] text-ink-3">
              {fmt.period(target.periodKind, target.periodStart, target.periodEnd)} · {codeText('p8.unit', type.unit)} · {codeText('p8.agg', type.aggregation)} · <TargetStatus target={target} />
            </p>
            {target.notes && <p className="mt-1 text-[13px] text-ink-2">{target.notes}</p>}
          </div>
          <Button size="sm" variant="ghost" icon={History} onClick={() => setDialog('history')} data-testid="p8-target-history-open">
            {t('p8.targets.history')}
          </Button>
          {p.targetEdit && !closed && !target.approvalRequestId && (
            <Button size="sm" icon={Target} onClick={() => setDialog('value')} data-testid="p8-target-set">
              {t('p8.targets.change')}
            </Button>
          )}
          {!closed &&
            target.actions.map((a) => (
              <Button
                key={a.action}
                size="sm"
                variant={a.action === 'publish' || a.action === 'approve' ? 'primary' : 'ghost'}
                icon={a.action === 'unpublish' || a.action === 'reject' ? Undo2 : Send}
                onClick={() => setDialog(a)}
                data-testid={`p8-target-${a.action}`}
              >
                {labelOf(a.labels, a.action)}
              </Button>
            ))}
        </div>
        {target.viewerScope === 'SHARE' && (
          <p className="mb-2 text-[13px] text-ink-3" data-testid="p8-target-share-only">
            {t('p8.targets.shareOnly')}
          </p>
        )}
        <KpiCells kpi={target.achievement} type={type} />
        {target.approvalRequestId && <Callout className="mt-3">{t('p8.targets.pending')}</Callout>}
      </Card>
      <Card data-testid="p8-target-children">
        <nav aria-label={t('p8.targets.path')} className="mb-2 flex flex-wrap items-center gap-1 text-[13px]">
          {showRoot &&
            (path.length > 0 ? (
              <button type="button" className="text-brand-700 underline underline-offset-2" onClick={() => onAlloc(null)} data-testid="p8-target-up">
                {target.nodeName ?? '—'}
              </button>
            ) : (
              <span className="font-medium text-ink-1" aria-current="page">
                {target.nodeName ?? '—'}
              </span>
            ))}
          {path.map((a, i) => (
            <span key={a.id} className="inline-flex items-center gap-1">
              {(showRoot || i > 0) && <ChevronRight size={14} className="text-ink-4" aria-hidden />}
              {i < path.length - 1 ? (
                <button type="button" className="text-brand-700 underline underline-offset-2" onClick={() => onAlloc(a.id)}>
                  {a.nodeName ?? a.userName}
                </button>
              ) : (
                <span className="font-medium text-ink-1" aria-current="page">
                  {a.nodeName ?? a.userName}
                </span>
              )}
            </span>
          ))}
        </nav>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-ink-1">
            {t('p8.targets.splitOf', { name: parentName })} · {fmt.unit(parentValue, type.unit)}
          </h2>
          {remaining !== null && !leaf && (
            <span className={`text-[13px] font-medium ${exceeds ? 'text-red-700' : 'text-ink-2'}`} role="status" aria-live="polite" data-testid="p8-target-remaining">
              {exceeds ? t('p8.targets.over', { n: fmt.unit(-remaining, type.unit) }) : t('p8.targets.remaining', { n: fmt.unit(remaining, type.unit) })}
            </span>
          )}
          {canAllocate && sum && shares.length > 0 && (
            <Button size="sm" variant="ghost" icon={Equal} onClick={equal} data-testid="p8-target-equal">
              {t('p8.targets.equal')}
            </Button>
          )}
          {canAllocate && (
            <Button size="sm" variant="primary" icon={Save} disabled={!dirty || exceeds} onClick={() => setDialog('allocate')} data-testid="p8-target-save">
              {t('p8.targets.saveSplit')}
            </Button>
          )}
        </div>
        {exceeds && (
          <Callout tone="danger" className="mb-2" title={t('err.EXCEEDS_PARENT.title')}>
            <span data-testid="p8-target-exceeds">{t('p8.targets.exceedsHint', { parent: fmt.unit(parentValue, type.unit), total: fmt.unit(total, type.unit) })}</span>
          </Callout>
        )}
        {limited && (
          <Callout className="mb-2">
            <span data-testid="p8-target-readonly">{t('p8.targets.readOnlyRows')}</span>
          </Callout>
        )}
        {leaf ? (
          <EmptyState compact title={t('p8.targets.leafPerson')} />
        ) : candidates.error && shares.length === 0 ? (
          <ErrorState error={candidates.error} onRetry={candidates.reload} compact />
        ) : !atAnchor && !candidates.data && !candidates.error ? (
          <LoadingState />
        ) : shares.length === 0 ? (
          <EmptyState compact title={t('p8.targets.leaf')} />
        ) : (
          <DataTable rows={shares} columns={cols} rowKey={(s) => s.key} sortMode="none" pageSize={200} />
        )}
      </Card>
      {guard}
      {dialog === 'allocate' && (
        <ReasonDialog
          open
          title={t('p8.targets.saveSplit')}
          description={t('p8.targets.saveSplitOf', { name: parentName, total: fmt.unit(total, type.unit) })}
          confirmLabel={t('p8.targets.saveSplit')}
          minReason={0}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const allocations = shares.flatMap((s) => {
              const v = valueOf(s);
              return v === null || v === undefined ? [] : [s.nodeId ? { nodeId: s.nodeId, value: v } : { userId: s.userId!, value: v }];
            });
            const body = { version: target.version, parentAllocationId: parent?.id ?? null, allocations, reason: reason || undefined };
            await targetsApi.allocate(target.id, body, key('target.allocate', target.id, body));
            toast.success(t('p8.targets.saved'));
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === 'value' && <ChangeValue target={target} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog && typeof dialog === 'object' && (
        <ActionDialog
          title={labelOf(dialog.labels, dialog.action)}
          description={dialog.action === 'publish' ? t('p8.targets.publishHint') : dialog.action === 'unpublish' ? t('p8.targets.unpublishHint') : undefined}
          confirmLabel={labelOf(dialog.labels, dialog.action)}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const b = { action: dialog.action, version: target.version };
            const r = await targetsApi.transition(target.id, b, key('target.transition', target.id, b));
            toast.success(r.approvalRequestId ? t('p8.targets.sentForApproval') : t('p8.targets.movedTo', { state: labelOf(r.statusLabels, r.status) }));
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === 'history' && <HistoryDrawer target={target} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ChangeValue({ target, onClose, onDone }: { target: TargetDetail; onClose: () => void; onDone: () => void }) {
  const fmt = usePlanFormat();
  const [value, setValue] = useState<number | null>(target.value);
  const [notes, setNotes] = useState(target.notes ?? '');
  const locked = inForce(target);
  const ok = value !== null && value >= 0 && (target.type.unit !== 'PERCENT' || value <= 100);
  return (
    <ReasonDialog
      open
      title={t('p8.targets.change')}
      description={target.allocated > 0 && target.type.aggregation === 'SUM' ? t('p8.targets.allocatedBelow', { n: fmt.unit(target.allocated, target.type.unit) }) : undefined}
      confirmLabel={t('p8.targets.change')}
      canConfirm={ok}
      missing={ok ? undefined : [t('p8.targets.value')]}
      onClose={onClose}
      onConfirm={async (reason) => {
        await targetsApi.update(target.id, { version: target.version, ...(locked ? {} : { value: value! }), notes: notes.trim() || null, reason });
        toast.success(t('p8.targets.saved'));
        onClose();
        onDone();
      }}
    >
      <div className="space-y-3">
        <Field label={t('p8.targets.value')} required hint={locked ? t('p8.targets.valueLocked') : codeText('p8.unit', target.type.unit)}>
          <NumberInput value={value} min={0} max={target.type.unit === 'PERCENT' ? 100 : undefined} onChange={setValue} aria-label={t('p8.targets.value')} disabled={locked} />
        </Field>
        <Field label={t('p8.targets.notes')}>
          <Input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

function NewTarget({ kind, periodId, typeCode, onClose, onDone }: { kind: TargetKind; periodId: string; typeCode: string; onClose: () => void; onDone: (id: string) => void }) {
  const types = useMaster('target_type');
  const key = useAttemptKey();
  const [type, setType] = useState(typeCode);
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [value, setValue] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  return (
    <ActionDialog
      title={t('p8.targets.new')}
      description={t('p8.targets.newHint')}
      confirmLabel={t('p8.targets.create')}
      disabled={!type || value === null || value < 0}
      onClose={onClose}
      onConfirm={async () => {
        const body = { periodKind: kind, periodId, typeCode: type, nodeId: node.id ?? undefined, value: value!, notes: notes.trim() || null };
        const r = await targetsApi.create(body, key('target.create', null, body));
        toast.success(t('p8.targets.created'));
        onDone(r.id);
      }}
    >
      <div className="space-y-3" data-testid="p8-target-form">
        <Field label={t('p8.targets.type')} required>
          <Select value={type} onChange={setType} placeholder={t('p7.choose')} options={types.options} data-testid="p8-target-form-type" />
        </Field>
        <TerritorySelect label={t('p8.targets.node')} treeKey={REPORTING_TREE} value={node.id} name={node.name} onChange={(id, name) => setNode({ id, name })} testId="p8-target-form-node" />
        <p className="-mt-2 text-xs text-ink-3">{t('p8.targets.nodeHint')}</p>
        <Field label={t('p8.targets.value')} required>
          <NumberInput value={value} min={0} onChange={setValue} aria-label={t('p8.targets.value')} data-testid="p8-target-form-value" />
        </Field>
        <Field label={t('p8.targets.notes')}>
          <Input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </ActionDialog>
  );
}

/** A history entry's before / after: the value when there is one. */
const valueIn = (v: unknown): number | null => (typeof v === 'number' ? v : v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'number' ? (v as { value: number }).value : null);

function HistoryDrawer({ target, onClose }: { target: TargetDetail; onClose: () => void }) {
  const fmt = usePlanFormat();
  const res = useAsync(() => targetsApi.history(target.id), [target.id]);
  const who = (h: TargetHistoryEntry) =>
    h.allocationId ? (target.allocations.find((a) => a.id === h.allocationId)?.nodeName ?? target.allocations.find((a) => a.id === h.allocationId)?.userName ?? null) : null;
  return (
    <Drawer open onClose={onClose} title={t('p8.targets.history')} width="md">
      <div data-testid="p8-target-history">
        {res.error ? (
          <ErrorState error={res.error} onRetry={res.reload} compact />
        ) : !res.data ? (
          <LoadingState />
        ) : res.data.length === 0 ? (
          <EmptyState compact title={t('p8.targets.noHistory')} />
        ) : (
          <Timeline
            items={res.data.map((h) => {
              const before = valueIn(h.before);
              const after = valueIn(h.after);
              return {
                id: h.id,
                title: [codeText('p8.targetAction', h.action), who(h)].filter(Boolean).join(' · '),
                meta: `${fmt.dateTime(h.at)} · ${h.actorName ?? '—'}`,
                body: [before !== null || after !== null ? `${fmt.unit(before, target.type.unit)} → ${fmt.unit(after, target.type.unit)}` : null, h.reason].filter(Boolean).join(' · ') || undefined,
              };
            })}
          />
        )}
      </div>
    </Drawer>
  );
}

/** The achievement of the caller's part, of a chosen unit, or of one person (from a shortfall notice). All are in the address. */
function Achievement({ periodId, userId, nodeId, onNode }: { periodId: string; userId: string | null; nodeId: string | null; onNode: (id: string | null) => void }) {
  const fmt = usePlanFormat();
  const res = useAsync(() => targetsApi.achievement({ periodId, ...(userId ? { userId } : nodeId ? { nodeId } : {}) }), [periodId, userId, nodeId]);
  const nodeName = nodeId && !userId ? (res.data?.subjectName ?? null) : null;
  const cols: Column<TargetAchievement>[] = [
    { key: 'type', header: t('p8.targets.type'), cell: (r) => <span className="font-medium text-ink-1">{labelOf(r.type.labels, r.typeCode)}</span> },
    { key: 'target', header: t('p8.kpi.target'), align: 'right', cell: (r) => fmt.figure(r, 'target', r.type.unit) },
    { key: 'planned', header: t('p8.kpi.planned'), align: 'right', cell: (r) => <PlannedValue kpi={r} unit={r.type.unit} /> },
    { key: 'actual', header: t('p8.kpi.actual'), align: 'right', cell: (r) => <ActualValue kpi={r} unit={r.type.unit} /> },
    { key: 'gap', header: t('p8.kpi.gap'), align: 'right', cell: (r) => fmt.figure(r, 'gap', r.type.unit) },
    { key: 'ach', header: t('p8.kpi.achievement'), align: 'right', cell: (r) => <AchievementValue kpi={r} kpiKey={r.type.kpiKey} /> },
  ];
  return (
    <div className="space-y-4">
      <div className="max-w-xl">
        <TerritorySelect
          label={t('p8.targets.node')}
          treeKey={REPORTING_TREE}
          value={userId ? null : nodeId}
          name={nodeName}
          onChange={(id) => onNode(id)}
          noneLabel={t('p8.allLevels')}
          testId="p8-achievement-node"
        />
      </div>
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState />
      ) : (
        <>
          <p className="text-[13px] text-ink-3" data-testid="p8-achievement-subject">
            {res.data.subjectName ?? '—'} · {fmt.period(res.data.periodKind, res.data.periodStart, res.data.periodEnd)} · {t('p8.targets.asOf', { time: fmt.dateTime(res.data.asOf) })}
          </p>
          {res.data.items.length === 0 ? (
            <EmptyState icon={Target} title={t('p8.targets.noAchievement')} />
          ) : (
            <Card padded={false} data-testid="p8-achievement">
              <DataTable rows={res.data.items} columns={cols} rowKey={(r) => r.typeCode} sortMode="none" pageSize={50} />
            </Card>
          )}
          {res.data.kpis.length > 0 && (
            <Card data-testid="p8-achievement-kpis">
              <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.targets.kpis')}</h2>
              <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-3 lg:grid-cols-5">
                {res.data.kpis.map((k) => (
                  <div key={k.code}>
                    <dt className="text-xs text-ink-3">{labelOf(k.labels, k.code)}</dt>
                    <dd className="font-medium text-ink-1">{fmt.unit(k.value, k.unit)}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
