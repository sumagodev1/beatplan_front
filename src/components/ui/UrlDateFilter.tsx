/**
 * A read filter's date (or month) kept in the address (P10-W49). A plain controlled date input whose value comes from
 * the router loses keystrokes: every in-between value Chromium reports while a date is typed (day 05 of the old month,
 * year 0002 …) goes into the address and comes back a moment later, over what the person is typing. This control:
 * - holds its own text while the field has focus; a value from the address never overwrites it then, unless it is
 *   neither the value at focus nor one this control sent itself (Clear filters, back / forward) — that value then
 *   counts as the new starting value;
 * - writes to the address only a complete date (an exactly 4-digit year, 1000 or later), or '' when the field is
 *   really empty;
 * - when the person leaves it, shows the date in use (unfinished, half cleared, or cleared while the screen keeps a
 *   date, as visits and daily publish do): the field, the list and an export always say the same. Only for read
 *   filters — never for a value that is saved;
 * - shows an unfinished date from the address as not set (empty), as the screen does (`usableDate`).
 */
import { forwardRef, useState, type ComponentProps } from 'react';
import { completeDateText, usableDate } from '@/lib/dateEntry';
import { Input } from './Form';

type Props = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> & {
  type?: 'date' | 'month';
  /** The value in use (from the address). */
  value: string;
  /** A complete date, or '' when the person emptied the field. */
  onChange: (value: string) => void;
};

export const UrlDateFilter = forwardRef<HTMLInputElement, Props>(function UrlDateFilter({ type = 'date', value, onChange, onFocus, onBlur, ...rest }, ref) {
  const inUse = usableDate(value);
  const [text, setText] = useState(inUse);
  const [seen, setSeen] = useState(inUse);
  // While focused: the value at focus and the values this control sent (late echoes of earlier keys are ignored).
  const [focus, setFocus] = useState<{ start: string; sent: string[] } | null>(null);
  if (inUse !== seen) {
    setSeen(inUse);
    if (!focus) setText(inUse);
    else if (inUse !== focus.start && !focus.sent.includes(inUse)) {
      // changed from outside while focused (Clear filters, back / forward): show it and start over from it
      setText(inUse);
      setFocus({ start: inUse, sent: [] });
    }
  }
  const send = (v: string) => {
    setFocus((f) => (f ? { ...f, sent: [...f.sent, v] } : f));
    onChange(v);
  };
  return (
    <Input
      ref={ref}
      {...rest}
      type={type}
      value={text}
      onFocus={(e) => {
        setFocus({ start: inUse, sent: [] });
        onFocus?.(e);
      }}
      onChange={(e) => {
        const v = e.target.value;
        setText(v);
        if (v === '' ? !e.target.validity.badInput : completeDateText(v)) send(v);
      }}
      onBlur={(e) => {
        const el = e.target;
        const shown = el.value;
        // Clearing the last segment of a half-cleared field fires no change React sees: read the field itself.
        const emptied = shown === '' && !el.validity.badInput;
        if (emptied && inUse) onChange('');
        if (!(completeDateText(shown) && focus?.sent.includes(shown))) {
          // Show the date in use — also after clearing a filter the screen keeps (visits, daily publish: today) and
          // after an unfinished or half-cleared date. A complete date already sent is on its way and stays shown.
          setText(inUse);
          // React does not write '' over '' — clear half-typed segments here
          if (!inUse && !completeDateText(shown)) el.value = '';
        }
        setFocus(null);
        onBlur?.(e);
      }}
    />
  );
});
