/**
 * Phase 11 W1: the period of an insights screen (§8.2a): the eight presets or free dates, on the organization's
 * calendar (its day in its time zone and its week start). The hint under the choice names the days the preset covers
 * today; the figures themselves always print the period from the server's answer. Free dates accept complete dates
 * only (UrlDateFilter) and are sent in order (from ≤ to).
 */
import { useId } from 'react';
import { t } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Field, Select, UrlDateFilter } from '@/components/ui';
import { orderedRange, presetDays } from './period';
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
  const pick = (v: string) => {
    if (v === CUSTOM) onChange(days ?? presetDays('LAST_7_DAYS', today, weekStart));
    else onChange({ preset: v as PeriodPreset });
  };
  const setDate = (key: 'from' | 'to', v: string) => {
    if (!v || !days) return;
    const next = { ...days, [key]: v };
    onChange(orderedRange(next.from, next.to));
  };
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
      {choice === CUSTOM && days && (
        <>
          <Field label={t('insights.period.from')} htmlFor={`${id}-from`}>
            <UrlDateFilter id={`${id}-from`} inputSize="sm" value={days.from} onChange={(v) => setDate('from', v)} data-testid="period-from" />
          </Field>
          <Field label={t('insights.period.to')} htmlFor={`${id}-to`}>
            <UrlDateFilter id={`${id}-to`} inputSize="sm" value={days.to} onChange={(v) => setDate('to', v)} data-testid="period-to" />
          </Field>
        </>
      )}
    </div>
  );
}
