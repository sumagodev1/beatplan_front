import { t } from '@/i18n';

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

/**
 * Where a save button looks for such a date: its form, dialog, card (`data-date-scope`) or table row (inline edits) —
 * never the whole page, so a filter date elsewhere does not hold a save back.
 */
const SCOPE = 'form, [role="dialog"], [data-date-scope], tr';

/**
 * GAPS P10-W49 for wizards, settings tabs and inline edits: when the scope of an acting button holds a half-cleared
 * date, the click is held back, the date gets the focus and the browser shows why next to it (custom validity, cleared
 * on the next input). Returns whether the click was held back.
 */
export function holdForIncompleteDate(button: HTMLElement): boolean {
  const scope = button.closest(SCOPE);
  const date = scope ? findIncompleteDate(scope) : null;
  if (!date) return false;
  date.setCustomValidity(t('p11.date.halfCleared'));
  date.addEventListener('input', () => date.setCustomValidity(''), { once: true });
  date.focus();
  date.reportValidity();
  return true;
}
