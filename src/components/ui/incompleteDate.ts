/**
 * GAPS P10-W49: a date, date-time, month or time field the person cleared only in part. Chromium gives such a field
 * the value '' — the same as an empty field — and marks it with `validity.badInput`; a field emptied completely has
 * no bad input. Disabled and hidden fields are not asked.
 */
const DATE_INPUTS = 'input[type="date"], input[type="datetime-local"], input[type="month"], input[type="time"]';

export function findIncompleteDate(root: ParentNode): HTMLInputElement | null {
  for (const el of root.querySelectorAll<HTMLInputElement>(DATE_INPUTS)) {
    if (!el.disabled && el.validity?.badInput && el.getClientRects().length > 0) return el;
  }
  return null;
}
