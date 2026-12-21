/**
 * Display and preview rules of the Phase 8 screens that must match the server and the mobile app (code review H1,
 * M1, M9). Business rules stay on the server: these values only decide how the web previews and colours, and every
 * one of them is overridden by what the server sends (impact `policy`, exception `policy`, KPI metadata).
 */
import type { Tone } from '@/types';

/**
 * Achievement colour bands, the same values on web and mobile (beatplan_mobileapp `src/core/targets.ts`
 * `ACHIEVEMENT_THRESHOLDS = { success: 100, warning: 75 }`): at or above `good` → green, at or above `warn` → amber,
 * else red. A KPI definition / target type may carry its own `metadata.achievementBands` ({ good, warn }); that wins.
 */
export const ACHIEVEMENT_BANDS = { good: 100, warn: 75 } as const;
/** The same values under the mobile app's name. */
export const ACHIEVEMENT_THRESHOLDS = { success: ACHIEVEMENT_BANDS.good, warning: ACHIEVEMENT_BANDS.warn } as const;
export type AchievementBands = { good: number; warn: number };
export function achievementTone(pct: number, bands: AchievementBands = ACHIEVEMENT_BANDS): Tone {
  return pct >= bands.good ? 'green' : pct >= bands.warn ? 'amber' : 'red';
}
/** Bands from KPI / target-type metadata when they are valid numbers, else the shared default. */
export function bandsOf(meta: unknown): AchievementBands {
  const b = (meta as { achievementBands?: { good?: unknown; warn?: unknown } } | null | undefined)?.achievementBands;
  return b && typeof b.good === 'number' && typeof b.warn === 'number' && b.warn <= b.good ? { good: b.good, warn: b.warn } : ACHIEVEMENT_BANDS;
}

/**
 * Plan item states the server counts for capacity and duplicates (beatplan_back `LIVE_ITEM_STATES`, plans.service.ts).
 * Items carried forward, rescheduled, reassigned or cancelled have left the day: they are history, not load.
 */
export const LIVE_ITEM_STATES: readonly string[] = ['PLANNED', 'EXECUTED', 'MISSED', 'PENDING'];
/** A draft line counts as load: new (no state yet) or in a live state. */
export const countsAsLoad = (state: string | null | undefined) => state === null || state === undefined || LIVE_ITEM_STATES.includes(state);

/**
 * Workflow state categories of the engine (fixed vocabulary; the states themselves are organization data). A plan in
 * a DONE or CANCELLED state is finished: no change request, nothing to publish.
 */
export const FINISHED_CATEGORIES: readonly string[] = ['DONE', 'CANCELLED'];
export const isFinishedCategory = (category: string | null | undefined) => Boolean(category && FINISHED_CATEGORIES.includes(category));
/** Lock reasons after which a plan never changes again (mobile `CLOSED_LOCK_REASONS`). */
export const CLOSED_LOCK_REASONS: readonly string[] = ['COMPLETED', 'CANCELLED', 'PERIOD_ENDED'];

/**
 * Server policy defaults (beatplan_back plan-store.ts) — used only to word a preview until the server's own value is
 * read; the server decides every write.
 */
export const PREVIEW_POLICY_DEFAULTS = { carryForwardEscalateAfter: 3 } as const;
