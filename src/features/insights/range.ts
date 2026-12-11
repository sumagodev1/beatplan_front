import { presetRange, type DateRangeISO } from '@/lib/kpi';
import { fmtDate } from '@/lib/time';

export type RangePreset = 'today' | 'week' | '7d' | '30d' | 'mtd' | 'custom';

export const RANGE_LABEL: Record<Exclude<RangePreset, 'custom'>, string> = {
  today: 'Today',
  week: 'This week',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  mtd: 'Month to date',
};

export interface RangeState {
  preset: RangePreset;
  from: string;
  to: string;
}

export function rangeState(preset: Exclude<RangePreset, 'custom'>): RangeState {
  const r = presetRange(preset);
  return { preset, ...r };
}

export function toRange(s: RangeState): DateRangeISO {
  if (s.preset === 'custom') return s.from <= s.to ? { from: s.from, to: s.to } : { from: s.to, to: s.from };
  return presetRange(s.preset);
}

export function rangeText(s: RangeState): string {
  const r = toRange(s);
  return r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`;
}
