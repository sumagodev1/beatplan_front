/**
 * Shared pieces of the Phase 8 screens: permission view of ./perms, organization number / money / percent formats
 * (on top of the Phase 7 date formats), period pickers, workflow-state and item-source badges, KPI cells.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { usePerms } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Dialog, IconButton, Select } from '@/components/ui';
import { ActionError } from '@/features/platform/ui';
import { labelOf, useStudioCached } from '@/features/studio/hooks';
import { orgSettingsApi } from '@/features/orgcore/api';
import { useOrgFormat, useP7 } from '@/features/orgcore/ui';
import type { Tone } from '@/types';
import { periodsApi } from './api';
import { PERMS8, type Perm8 } from './perms';
import type { ItemSource, Kpi, Period, PeriodKind, TargetType, WfState } from './schemas';

export type P8Perms = Record<Perm8, boolean>;
/** What the caller may do (any-of sets of ./perms); the server stays the judge of every call. */
export function useP8(): P8Perms {
  const p = usePerms();
  return useMemo(() => Object.fromEntries(Object.entries(PERMS8).map(([k, keys]) => [k, keys.some((x) => p.has(x))])) as P8Perms, [p]);
}

/** Org date formats (Phase 7) + numbers, money in the organization's currency and percentages. */
export function usePlanFormat() {
  const base = useOrgFormat();
  const p7 = useP7();
  const res = useStudioCached('p7-settings', () => orgSettingsApi.get(), p7.settingsView);
  const currency = res.data?.currency ?? 'INR';
  return useMemo(() => {
    const locale = currency === 'INR' ? 'en-IN' : undefined;
    const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    let money: Intl.NumberFormat;
    try {
      money = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 });
    } catch {
      money = nf;
    }
    const num = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nf.format(v));
    const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${nf.format(v)}%`);
    return {
      ...base,
      currency,
      num,
      money: (v: number | null | undefined) => (v === null || v === undefined ? '—' : money.format(v)),
      pct,
      /** A KPI value in the target type's unit. */
      unit: (v: number | null | undefined, unit: TargetType['unit'] | undefined) =>
        unit === 'CURRENCY' ? (v === null || v === undefined ? '—' : money.format(v)) : unit === 'PERCENT' ? pct(v) : num(v),
      /** "14 Dec – 20 Dec" style period label in the org date format. */
      range: (from: string, to: string) => `${base.date(from)} – ${base.date(to)}`,
    };
  }, [base, currency]);
}
export type PlanFormat = ReturnType<typeof usePlanFormat>;

/** Workflow category → tone (states are tenant data; the category is the engine's fixed vocabulary). */
export const categoryTone = (category: string | null | undefined): Tone => (category === 'DONE' ? 'green' : category === 'CANCELLED' ? 'red' : category === 'IN_PROGRESS' ? 'blue' : 'neutral');
/** A workflow state with its server label and a tone from its category. */
export function StateBadge({ state, testId }: { state: WfState | null | undefined; testId?: string }) {
  if (!state) return <span className="text-ink-3">—</span>;
  return (
    <span className="inline-flex" data-testid={testId} data-state={state.key}>
      <Badge tone={categoryTone(state.category)} dot>
        {labelOf(state.labels, state.key)}
      </Badge>
    </span>
  );
}

/** Where a plan item came from (carried forward / pending / reassigned keep their history). */
const SOURCE_TONE: Partial<Record<ItemSource, Tone>> = { CARRY_FORWARD: 'amber', PENDING: 'violet', REASSIGNED: 'sky', TEMPLATE: 'teal', RECURRENCE: 'teal', COPY: 'teal' };
export const sourceLabel = (s: string) => (hasMessage(`p8.source.${s}`) ? t(`p8.source.${s}` as MessageKey) : s);
export function SourceBadge({ source }: { source: string }) {
  if (source === 'GENERATED' || source === 'MANUAL') return null;
  return <Badge tone={SOURCE_TONE[source as ItemSource] ?? 'neutral'}>{sourceLabel(source)}</Badge>;
}

/** A message for a server code (`p8.<prefix>.<code>`), else the code as sent. */
export const codeText = (prefix: string, code: string | null | undefined) => (!code ? '—' : hasMessage(`${prefix}.${code}`) ? t(`${prefix}.${code}` as MessageKey) : code);

/**
 * Period picker: a select of the generated periods of a kind (§1) with previous / next buttons. `value` is a period
 * id; the first load picks the period holding today.
 */
export function usePeriods(kind: PeriodKind, enabled = true) {
  const res = useAsync(enabled ? () => periodsApi.list({ kind }) : null, [kind, enabled]);
  return res;
}
export function currentPeriod(list: Period[] | undefined, day: string): Period | null {
  return list?.find((p) => p.startDate <= day && p.endDate >= day) ?? list?.[0] ?? null;
}
export function PeriodPicker({ periods, value, onChange, label, testId }: { periods: Period[]; value: string; onChange: (id: string) => void; label: string; testId?: string }) {
  const fmt = usePlanFormat();
  const i = periods.findIndex((p) => p.id === value);
  const opts = periods.map((p) => ({ value: p.id, label: `${fmt.range(p.startDate, p.endDate)}${p.status === 'CLOSED' ? ` · ${t('p8.period.closed')}` : ''}` }));
  return (
    <div className="flex items-center gap-1" data-testid={testId}>
      <IconButton icon={ChevronLeft} label={t('p8.period.prev')} size="sm" disabled={i <= 0} onClick={() => onChange(periods[i - 1].id)} />
      <Select selectSize="sm" className="w-56" aria-label={label} value={value} onChange={onChange} options={opts} />
      <IconButton icon={ChevronRight} label={t('p8.period.next')} size="sm" disabled={i < 0 || i >= periods.length - 1} onClick={() => onChange(periods[i + 1].id)} />
    </div>
  );
}

/** Achievement % with a tone (≥ 100 green, ≥ 75 amber, else red). */
export function AchievementBadge({ pct, testId }: { pct: number | null | undefined; testId?: string }) {
  const fmt = usePlanFormat();
  if (pct === null || pct === undefined) return <span className="text-ink-3">—</span>;
  const tone: Tone = pct >= 100 ? 'green' : pct >= 75 ? 'amber' : 'red';
  return (
    <span data-testid={testId}>
      <Badge tone={tone}>{fmt.pct(pct)}</Badge>
    </span>
  );
}

/** Target / Planned / Actual / Gap / Achievement cells of one KPI row. */
export function KpiCells({ kpi, unit }: { kpi: Kpi; unit: TargetType['unit'] }) {
  const fmt = usePlanFormat();
  return (
    <dl className="grid grid-cols-5 gap-2 text-[13px]">
      {(['target', 'planned', 'actual', 'gap'] as const).map((k) => (
        <div key={k}>
          <dt className="text-xs text-ink-3">{t(`p8.kpi.${k}` as MessageKey)}</dt>
          <dd className="font-medium text-ink-1">{fmt.unit(kpi[k], unit)}</dd>
        </div>
      ))}
      <div>
        <dt className="text-xs text-ink-3">{t('p8.kpi.achievement')}</dt>
        <dd>
          <AchievementBadge pct={kpi.achievementPct} />
        </dd>
      </div>
    </dl>
  );
}

/** Weekday short name of a date (`YYYY-MM-DD`). */
export const weekdayOf = (d: string) => t(`p7.day.${['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date(`${d}T00:00:00Z`).getUTCDay()]}` as MessageKey);
/** A person / customer reference name, or a dash. */
export const nameOf = (r: { name: string } | null | undefined) => r?.name ?? '—';

/** Confirm a server action that takes no reason (§11.2 daily generate / publish, template / recurrence removal); errors show inside. */
export function ActionDialog({
  title,
  description,
  confirmLabel,
  children,
  tone = 'primary',
  disabled = false,
  onClose,
  onConfirm,
}: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  children?: ReactNode;
  tone?: 'primary' | 'danger';
  /** The dialog's own fields are not ready. */
  disabled?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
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
      title={title}
      description={description}
      size="md"
      tone={tone === 'danger' ? 'danger' : 'default'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} loading={busy} disabled={disabled} onClick={() => void go()} data-testid="action-confirm">
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      <ActionError error={error} />
    </Dialog>
  );
}
