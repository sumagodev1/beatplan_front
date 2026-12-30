/**
 * Phase 11 W1: the period of an insights screen (§8.2a): the eight presets or free dates, on the organization's
 * calendar (its day in its time zone and its week start). The hint under the choice names the days the preset covers
 * today; the figures themselves always print the period from the server's answer. Free dates accept complete dates
 * only (UrlDateFilter). The two dates are a draft until they make a period the server takes ("from" not after "to", at
 * most 366 days, ending at most 366 days after today): only then is it sent; meanwhile the picker says why and the
 * screen keeps the period it had. So a far period is reached by changing either date first.
 */
import { useId, useState } from 'react';
import { t } from '@/i18n';
import { addDays, daysBetween, orgDayOf } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Field, Select, UrlDateFilter } from '@/components/ui';
import { presetDays } from './period';
import { LIMITS } from './requestRules';
import { PERIOD_PRESETS, type Period, type PeriodPreset } from './types';
import { useInsightFormat } from './useInsightFormat';

export interface PeriodPickerProps {
  value: Period;
  onChange: (p: Period) => void;
  /** The organization's day (default: today in its time zone). */
  today?: string;
  /** ISO weekday the organization's week starts on (1 = Monday); default: the organization's setting. */
  weekStart?: number;
  /** Presets this screen offers (default: all eight). */
  presets?: readonly PeriodPreset[];
  className?: string;
}

const CUSTOM = 'CUSTOM';

export function PeriodPicker({ value, onChange, today = orgDayOf(), weekStart: weekStartProp, presets = PERIOD_PRESETS, className }: PeriodPickerProps) {
  const id = useId();
  const fmt = useInsightFormat();
  const weekStart = weekStartProp ?? fmt.weekStart;
  const choice = 'preset' in value ? value.preset : CUSTOM;
  const days = 'preset' in value ? presetDays(value.preset, today, weekStart) : 'from' in value ? value : null;
  const hint = days ? (days.from === days.to ? fmt.date(days.from) : t('insights.period.range', { from: fmt.date(days.from), to: fmt.date(days.to) })) : null;
  // the dates as typed while they don't make a period the server takes (too long, or "to" before "from"); a draft
  // belongs to the period it was typed over, so a period changed from outside (the browser's Back) drops it
  const valueKey = JSON.stringify(value);
  const [held, setDraft] = useState<{ from: string; to: string; why: 'LONG' | 'ORDER'; of: string } | null>(null);
  const draft = held?.of === valueKey ? held : null;
  const pick = (v: string) => {
    setDraft(null);
    if (v === CUSTOM) onChange(days ?? presetDays('LAST_7_DAYS', today, weekStart));
    else onChange({ preset: v as PeriodPreset });
  };
  const setDate = (key: 'from' | 'to', v: string) => {
    const base = draft ?? days;
    if (!v || !base) return;
    const typed = { from: key === 'from' ? v : base.from, to: key === 'to' ? v : base.to };
    const why = typed.from > typed.to ? 'ORDER' : daysBetween(typed.from, typed.to) + 1 > LIMITS.periodDays || typed.to > addDays(today, LIMITS.periodDays) ? 'LONG' : null;
    setDraft(why ? { ...typed, why, of: valueKey } : null);
    if (!why) onChange(typed);
  };
  const shown = draft ?? days;
  return (
    <div className={cn('flex flex-wrap items-end gap-2', className)} data-testid="period-picker">
      <Field label={t('insights.period.label')} htmlFor={`${id}-preset`} hint={hint ? <span data-testid="period-hint">{hint}</span> : undefined}>
        <Select
          id={`${id}-preset`}
          selectSize="sm"
          value={choice}
          onChange={pick}
          options={[...presets.map((p) => ({ value: p, label: t(`insights.period.${p}`) })), { value: CUSTOM, label: t('insights.period.CUSTOM') }]}
        />
      </Field>
      {choice === CUSTOM && shown && (
        <>
          <Field label={t('insights.period.from')} htmlFor={`${id}-from`}>
            <UrlDateFilter id={`${id}-from`} inputSize="sm" value={shown.from} onChange={(v) => setDate('from', v)} data-testid="period-from" />
          </Field>
          <Field label={t('insights.period.to')} htmlFor={`${id}-to`}>
            <UrlDateFilter id={`${id}-to`} inputSize="sm" value={shown.to} onChange={(v) => setDate('to', v)} data-testid="period-to" />
          </Field>
          {draft && (
            <p role="alert" className="basis-full text-xs text-red-700" data-testid={draft.why === 'LONG' ? 'period-too-long' : 'period-order'}>
              {draft.why === 'LONG' ? t('insights.period.tooLong', { n: LIMITS.periodDays }) : t('insights.period.order')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
