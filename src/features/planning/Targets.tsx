/**
 * Targets (PHASE8_CONTRACT §4, §8): per month and target type, the reporting tree from the caller's node down. The top
 * target is set by organization-wide planners; each node's target is split among its child nodes in an allocation
 * editor that shows what is left to allocate live (more than the parent → EXCEEDS_PARENT, explained, never saved).
 * Target / Planned / Actual / Gap / Achievement per node and type, publishing of drafts and the change history.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ChevronRight, Equal, Save, Send, Target } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, DataTable, EmptyState, Field, FilterBar, NumberInput, PageHeader, Select, Tabs, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager, ReasonDialog, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { labelOf } from '@/features/studio/hooks';
import { useUnsavedGuard } from '@/features/studio/unsaved';
import { toast } from '@/store/toast';
import { targetsApi } from './api';
import type { AchievementRow, TargetHistory, TargetNode, TargetTree, TargetType } from './schemas';
import { AchievementBadge, codeText, currentPeriod, KpiCells, PeriodPicker, usePeriods, usePlanFormat, useP8, nameOf } from './ui';

export default function TargetsPage() {
  const p = useP8();
  const [params, setParams] = useSearchParams();
  const periods = usePeriods('MONTH', p.targetView);
  const types = useAsync(p.targetView ? () => targetsApi.types() : null, [p.targetView]);
  const setP = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'tab') n.delete('page');
    setParams(n, { replace: true });
  };
  if (!p.targetView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'target.record.view' } }} />;
  const tab = (['allocation', 'achievement', 'history'] as const).find((x) => x === params.get('tab')) ?? 'allocation';
  const periodId = params.get('period') || currentPeriod(periods.data, orgDayOf())?.id || '';
  const typeCode = params.get('type') || types.data?.[0]?.code || '';
  const type = types.data?.find((x) => x.code === typeCode) ?? null;
  const nodeId = params.get('node') || null;
  const period = periods.data?.find((x) => x.id === periodId) ?? null;
  return (
    <>
      <PageHeader icon={Target} title={t('p8.targets.title')} description={t('p8.targets.subtitle')} />
      {periods.error && !periods.data ? (
        <ErrorState error={periods.error} onRetry={periods.reload} />
      ) : types.error && !types.data ? (
        <ErrorState error={types.error} onRetry={types.reload} />
      ) : !periods.data || !types.data ? (
        <LoadingState />
      ) : types.data.length === 0 ? (
        <EmptyState icon={Target} title={t('p8.targets.noTypes')} description={t('p8.targets.noTypesHint')} />
      ) : (
        <>
          <FilterBar>
            <PeriodPicker periods={periods.data} value={periodId} onChange={(v) => setP('period', v)} label={t('p8.targets.month')} testId="p8-targets-period" />
            {tab !== 'achievement' && (
              <Select
                selectSize="sm"
                className="w-48"
                aria-label={t('p8.targets.type')}
                value={typeCode}
                onChange={(v) => setP('type', v)}
                options={types.data.map((x) => ({ value: x.code, label: labelOf(x.labels, x.code) }))}
                data-testid="p8-targets-type"
              />
            )}
          </FilterBar>
          <Tabs
            className="mb-4"
            value={tab}
            onChange={(v) => setP('tab', v === 'allocation' ? '' : v)}
            items={[
              { key: 'allocation', label: t('p8.targets.tab.allocation') },
              { key: 'achievement', label: t('p8.targets.tab.achievement') },
              { key: 'history', label: t('p8.targets.tab.history') },
            ]}
          />
          {tab === 'allocation' && type && (
            <Allocation key={`${periodId}:${typeCode}:${nodeId}`} periodId={periodId} closed={period?.status === 'CLOSED'} type={type} nodeId={nodeId} onNode={(id) => setP('node', id ?? '')} />
          )}
          {tab === 'achievement' && <Achievement periodId={periodId} nodeId={nodeId} />}
          {tab === 'history' && type && <HistoryTab periodId={periodId} type={type} nodeId={nodeId} />}
        </>
      )}
    </>
  );
}

function Allocation({ periodId, closed, type, nodeId, onNode }: { periodId: string; closed: boolean; type: TargetType; nodeId: string | null; onNode: (id: string | null) => void }) {
  const res = useAsync(() => targetsApi.tree({ periodId, typeCode: type.code, nodeId: nodeId ?? undefined }), [periodId, type.code, nodeId]);
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  if (!res.data.rootNodeId) return <EmptyState icon={Target} title={t('p8.targets.noTree')} />;
  return <AllocationEditor key={res.data.nodes.map((n) => `${n.nodeId}:${n.version}`).join()} tree={res.data} closed={closed} onNode={onNode} reload={res.reload} />;
}

function AllocationEditor({ tree, closed, onNode, reload }: { tree: TargetTree; closed: boolean; onNode: (id: string | null) => void; reload: () => void }) {
  const p = useP8();
  const fmt = usePlanFormat();
  const type = tree.type;
  const focus = tree.nodes.find((n) => n.nodeId === tree.rootNodeId)!;
  const parent = focus.parentNodeId ? (tree.nodes.find((n) => n.nodeId === focus.parentNodeId) ?? null) : null;
  const children = useMemo(() => tree.nodes.filter((n) => n.parentNodeId === focus.nodeId).sort((a, b) => a.name.localeCompare(b.name)), [tree.nodes, focus.nodeId]);
  const initial = useMemo(() => Object.fromEntries(children.map((c) => [c.nodeId, c.value])), [children]);
  const [values, setValues] = useState<Record<string, number | null>>(initial);
  const dirty = children.some((c) => (values[c.nodeId] ?? null) !== (c.value ?? null));
  const guard = useUnsavedGuard(dirty);
  const sum = type.aggregation === 'SUM';
  const total = children.reduce((s, c) => s + (values[c.nodeId] ?? 0), 0);
  const remaining = focus.value !== null && sum ? focus.value - total : null;
  const exceeds = remaining !== null && remaining < 0;
  const canAllocate = p.targetAllocate && !closed && focus.value !== null && children.length > 0;
  const canSet = p.targetEdit && tree.canEditRoot && !closed;
  const [dialog, setDialog] = useState<null | 'allocate' | 'set' | 'publish'>(null);
  const drafts = tree.nodes.some((n) => n.status === 'DRAFT');
  const equal = () => {
    if (focus.value === null || !children.length) return;
    const each = Math.floor((focus.value / children.length) * 100) / 100;
    setValues(Object.fromEntries(children.map((c, i) => [c.nodeId, i === children.length - 1 ? Math.round((focus.value! - each * (children.length - 1)) * 100) / 100 : each])));
  };
  const cols: Column<TargetNode>[] = [
    {
      key: 'name',
      header: t('p8.targets.node'),
      cell: (n) => (
        <div>
          {n.hasChildren ? (
            <button type="button" className="font-medium text-brand-700 underline underline-offset-2" onClick={() => onNode(n.nodeId)} data-testid="p8-target-drill">
              {n.name}
            </button>
          ) : (
            <span className="font-medium text-ink-1">{n.name}</span>
          )}
          <p className="text-xs text-ink-3">{[n.levelName, n.people.map((u) => u.name).join(', ')].filter(Boolean).join(' · ') || '—'}</p>
        </div>
      ),
    },
    {
      key: 'current',
      header: t('p8.targets.current'),
      align: 'right',
      cell: (n) => (
        <span>
          {fmt.unit(n.value, type.unit)}
          {n.status === 'DRAFT' && (
            <Badge tone="amber" className="ml-1">
              {t('p8.targets.draft')}
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: 'new',
      header: t('p8.targets.allocate'),
      cell: (n) =>
        canAllocate ? (
          <NumberInput
            value={values[n.nodeId] ?? null}
            min={0}
            max={type.unit === 'PERCENT' ? 100 : undefined}
            step={type.unit === 'CURRENCY' ? 1000 : 1}
            onChange={(v) => setValues((s) => ({ ...s, [n.nodeId]: v }))}
            aria-label={t('p8.targets.allocateOf', { name: n.name })}
            invalid={exceeds}
          />
        ) : (
          fmt.unit(n.value, type.unit)
        ),
    },
    { key: 'actual', header: t('p8.kpi.actual'), align: 'right', hideBelow: 'md', cell: (n) => fmt.unit(n.kpi.actual, type.unit) },
    { key: 'gap', header: t('p8.kpi.gap'), align: 'right', hideBelow: 'lg', cell: (n) => fmt.unit(n.kpi.gap, type.unit) },
    { key: 'ach', header: t('p8.kpi.achievement'), align: 'right', cell: (n) => <AchievementBadge pct={n.kpi.achievementPct} /> },
  ];
  return (
    <div className="space-y-4">
      <nav aria-label={t('p8.targets.path')} className="flex flex-wrap items-center gap-1 text-[13px]">
        {parent && (
          <>
            <button type="button" className="text-brand-700 underline underline-offset-2" onClick={() => onNode(parent.nodeId)} data-testid="p8-target-up">
              {parent.name}
            </button>
            <ChevronRight size={14} className="text-ink-4" aria-hidden />
          </>
        )}
        <span className="font-medium text-ink-1" aria-current="page">
          {focus.name}
        </span>
      </nav>
      <Card data-testid="p8-target-focus">
        <div className="mb-3 flex flex-wrap items-start gap-2">
          <div className="mr-auto">
            <h2 className="text-base font-semibold text-ink-1">{focus.name}</h2>
            <p className="text-[13px] text-ink-3">
              {labelOf(type.labels, type.code)} · {t(`p8.unit.${type.unit}` as MessageKey)} · {t(`p8.agg.${type.aggregation}` as MessageKey)}
            </p>
          </div>
          {canSet && (
            <Button size="sm" icon={Target} onClick={() => setDialog('set')} data-testid="p8-target-set">
              {focus.value === null ? t('p8.targets.set') : t('p8.targets.change')}
            </Button>
          )}
          {p.targetPublish && drafts && !closed && (
            <Button size="sm" variant="primary" icon={Send} onClick={() => setDialog('publish')} data-testid="p8-target-publish">
              {t('p8.targets.publish')}
            </Button>
          )}
        </div>
        <KpiCells kpi={focus.kpi} unit={type.unit} />
        {closed && <Callout className="mt-3">{t('p8.targets.closed')}</Callout>}
        {focus.value === null && (
          <Callout tone="warning" className="mt-3">
            {canSet ? t('p8.targets.noValueSet') : t('p8.targets.noValue')}
          </Callout>
        )}
      </Card>
      <Card data-testid="p8-target-children">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p8.targets.split')}</h2>
          {remaining !== null && (
            <span className={`text-[13px] font-medium ${exceeds ? 'text-red-700' : 'text-ink-2'}`} role="status" aria-live="polite" data-testid="p8-target-remaining">
              {exceeds ? t('p8.targets.over', { n: fmt.unit(-remaining, type.unit) }) : t('p8.targets.remaining', { n: fmt.unit(remaining, type.unit) })}
            </span>
          )}
          {canAllocate && sum && (
            <Button size="sm" variant="ghost" icon={Equal} onClick={equal} data-testid="p8-target-equal">
              {t('p8.targets.equal')}
            </Button>
          )}
          {canAllocate && (
            <Button size="sm" variant="primary" icon={Save} disabled={!dirty} onClick={() => setDialog('allocate')} data-testid="p8-target-save">
              {t('p8.targets.saveSplit')}
            </Button>
          )}
        </div>
        {exceeds && (
          <Callout tone="danger" className="mb-2" title={t('err.EXCEEDS_PARENT.title')}>
            <span data-testid="p8-target-exceeds">{t('p8.targets.exceedsHint', { parent: fmt.unit(focus.value, type.unit), total: fmt.unit(total, type.unit) })}</span>
          </Callout>
        )}
        {children.length === 0 ? <EmptyState compact title={t('p8.targets.leaf')} /> : <DataTable rows={children} columns={cols} rowKey={(n) => n.nodeId} sortMode="none" pageSize={200} />}
      </Card>
      {guard}
      {dialog === 'allocate' && (
        <ReasonDialog
          open
          title={t('p8.targets.saveSplit')}
          description={t('p8.targets.saveSplitOf', { name: focus.name, total: fmt.unit(total, type.unit) })}
          confirmLabel={t('p8.targets.saveSplit')}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const items = children.filter((c) => (values[c.nodeId] ?? null) !== (c.value ?? null)).map((c) => ({ nodeId: c.nodeId, value: values[c.nodeId] ?? 0 }));
            await targetsApi.allocate({ periodId: tree.periodId, typeCode: type.code, parentNodeId: focus.nodeId, items, version: focus.version, reason });
            toast.success(t('p8.targets.saved'));
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === 'set' && <SetTarget tree={tree} node={focus} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'publish' && (
        <ReasonDialog
          open
          title={t('p8.targets.publish')}
          description={t('p8.targets.publishHint')}
          confirmLabel={t('p8.targets.publish')}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await targetsApi.publish({ periodId: tree.periodId, typeCode: type.code, reason });
            toast.success(t('p8.targets.published'));
            setDialog(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function SetTarget({ tree, node, onClose, onDone }: { tree: TargetTree; node: TargetNode; onClose: () => void; onDone: () => void }) {
  const fmt = usePlanFormat();
  const [value, setValue] = useState<number | null>(node.value);
  const ok = value !== null && value >= 0 && (tree.type.unit !== 'PERCENT' || value <= 100);
  return (
    <ReasonDialog
      open
      title={t('p8.targets.setOf', { name: node.name })}
      description={node.allocated > 0 && tree.type.aggregation === 'SUM' ? t('p8.targets.allocatedBelow', { n: fmt.unit(node.allocated, tree.type.unit) }) : undefined}
      confirmLabel={t('p8.targets.set')}
      canConfirm={ok}
      missing={ok ? undefined : [t('p8.targets.value')]}
      onClose={onClose}
      onConfirm={async (reason) => {
        await targetsApi.setValue({ periodId: tree.periodId, typeCode: tree.type.code, nodeId: node.nodeId, value: value!, version: node.version, reason });
        toast.success(t('p8.targets.saved'));
        onClose();
        onDone();
      }}
    >
      <Field label={t('p8.targets.value')} required hint={t(`p8.unit.${tree.type.unit}` as MessageKey)}>
        <NumberInput value={value} min={0} max={tree.type.unit === 'PERCENT' ? 100 : undefined} onChange={setValue} aria-label={t('p8.targets.value')} />
      </Field>
    </ReasonDialog>
  );
}

function Achievement({ periodId, nodeId }: { periodId: string; nodeId: string | null }) {
  const fmt = usePlanFormat();
  const res = useAsync(() => targetsApi.achievement({ periodId, nodeId: nodeId ?? undefined }), [periodId, nodeId]);
  const cols: Column<AchievementRow>[] = [
    { key: 'type', header: t('p8.targets.type'), cell: (r) => <span className="font-medium text-ink-1">{labelOf(r.type.labels, r.type.code)}</span> },
    { key: 'target', header: t('p8.kpi.target'), align: 'right', cell: (r) => fmt.unit(r.target, r.type.unit) },
    { key: 'planned', header: t('p8.kpi.planned'), align: 'right', cell: (r) => fmt.unit(r.planned, r.type.unit) },
    { key: 'actual', header: t('p8.kpi.actual'), align: 'right', cell: (r) => fmt.unit(r.actual, r.type.unit) },
    { key: 'gap', header: t('p8.kpi.gap'), align: 'right', cell: (r) => fmt.unit(r.gap, r.type.unit) },
    { key: 'ach', header: t('p8.kpi.achievement'), align: 'right', cell: (r) => <AchievementBadge pct={r.achievementPct} /> },
  ];
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  if (res.data.length === 0) return <EmptyState icon={Target} title={t('p8.targets.noAchievement')} />;
  return (
    <Card padded={false} data-testid="p8-achievement">
      <DataTable rows={res.data} columns={cols} rowKey={(r) => r.type.code} sortMode="none" pageSize={50} />
    </Card>
  );
}

function HistoryTab({ periodId, type, nodeId }: { periodId: string; type: TargetType; nodeId: string | null }) {
  const fmt = usePlanFormat();
  const [page, setPage] = useUrlPage();
  const list = usePaged((pg) => targetsApi.history({ periodId, typeCode: type.code, nodeId: nodeId ?? undefined, page: pg, pageSize: 25 }), [periodId, type.code, nodeId], [page, setPage]);
  const cols: Column<TargetHistory>[] = [
    { key: 'at', header: t('p8.targets.when'), cell: (h) => fmt.dateTime(h.at) },
    { key: 'node', header: t('p8.targets.node'), cell: (h) => h.nodeName },
    { key: 'action', header: t('p8.targets.action'), cell: (h) => codeText('p8.targetAction', h.action) },
    { key: 'change', header: t('p8.targets.changeCol'), cell: (h) => `${fmt.unit(h.fromValue, type.unit)} → ${fmt.unit(h.toValue, type.unit)}` },
    { key: 'by', header: t('p8.targets.by'), hideBelow: 'md', cell: (h) => nameOf(h.actor) },
    { key: 'reason', header: t('p.reason'), hideBelow: 'lg', cell: (h) => h.reason ?? '—' },
  ];
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <LoadingState />;
  if (list.data.rows.length === 0) return <EmptyState icon={Target} title={t('p8.targets.noHistory')} />;
  return (
    <Card padded={false} data-testid="p8-target-history">
      <DataTable rows={list.data.rows} columns={cols} rowKey={(h) => h.id} sortMode="none" pageSize={100} />
      <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
    </Card>
  );
}
