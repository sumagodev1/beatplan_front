/**
 * P8-B5 monthly plan editor (PHASE8_CONTRACT §2, §11.1, §11.3): a node's monthly plan holds COMMITMENT items (a
 * master `target_type` + value, optionally for a share of the target: `targetRef`) and ACTIVITY items (a campaign /
 * strategic activity with a title and a date range) — exactly what PlanItemInput accepts for a MONTH plan. The
 * measures come from the organization's `target_type` list (data), never from the code. Next to the lines: what is
 * committed per measure against the node's target and, for the measure counted from visits, against the visits the
 * weekly plans under the node already hold (`GET /admin/targets/achievement`: `target`, `planned`). Over-commitment
 * is shown, never blocked here — the server is the judge (weekly plans above an approved commitment: 409
 * EXCEEDS_PARENT on submit).
 */
import { useMemo, useState } from 'react';
import { CalendarRange, Plus, Target, Trash2 } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, NumberInput, Select } from '@/components/ui';
import { LoadingState } from '@/features/platform/ui';
import { ErrorState } from './states';
import { MasterSelect, useMaster } from '@/features/orgcore/ui';
import { targetsApi } from './api';
import type { PlanDetailWeb, TargetAchievement, TargetDetail } from './schemas';
import { usePlanFormat, useP8 } from './ui';

/** The commitment / activity fields of a plan line (a subset of the builder's draft). */
export type MonthLine = {
  key: string;
  itemType: 'VISIT' | 'COMMITMENT' | 'ACTIVITY';
  title: string | null;
  date: string;
  hasDate: boolean;
  endDate: string | null;
  metricCode: string | null;
  value: number | null;
  targetRef: string | null;
  state: string | null;
};
export type NewMonthLine = Pick<MonthLine, 'itemType' | 'title' | 'date' | 'hasDate' | 'endDate' | 'metricCode' | 'value' | 'targetRef'>;

/** The `kpiKey` (master target_type metadata, §11.3) whose "planned" is the visits of the weekly plans (§2 cap). */
export const VISIT_KPI = 'completed_visits';
const MAX_VALUE = 1e15;

/** Committed value per measure (cancelled lines left out; the server sums every commitment of a measure). */
export function committedByMetric(lines: readonly Pick<MonthLine, 'itemType' | 'metricCode' | 'value' | 'state'>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) if (l.itemType === 'COMMITMENT' && l.metricCode && l.state !== 'CANCELLED') out.set(l.metricCode, (out.get(l.metricCode) ?? 0) + (l.value ?? 0));
  return out;
}

export type CommitmentRow = { code: string; committed: number | null; target: number | null; weekly: number | null; unit: string | undefined; overTarget: boolean; weeklyOver: boolean };
/**
 * One row per measure that is committed or has a target for the node: committed vs target, and — for the measure the
 * visits count — the visits already planned in weekly plans vs the commitment. `null` = not known / not applicable.
 */
export function commitmentRows(committed: ReadonlyMap<string, number>, achievement: readonly TargetAchievement[] | null, unitOf: (code: string) => string | undefined): CommitmentRow[] {
  const byType = new Map((achievement ?? []).map((a) => [a.typeCode, a]));
  const codes = [...new Set([...committed.keys(), ...byType.keys()])];
  return codes.map((code) => {
    const a = byType.get(code);
    const c = committed.has(code) ? committed.get(code)! : null;
    const target = a?.target ?? null;
    const weekly = a && a.type.kpiKey === VISIT_KPI ? (a.planned ?? null) : null;
    return {
      code,
      committed: c,
      target,
      weekly,
      unit: a?.type.unit ?? unitOf(code),
      overTarget: c !== null && target !== null && c > target,
      weeklyOver: weekly !== null && c !== null && weekly > c,
    };
  });
}

