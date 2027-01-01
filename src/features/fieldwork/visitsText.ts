import { t } from '@/i18n';

/**
 * Simulator part 2: progress is planned visits done of planned ("8 of 13 planned"); visits done without a plan are
 * named apart (", 2 unplanned"), never counted into the progress. Older servers without the split: done of planned.
 */
export function visitsDoneText(v: { planned: number; plannedDone?: number | null; unplannedDone?: number | null }, done: number): string {
  const plannedDone = v.plannedDone ?? done;
  const unplanned = v.plannedDone === null || v.plannedDone === undefined ? 0 : (v.unplannedDone ?? done - plannedDone);
  if (!v.planned) return unplanned ? t('p10.visits.unplannedOnly', { unplanned }) : t('p10.visits.plannedOf', { done: plannedDone, planned: 0 });
  return unplanned ? t('p10.visits.plannedOfUnplanned', { done: plannedDone, planned: v.planned, unplanned }) : t('p10.visits.plannedOf', { done: plannedDone, planned: v.planned });
}

/** B6d (P11-B173): a distance as precise as the viewer may know it: exact, "about", or "more than" the limit. */
export function distanceText(v: { checkInDistanceM: number | null; checkInDistanceRounded?: true; checkInDistanceOver?: true }, meters: (m: number | null) => string): string {
  const distance = meters(v.checkInDistanceM);
  return v.checkInDistanceOver ? t('p11.vis.distanceOver', { distance }) : v.checkInDistanceRounded ? t('p11.vis.distanceAbout', { distance }) : distance;
}
