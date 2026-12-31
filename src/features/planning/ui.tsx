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
import { planWorkflowStates, type WfStateLite } from './adapters';
import { useOrgFormat } from '@/features/orgcore/ui';
import type { Tone } from '@/types';
import { periodsApi } from './api';
import { PERMS8, type Perm8 } from './perms';
import { achievementTone, type AchievementBands } from './policy';
import { orgDayOf } from '@/lib/time';
import type { ItemSource, Kpi, Period, PeriodKind, TargetType, WfState } from './schemas';

export type P8Perms = Record<Perm8, boolean>;
/** What the caller may do (any-of sets of ./perms); the server stays the judge of every call. */
export function useP8(): P8Perms {
  const p = usePerms();
  return useMemo(() => Object.fromEntries(Object.entries(PERMS8).map(([k, keys]) => [k, keys.some((x) => p.has(x))])) as P8Perms, [p]);
}

/**
 * Number locale of the organization (code review M9): its own `locale` when set, else its language, else the browser's.
 * A language without a region (`en`, `hi`, `mr`) is the one of India: 6,00,000 as on cards, in reports and in notices of
 * the server, never 600,000. Never chosen from the currency.
 */
export function numberLocaleOf(locale: string | null | undefined, language: string | null | undefined): string | undefined {
  const own = locale || language;
  if (!own) return undefined;
  return ['en', 'hi', 'mr'].includes(own) ? `${own}-IN` : own;
}
/** Figures have the same digits on every screen (0–9, as reports, cards and files write them), also in Marathi. */
export const latinDigits = (locale: string | undefined): string | undefined => (locale && !locale.includes('-u-') ? `${locale}-u-nu-latn` : locale);
/** How digits that are not shown are dropped: to the nearest, or always down / up (a missed target, `usePlanFormat().figure`). */
type Rounding = 'down' | 'up';
const ROUNDING = { near: {}, down: { roundingMode: 'floor' }, up: { roundingMode: 'ceil' } } as const;

