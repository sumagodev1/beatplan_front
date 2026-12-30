/**
 * Phase 11 §8.2a (v2.1): the period of a figure request, kept in the address, and the dates a preset covers on the
 * organization's calendar (its day in its time zone, its week start). The server resolves presets itself and every
 * screen prints the period FROM THE ANSWER; the dates here only describe a choice (picker hints) and let the mock
 * resolve presets from the fixture clock, never from the browser.
 */
import { addDays } from '@/lib/time';
import { PERIOD_PRESETS, type IsoDate, type Period, type PeriodPreset } from './types';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The web's old range words (range.ts) → the contract's presets; `custom` became from / to. */
export const OLD_RANGE_WORDS: Record<string, PeriodPreset> = {
  today: 'TODAY',
  week: 'THIS_WEEK',
  '7d': 'LAST_7_DAYS',
  '30d': 'LAST_30_DAYS',
  mtd: 'THIS_MONTH',
};

export const isPreset = (v: string | null | undefined): v is PeriodPreset => (PERIOD_PRESETS as readonly string[]).includes(v ?? '');

/** ISO day of the week (1 = Monday … 7 = Sunday) of a calendar date, without the browser's zone. */
export function isoWeekday(day: IsoDate): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** First day of the organization's week that contains `day` (`weekStart` as ISO weekday, 1 = Monday). */
export function weekStartOf(day: IsoDate, weekStart: number): IsoDate {
  const back = (isoWeekday(day) - weekStart + 7) % 7;
  return addDays(day, -back);
}

const monthStart = (day: IsoDate) => `${day.slice(0, 7)}-01`;
function monthEnd(day: IsoDate): IsoDate {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * The points of a trend as the server cuts them (§8.2a v2.5): the first and last week or month are cut at the period, a
 * point that begins after today is left out.
 */
export function trendSteps(from: IsoDate, to: IsoDate, bucket: 'DAY' | 'WEEK' | 'MONTH', today: IsoDate, weekStart: number): { from: IsoDate; to: IsoDate }[] {
  const out: { from: IsoDate; to: IsoDate }[] = [];
  for (let d = from; d <= to && d <= today;) {
    const end = bucket === 'DAY' ? d : bucket === 'WEEK' ? addDays(weekStartOf(d, weekStart), 6) : monthEnd(d);
    const last = end < to ? end : to;
    out.push({ from: d, to: last });
    d = addDays(last, 1);
  }
  return out;
}

/**
 * The days a preset covers, as the server reads it on `today` (§8.2a): THIS_WEEK / THIS_MONTH are the whole week or
 * month (the server does not count days after today), LAST_7_DAYS / LAST_30_DAYS end today.
 */
export function presetDays(preset: PeriodPreset, today: IsoDate, weekStart: number): { from: IsoDate; to: IsoDate } {
  switch (preset) {
    case 'TODAY':
      return { from: today, to: today };
    case 'YESTERDAY': {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case 'THIS_WEEK': {
      const from = weekStartOf(today, weekStart);
      return { from, to: addDays(from, 6) };
    }
    case 'LAST_WEEK': {
      const from = addDays(weekStartOf(today, weekStart), -7);
      return { from, to: addDays(from, 6) };
    }
    case 'THIS_MONTH':
      return { from: monthStart(today), to: monthEnd(today) };
    case 'LAST_MONTH': {
      const prev = addDays(monthStart(today), -1);
      return { from: monthStart(prev), to: prev };
    }
    case 'LAST_7_DAYS':
      return { from: addDays(today, -6), to: today };
    case 'LAST_30_DAYS':
      return { from: addDays(today, -29), to: today };
  }
}

/** URL keys of the period (complete dates only, as every filter in the address). */
export const PERIOD_PARAM = { preset: 'period', from: 'from', to: 'to', periodId: 'periodId' } as const;

/**
 * The period of the address: `period=<PRESET>` (also an old word such as `7d`), `from` + `to` (complete dates, both
 * included), or `periodId`. Anything else, or a half-typed date, gives `fallback`.
 */
export function periodFromSearch(search: URLSearchParams, fallback: Period): Period {
  const id = search.get(PERIOD_PARAM.periodId);
  if (id) return { periodId: id };
  const from = search.get(PERIOD_PARAM.from);
  const to = search.get(PERIOD_PARAM.to);
  if (from && to && ISO.test(from) && ISO.test(to)) return { from, to };
  const word = search.get(PERIOD_PARAM.preset);
  if (isPreset(word)) return { preset: word };
  if (word && OLD_RANGE_WORDS[word]) return { preset: OLD_RANGE_WORDS[word] };
  return fallback;
}

/** Write a period into the address (removes the keys of the other shapes, keeps every other filter). */
export function periodToSearch(period: Period, search: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(search);
  for (const k of Object.values(PERIOD_PARAM)) next.delete(k);
  if ('preset' in period) next.set(PERIOD_PARAM.preset, period.preset);
  else if ('periodId' in period) next.set(PERIOD_PARAM.periodId, period.periodId);
  else {
    next.set(PERIOD_PARAM.from, period.from);
    next.set(PERIOD_PARAM.to, period.to);
  }
  return next;
}

/** A free range as the request wants it: from ≤ to (the server answers WRONG_ORDER otherwise). */
export function orderedRange(from: IsoDate, to: IsoDate): { from: IsoDate; to: IsoDate } {
  return from <= to ? { from, to } : { from: to, to: from };
}