/** Problems of a commitment being typed (the server's PlanItemInput rules; messages by error code). */
export function commitmentIssues(x: { metricCode: string | null; value: number | null }): { metricCode?: string; value?: string } {
  const out: { metricCode?: string; value?: string } = {};
  if (!x.metricCode) out.metricCode = t('err.field.REQUIRED.items.metricCode');
  if (x.value === null) out.value = t('err.field.REQUIRED.items.value');
  else if (x.value < 0 || x.value > MAX_VALUE) out.value = t('err.field.OUT_OF_RANGE.items.value');
  return out;
}
/** Problems of an activity being typed: a title, and a date range inside the plan period. */
export function activityIssues(
  x: { title: string; from: string; to: string },
  period: { start: string; end: string },
  fmtDate: (d: string) => string = (d) => d,
): { title?: string; from?: string; to?: string } {
  const out: { title?: string; from?: string; to?: string } = {};
  const range = { start: fmtDate(period.start), end: fmtDate(period.end) };
  if (!x.title.trim()) out.title = t('err.field.REQUIRED.items.title');
  if (!x.from) out.from = t('err.field.REQUIRED.items.date');
  else if (x.from < period.start || x.from > period.end) out.from = t('err.field.OUTSIDE_PERIOD.items.date', range);
  if (x.to && (x.to < (x.from || period.start) || x.to > period.end)) out.to = t('err.field.OUTSIDE_PERIOD.items.endDate', range);
  return out;
}

/** Who a commitment can be for: the node's whole target / share, or one of the shares below it (`targetRef`). */
export function shareOptions(target: Pick<TargetDetail, 'id' | 'nodeId' | 'allocations'>, nodeId: string | null, nodeName: string | null): { value: string; label: string }[] {
  const anchor = target.nodeId === nodeId ? null : (target.allocations.find((a) => a.nodeId === nodeId)?.id ?? undefined);
  if (anchor === undefined) return [];
  return [
    { value: anchor ?? target.id, label: t('p8.commit.forWhole', { name: nodeName ?? '—' }) },
    ...target.allocations.filter((a) => (a.parentAllocationId ?? null) === anchor).map((a) => ({ value: a.id, label: a.nodeName ?? a.userName ?? '—' })),
  ];
}

/** The target of a measure in the plan's period that this node holds or has a share of, with its shares (cached). */
const shareCache = new Map<string, Promise<TargetDetail | null>>();
function targetFor(periodId: string, nodeId: string, typeCode: string): Promise<TargetDetail | null> {
  const k = `${periodId}|${nodeId}|${typeCode}`;
  let p = shareCache.get(k);
  if (!p) {
    p = targetsApi
      .list({ periodId, typeCode, pageSize: 50 })
      .then(async (r) => {
        const own = r.rows.find((x) => x.nodeId === nodeId) ?? r.rows[0];
        return own ? targetsApi.get(own.id) : null;
      })
      .catch((e: unknown) => {
        shareCache.delete(k);
        throw e;
      });
    shareCache.set(k, p);
  }
  return p;
}
function useShares(plan: Pick<PlanDetailWeb, 'periodId' | 'nodeId' | 'nodeName'>, metric: string | null) {
  const p = useP8();
  const res = useAsync(p.targetView && metric && plan.nodeId ? () => targetFor(plan.periodId, plan.nodeId!, metric) : null, [plan.periodId, plan.nodeId, metric, p.targetView]);
  return useMemo(() => (res.data ? shareOptions(res.data, plan.nodeId, plan.nodeName) : []), [res.data, plan.nodeId, plan.nodeName]);
}