/** Money in the organization's currency; an unknown currency shows the plain number (no invented currency). */
export function moneyFormatter(locale: string | undefined, currency: string | null, round?: Rounding): Intl.NumberFormat {
  if (currency) {
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0, ...ROUNDING[round ?? 'near'] });
    } catch {
      /* not an ISO 4217 code */
    }
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, ...ROUNDING[round ?? 'near'] });
}
/** "December 2026" for a month, "14/12/2026 – 20/12/2026" for a week, the day for a day (code review M8). */
export function periodText(kind: string | null | undefined, start: string, end: string, fmt: { date: (v: string) => string }, locale?: string): string {
  if (kind === 'MONTH') {
    try {
      return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${start}T00:00:00Z`));
    } catch {
      return `${fmt.date(start)} – ${fmt.date(end)}`;
    }
  }
  if (kind === 'DAY' || start === end) return fmt.date(start);
  return `${fmt.date(start)} – ${fmt.date(end)}`;
}

/** Org date formats (Phase 7; `/auth/me` for people without settings access) + numbers, money and percentages. */
export function usePlanFormat() {
  const base = useOrgFormat();
  const currency = base.currency;
  const locale = latinDigits(numberLocaleOf(base.locale, base.language));
  return useMemo(() => {
    const numbers = {
      near: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
      down: new Intl.NumberFormat(locale, { maximumFractionDigits: 2, ...ROUNDING.down }),
      up: new Intl.NumberFormat(locale, { maximumFractionDigits: 2, ...ROUNDING.up }),
    };
    const moneys = { near: moneyFormatter(locale, currency), down: moneyFormatter(locale, currency, 'down'), up: moneyFormatter(locale, currency, 'up') };
    const money = moneys.near;
    const num = (v: number | null | undefined, round: Rounding | 'near' = 'near') => (v === null || v === undefined ? '—' : numbers[round].format(v));
    const pct = (v: number | null | undefined, round: Rounding | 'near' = 'near') => (v === null || v === undefined ? '—' : `${numbers[round].format(v)}%`);
    /** Units as on the KPI cards (`formatFull`): km and minutes in words; a unit this web does not know: the plain number. */
    const unit = (v: number | null | undefined, code: TargetType['unit'] | undefined, round: Rounding | 'near' = 'near'): string => {
      if (v === null || v === undefined) return '—';
      if (code === 'CURRENCY') return moneys[round].format(v);
      if (code === 'PERCENT') return pct(v, round);
      if (code === 'DISTANCE') return t('insights.fmt.km', { value: num(v, round) });
      if (code === 'DURATION') return t('insights.fmt.minutesExact', { m: num(v, round) });
      return num(v, round);
    };
    const range = (from: string, to: string) => `${base.date(from)} – ${base.date(to)}`;
    return {
      ...base,
      currency,
      numberLocale: locale,
      num: (v: number | null | undefined) => num(v),
      money: (v: number | null | undefined) => (v === null || v === undefined ? '—' : money.format(v)),
      pct: (v: number | null | undefined) => pct(v),
      /** A KPI value in the target type's unit. */
      unit: (v: number | null | undefined, code: TargetType['unit'] | undefined) => unit(v, code),
      /**
       * Target, actual or gap of one row. A missed target never reads as reached (P11-B190 / P11-B191): while the actual is
       * below the target, the actual is cut (119.996 of 120 km → 119.99 km), target and gap are rounded up.
       */
      figure: (k: Pick<Kpi, 'target' | 'actual' | 'gap'>, part: 'target' | 'actual' | 'gap', code: TargetType['unit'] | undefined) => {
        const missed = typeof k.actual === 'number' && typeof k.target === 'number' && k.actual < k.target;
        return unit(k[part], code, !missed ? 'near' : part === 'actual' ? 'down' : 'up');
      },
      /** Achievement: below 100 it is cut, so 99.996 is never "100%". */
      achieved: (v: number | null | undefined) => pct(v, typeof v === 'number' && v < 100 ? 'down' : 'near'),
      /** "14 Dec – 20 Dec" style period label in the org date format. */
      range,
      /** A period in words: month name for a month, a range for a week, the day for a day. */
      period: (kind: string | null | undefined, from: string, to: string) => periodText(kind, from, to, base, locale),
    };
  }, [base, currency, locale]);
}
export type PlanFormat = ReturnType<typeof usePlanFormat>;

/**
 * States of the organization's published `plan` workflow (labels + category; code review H3): filters, tones and the
 * danger of a move come from here, never from state names. Empty while unknown.
 */
export function usePlanStates(): WfStateLite[] {
  const res = useStudioCached('p8-plan-states', planWorkflowStates);
  return res.data ?? EMPTY_STATES;
}
const EMPTY_STATES: WfStateLite[] = [];
/** Category of a plan state code (null = unknown). */
export const categoryOf = (states: WfStateLite[], code: string | null | undefined) => states.find((x) => x.code === code)?.category ?? null;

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

/** §11.9 "waiting for a decision": the workflow's submitted states — OPEN category, neither initial nor terminal. */
export const waitingStates = (states: WfStateLite[]) => states.filter((x) => x.category === 'OPEN' && x.initial === false && x.terminal !== true).map((x) => x.code);

/** §11.9: the person made this daily plan themself (on the phone). */
export function OwnPlanBadge({ name }: { name: string }) {
  return (
    <span className="inline-flex" title={t('p10.plan.ownHint', { name })} data-testid="p10-plan-own">
      <Badge tone="violet">{t('p10.plan.own')}</Badge>
      <span className="sr-only">{t('p10.plan.ownHint', { name })}</span>
    </span>
  );
}

/** Where a plan item came from (carried forward / pending / reassigned keep their history). */
const SOURCE_TONE: Partial<Record<ItemSource, Tone>> = { CARRY_FORWARD: 'amber', PENDING: 'violet', REASSIGNED: 'sky', TEMPLATE: 'teal', RECURRENCE: 'teal', COPY: 'teal', FOLLOW_UP: 'sky' };
/** Words for a plan item source; a source this build does not know is never shown as a code. */
export const sourceLabel = (s: string) => (hasMessage(`p8.source.${s}`) ? t(`p8.source.${s}` as MessageKey) : t('p10.source.unknown'));
export function SourceBadge({ source }: { source: string }) {
  if (source === 'GENERATED' || source === 'MANUAL') return null;
  return <Badge tone={SOURCE_TONE[source as ItemSource] ?? 'neutral'}>{sourceLabel(source)}</Badge>;
}

/** A message for a server code (`p8.<prefix>.<code>`), else the code as sent. */
export const codeText = (prefix: string, code: string | null | undefined) => (!code ? '—' : hasMessage(`${prefix}.${code}`) ? t(`${prefix}.${code}` as MessageKey) : code);

/**
 * Period picker: a select of the generated periods of a kind (§1) with previous / next buttons. `value` is a period
 * id; the first load picks the period holding today. Periods are fetched for a window around today (code review M4:
 * the list is capped, so an unbounded list stops finding today after enough days).
 */
export const PERIOD_WINDOW_DAYS: Record<PeriodKind, { back: number; ahead: number }> = { DAY: { back: 62, ahead: 62 }, WEEK: { back: 371, ahead: 182 }, MONTH: { back: 1100, ahead: 366 } };
const shift = (d: string, days: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + days);
  return x.toISOString().slice(0, 10);
};
export const periodWindow = (kind: PeriodKind, today: string) => ({ from: shift(today, -PERIOD_WINDOW_DAYS[kind].back), to: shift(today, PERIOD_WINDOW_DAYS[kind].ahead) });
export function usePeriods(kind: PeriodKind, enabled = true) {
  const today = orgDayOf();
  const res = useAsync(enabled ? () => periodsApi.list({ kind, ...periodWindow(kind, today) }) : null, [kind, enabled, today]);
  return res;
}
/** The period holding `day`, or null (never an arbitrary one: the screen shows its empty state instead). */
export function currentPeriod(list: Period[] | undefined, day: string): Period | null {
  return list?.find((p) => p.startDate <= day && p.endDate >= day) ?? null;
}
export function PeriodPicker({ periods, value, onChange, label, testId }: { periods: Period[]; value: string; onChange: (id: string) => void; label: string; testId?: string }) {
  const fmt = usePlanFormat();
  const i = periods.findIndex((p) => p.id === value);
  const opts = periods.map((p) => ({ value: p.id, label: `${fmt.period(p.kind, p.startDate, p.endDate)}${p.status === 'CLOSED' ? ` · ${t('p8.period.closed')}` : ''}` }));
  return (
    <div className="flex items-center gap-1" data-testid={testId}>
      <IconButton icon={ChevronLeft} label={t('p8.period.prev')} size="sm" disabled={i <= 0} onClick={() => onChange(periods[i - 1].id)} />
      <Select selectSize="sm" className="w-72 max-w-full" aria-label={label} value={value} onChange={onChange} options={opts} />
      <IconButton icon={ChevronRight} label={t('p8.period.next')} size="sm" disabled={i < 0 || i >= periods.length - 1} onClick={() => onChange(periods[i + 1].id)} />
    </div>
  );
}

/** Achievement % with a tone (shared bands ./policy, the same as mobile; KPI metadata may set its own). */
export function AchievementBadge({ pct, bands, testId }: { pct: number | null | undefined; bands?: AchievementBands; testId?: string }) {
  const fmt = usePlanFormat();
  if (pct === null || pct === undefined) return <span className="text-ink-3">—</span>;
  return (
    <span data-testid={testId} data-tone={achievementTone(pct, bands)}>
      <Badge tone={achievementTone(pct, bands)}>{fmt.achieved(pct)}</Badge>
    </span>
  );
}

const ACHIEVEMENT_REASON: Record<string, MessageKey> = {
  NO_BASE: 'insights.noBase',
  BUILDING: 'insights.buildingValue',
  RETENTION: 'insights.retention',
  PARTIAL: 'insights.targetPartial',
  SCOPE: 'insights.hiddenOnly',
  NOT_OPEN: 'p11.target.notOpen',
};
/**
 * Why gap and achievement are empty, in words (contract §3.3, B4b, P11-C81): the server's `reason`; NOT_OPEN = the target
 * is open to me but not the figures of its KPI, SCOPE = only people I can't see here had a value. Null when both are
 * there or there is no reason; a reason this web does not know says "not available".
 */
export function achievementReasonText(kpi: Pick<Kpi, 'target' | 'gap' | 'achievementPct' | 'reason'>): string | null {
  const empty = (v: number | null | undefined) => v === null || v === undefined;
  if (!kpi.reason || (!empty(kpi.gap) && !empty(kpi.achievementPct))) return null;
  return t(ACHIEVEMENT_REASON[kpi.reason] ?? 'insights.notAvailable');
}

/** The achievement badge, or "—" with why it is empty (never 0). */
export function AchievementValue({ kpi, bands, testId }: { kpi: Pick<Kpi, 'target' | 'gap' | 'achievementPct' | 'reason'>; bands?: AchievementBands; testId?: string }) {
  const why = achievementReasonText(kpi);
  if (!why || (kpi.achievementPct !== null && kpi.achievementPct !== undefined))
    return (
      <span className="inline-flex flex-col items-end">
        <AchievementBadge pct={kpi.achievementPct} bands={bands} testId={testId} />
        {why && (
          <span className="text-xs font-normal text-ink-3" data-testid="achievement-not-known">
            {why}
          </span>
        )}
      </span>
    );
  return (
    <span className="inline-flex flex-col items-end" data-testid="achievement-not-known">
      <span aria-hidden>—</span>
      <span className="text-xs font-normal text-ink-3">{why}</span>
    </span>
  );
}

/**
 * Why the planned figure is not known, in words (P11-B98), or null when there is no reason (then "—" alone, as before).
 * A reason this web does not know says "not available" rather than nothing.
 */
export function plannedReasonText(kpi: Pick<Kpi, 'planned' | 'plannedReason'>): string | null {
  if (kpi.planned !== null && kpi.planned !== undefined) return null;
  if (!kpi.plannedReason) return null;
  const key = `p11.target.plannedReason.${kpi.plannedReason}`;
  return t(hasMessage(key) ? (key as MessageKey) : 'p11.target.plannedReason.other');
}

/** The planned figure: the value, or "—" with the reason in words (never 0), as on the KPI cards. */
export function PlannedValue({ kpi, unit }: { kpi: Pick<Kpi, 'planned' | 'plannedReason'>; unit: TargetType['unit'] }) {
  const fmt = usePlanFormat();
  const why = plannedReasonText(kpi);
  if (!why) return <>{fmt.unit(kpi.planned, unit)}</>;
  return (
    <span className="inline-flex flex-col items-end" data-testid="planned-not-known">
      <span aria-hidden>—</span>
      <span className="text-xs font-normal text-ink-3">{why}</span>
    </span>
  );
}

/**
 * The actual figure with what it leaves out (B4b): `hiddenPeople` — people the caller can't see here are not in it (§2.8b,
 * GPS measures); `closedValueAvailable: false` — the period is closed but no closed figure was kept here, so it is
 * today's (§2.7). Both said in words under the value, as on the KPI tiles.
 */
export function ActualValue({ kpi, unit }: { kpi: Pick<Kpi, 'target' | 'actual' | 'gap' | 'hiddenPeople' | 'closedValueAvailable'>; unit: TargetType['unit'] }) {
  const fmt = usePlanFormat();
  const notes = [kpi.hiddenPeople && t('insights.hiddenPeopleGps'), kpi.closedValueAvailable === false && t('p11.target.liveOnly')].filter((x): x is string => Boolean(x));
  if (!notes.length) return <>{fmt.figure(kpi, 'actual', unit)}</>;
  return (
    <span className="inline-flex flex-col items-end" data-testid="actual-notes">
      <span>{fmt.figure(kpi, 'actual', unit)}</span>
      {notes.map((n) => (
        <span key={n} className="text-xs font-normal text-ink-3">
          {n}
        </span>
      ))}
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
          <dd className="font-medium text-ink-1">{k === 'planned' ? <PlannedValue kpi={kpi} unit={unit} /> : k === 'actual' ? <ActualValue kpi={kpi} unit={unit} /> : fmt.figure(kpi, k, unit)}</dd>
        </div>
      ))}
      <div>
        <dt className="text-xs text-ink-3">{t('p8.kpi.achievement')}</dt>
        <dd>
          <AchievementValue kpi={kpi} />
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
  cancelLabel,
  children,
  tone = 'primary',
  disabled = false,
  onClose,
  onConfirm,
}: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  /** The dismiss button's text (default "Cancel"; "Go back" when the action is itself a cancellation). */
  cancelLabel?: string;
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
            {cancelLabel ?? t('common.cancel')}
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