export function MonthlyCommitments({
  plan,
  lines,
  editing,
  onAdd,
  onRemove,
  onChange,
}: {
  plan: PlanDetailWeb;
  lines: readonly MonthLine[];
  editing: boolean;
  onAdd: (line: NewMonthLine) => void;
  onRemove: (key: string) => void;
  onChange: (key: string, patch: Partial<NewMonthLine>) => void;
}) {
  const p = useP8();
  const fmt = usePlanFormat();
  const types = useMaster('target_type');
  const unitOf = (code: string | null | undefined) => (types.metaOf(code)?.unit as string | undefined) ?? undefined;
  const commitments = lines.filter((l) => l.itemType === 'COMMITMENT');
  const activities = lines.filter((l) => l.itemType === 'ACTIVITY');
  // Target / weekly-planned of the plan's node (§11.3): only with target.record.view and a node plan.
  const ach = useAsync(p.targetView && plan.nodeId ? () => targetsApi.achievement({ periodId: plan.periodId, nodeId: plan.nodeId! }) : null, [plan.periodId, plan.nodeId, p.targetView]);
  const committed = useMemo(() => committedByMetric(lines), [lines]);
  const rows = commitmentRows(committed, ach.data?.items ?? null, unitOf);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]" data-testid="p8-month-editor">
      <div className="space-y-4">
        <Card data-testid="p8-commitments">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.commit.title')}</h2>
          {commitments.length === 0 ? (
            <EmptyState compact icon={Target} title={t('p8.commit.empty')} description={editing ? t('p8.commit.emptyHint') : undefined} />
          ) : (
            <ul className="divide-y divide-line" aria-label={t('p8.commit.title')}>
              {commitments.map((l, i) => (
                <CommitmentLine
                  key={l.key}
                  plan={plan}
                  line={l}
                  n={i + 1}
                  editing={editing}
                  unit={unitOf(l.metricCode)}
                  onRemove={() => onRemove(l.key)}
                  onChange={(patch) => onChange(l.key, patch)}
                />
              ))}
            </ul>
          )}
          {editing && <AddCommitment plan={plan} unitOf={unitOf} onAdd={onAdd} />}
        </Card>
        <Card data-testid="p8-activities">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.activity.title')}</h2>
          {activities.length === 0 ? (
            <EmptyState compact icon={CalendarRange} title={t('p8.activity.empty')} description={editing ? t('p8.activity.emptyHint') : undefined} />
          ) : (
            <ul className="divide-y divide-line" aria-label={t('p8.activity.title')}>
              {activities.map((l, i) => (
                <li key={l.key} className="flex items-center gap-2 py-2" data-testid={`p8-activity-${i + 1}`}>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-ink-1">{l.title ?? '—'}</span>
                    <span className="block text-xs text-ink-3">
                      {l.hasDate ? (l.endDate && l.endDate !== l.date ? fmt.range(l.date, l.endDate) : fmt.date(l.date)) : fmt.range(plan.periodStart, plan.periodEnd)}
                    </span>
                  </span>
                  {editing && (
                    <Button
                      size="xs"
                      variant="ghost"
                      icon={Trash2}
                      onClick={() => onRemove(l.key)}
                      aria-label={t('p8.builder.removeOf', { name: l.title ?? '—' })}
                      data-testid={`p8-activity-remove-${i + 1}`}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          {editing && <AddActivity plan={plan} onAdd={onAdd} />}
        </Card>
      </div>
      <Card data-testid="p8-commit-compare">
        <h2 className="mb-1 text-base font-semibold text-ink-1">{t('p8.commit.compare')}</h2>
        <p className="mb-2 text-xs text-ink-3">{t('p8.commit.compareHint', { name: plan.nodeName ?? '—' })}</p>
        {!p.targetView || !plan.nodeId ? (
          <p className="text-[13px] text-ink-3" data-testid="p8-commit-compare-none">
            {t('p8.commit.noTargets')}
          </p>
        ) : ach.error && !ach.data ? (
          <ErrorState error={ach.error} onRetry={ach.reload} compact />
        ) : !ach.data ? (
          <LoadingState />
        ) : rows.length === 0 ? (
          <p className="text-[13px] text-ink-3">{t('p8.commit.compareEmpty')}</p>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-xs text-ink-3">
                <th className="py-1 font-medium">{t('p8.commit.metric')}</th>
                <th className="py-1 text-right font-medium">{t('p8.commit.committed')}</th>
                <th className="py-1 text-right font-medium">{t('p8.kpi.target')}</th>
                <th className="py-1 text-right font-medium">{t('p8.commit.weekly')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.code} className="border-t border-line align-top" data-testid={`p8-commit-row-${r.code}`}>
                  <td className="py-1.5">
                    {types.label(r.code)}
                    {r.overTarget && (
                      <span className="ml-1" data-testid="p8-commit-over-target">
                        <Badge tone="amber">{t('p8.commit.overTarget')}</Badge>
                      </span>
                    )}
                    {r.weeklyOver && (
                      <span className="ml-1" data-testid="p8-commit-weekly-over">
                        <Badge tone="red">{t('p8.commit.weeklyOver')}</Badge>
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-right tabular-nums" data-testid="p8-commit-committed">
                    {fmt.unit(r.committed, r.unit)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums" data-testid="p8-commit-target">
                    {fmt.unit(r.target, r.unit)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums" data-testid="p8-commit-weekly">
                    {fmt.unit(r.weekly, r.unit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.some((r) => r.weeklyOver) && (
          <Callout tone="warning" className="mt-2">
            {t('p8.commit.weeklyOverHint')}
          </Callout>
        )}
      </Card>
    </div>
  );
}

function CommitmentLine({
  plan,
  line,
  n,
  editing,
  unit,
  onRemove,
  onChange,
}: {
  plan: PlanDetailWeb;
  line: MonthLine;
  n: number;
  editing: boolean;
  unit: string | undefined;
  onRemove: () => void;
  onChange: (patch: Partial<NewMonthLine>) => void;
}) {
  const fmt = usePlanFormat();
  const types = useMaster('target_type');
  const shares = useShares(plan, line.metricCode);
  const forName = line.targetRef ? (shares.find((s) => s.value === line.targetRef)?.label ?? t('p8.commit.forLinked')) : null;
  const name = types.label(line.metricCode);
  const issue = commitmentIssues(line).value;
  return (
    <li className="flex flex-wrap items-center gap-2 py-2" data-testid={`p8-commitment-${n}`}>
      <span className="min-w-0 flex-1">
        <span className="font-medium text-ink-1">{name}</span>
        {line.title && <span className="ml-2 text-ink-2">{line.title}</span>}
        {forName && <span className="block text-xs text-ink-3">{t('p8.commit.forLine', { name: forName })}</span>}
      </span>
      {editing ? (
        <NumberInput
          className="w-36"
          value={line.value}
          min={0}
          step={unit === 'COUNT' ? 1 : 0.01}
          invalid={Boolean(issue)}
          onChange={(v) => onChange({ value: v })}
          aria-label={t('p8.commit.valueOf', { name })}
        />
      ) : (
        <span className="tabular-nums" data-testid={`p8-commitment-value-${n}`}>
          {fmt.unit(line.value, unit)}
        </span>
      )}
      {editing && <Button size="xs" variant="ghost" icon={Trash2} onClick={onRemove} aria-label={t('p8.builder.removeOf', { name })} data-testid={`p8-commitment-remove-${n}`} />}
      {editing && issue && <span className="basis-full text-xs text-red-700">{issue}</span>}
    </li>
  );
}

function AddCommitment({ plan, unitOf, onAdd }: { plan: PlanDetailWeb; unitOf: (code: string | null) => string | undefined; onAdd: (line: NewMonthLine) => void }) {
  const [metricCode, setMetric] = useState<string | null>(null);
  const [value, setValue] = useState<number | null>(null);
  const [targetRef, setRef] = useState('');
  const [title, setTitle] = useState('');
  const [checked, setChecked] = useState(false);
  const shares = useShares(plan, metricCode);
  const issues = commitmentIssues({ metricCode, value });
  const unit = unitOf(metricCode);
  return (
    <form
      className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-2"
      data-testid="p8-commitment-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (issues.metricCode || issues.value) return setChecked(true);
        onAdd({ itemType: 'COMMITMENT', metricCode, value, targetRef: targetRef || null, title: title.trim() || null, date: plan.periodStart, hasDate: false, endDate: null });
        setMetric(null);
        setValue(null);
        setRef('');
        setTitle('');
        setChecked(false);
      }}
    >
      <MasterSelect
        listKey="target_type"
        label={t('p8.commit.metric')}
        required
        value={metricCode}
        onChange={(v) => {
          setMetric(v);
          setRef('');
        }}
        error={checked ? (issues.metricCode ?? null) : null}
        testId="p8-commitment-metric"
      />
      <Field label={t('p8.commit.value')} required error={checked ? (issues.value ?? null) : null}>
        <NumberInput value={value} min={0} step={unit === 'COUNT' ? 1 : 0.01} invalid={checked && Boolean(issues.value)} onChange={setValue} aria-label={t('p8.commit.value')} />
      </Field>
      {shares.length > 0 && (
        <Field label={t('p8.commit.for')} hint={t('p8.commit.forHint')}>
          <Select value={targetRef} onChange={setRef} options={shares} placeholder={t('p8.commit.forNone')} data-testid="p8-commitment-for" />
        </Field>
      )}
      <Field label={t('p8.commit.note')} className={shares.length > 0 ? undefined : 'sm:col-span-2'}>
        <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-testid="p8-commitment-title" />
      </Field>
      <div className="sm:col-span-2">
        <Button type="submit" icon={Plus} data-testid="p8-commitment-add">
          {t('p8.commit.add')}
        </Button>
      </div>
    </form>
  );
}

function AddActivity({ plan, onAdd }: { plan: PlanDetailWeb; onAdd: (line: NewMonthLine) => void }) {
  const fmt = usePlanFormat();
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState(plan.periodStart);
  const [to, setTo] = useState(plan.periodEnd);
  const [checked, setChecked] = useState(false);
  const issues = activityIssues({ title, from, to }, { start: plan.periodStart, end: plan.periodEnd }, fmt.date);
  const bad = Object.keys(issues).length > 0;
  return (
    <form
      className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-3"
      data-testid="p8-activity-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (bad) return setChecked(true);
        onAdd({ itemType: 'ACTIVITY', title: title.trim(), date: from, hasDate: true, endDate: to && to !== from ? to : null, metricCode: null, value: null, targetRef: null });
        setTitle('');
        setFrom(plan.periodStart);
        setTo(plan.periodEnd);
        setChecked(false);
      }}
    >
      <Field label={t('p8.activity.name')} required error={checked ? (issues.title ?? null) : null} className="sm:col-span-3">
        <Input value={title} maxLength={200} invalid={checked && Boolean(issues.title)} onChange={(e) => setTitle(e.target.value)} data-testid="p8-activity-title" />
      </Field>
      <Field label={t('p8.activity.from')} required error={checked ? (issues.from ?? null) : null}>
        <Input
          type="date"
          value={from}
          min={plan.periodStart}
          max={plan.periodEnd}
          invalid={checked && Boolean(issues.from)}
          onChange={(e) => setFrom(e.target.value)}
          data-testid="p8-activity-from"
        />
      </Field>
      <Field label={t('p8.activity.to')} error={checked ? (issues.to ?? null) : null}>
        <Input
          type="date"
          value={to}
          min={from || plan.periodStart}
          max={plan.periodEnd}
          invalid={checked && Boolean(issues.to)}
          onChange={(e) => setTo(e.target.value)}
          data-testid="p8-activity-to"
        />
      </Field>
      <div className="flex items-end">
        <Button type="submit" icon={Plus} data-testid="p8-activity-add">
          {t('p8.activity.add')}
        </Button>
      </div>
    </form>
  );
}
