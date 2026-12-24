/**
 * The form renderer's own date / date-time control (P10-W49). Chromium reports a year typed by keyboard as 0002, 0020,
 * 0202, then 2027, and a cleared segment as '' with `validity.badInput`. This control keeps what the person types and
 * passes on only a complete value (an exactly 4-digit year, 1000 or later) or a field the person really emptied. When
 * the person leaves the field (blur, Enter) with an unfinished value, `onIncomplete` gets exactly what the field shows
 * ('' when half cleared): the renderer stores it as an invalid value, so the normal field error shows and saving is
 * blocked. The value never goes back to an old date. A value changed from outside replaces the typed text.
 */
import { forwardRef, useRef, useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui';
import { completeDateText } from '@/lib/dateEntry';

type Props = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> & {
  type: 'date' | 'datetime-local';
  value: string;
  /** A complete value, or '' when the person emptied the field. */
  onChange: (value: string) => void;
  /** What the field shows when the person leaves it unfinished ('' when half cleared). */
  onIncomplete: (text: string) => void;
};

export const TypedDateInput = forwardRef<HTMLInputElement, Props>(function TypedDateInput({ value, onChange, onIncomplete, onBlur, onKeyDown, ...rest }, ref) {
  const [text, setText] = useState(value);
  const [outside, setOutside] = useState(value);
  // '' while other segments are still filled (validity.badInput): a cleared segment, not an emptied field
  const [partial, setPartial] = useState(false);
  if (value !== outside) {
    setOutside(value);
    setText(value);
    // a value written from outside fills every segment; '' leaves a partly cleared field as it is
    if (value) setPartial(false);
  }
  const own = useRef<HTMLInputElement | null>(null);
  const settle = () => {
    const el = own.current;
    // Clearing the last segment of a partly cleared field leaves the value at '' with no event React reports: read the
    // field itself — every segment cleared means the person emptied it.
    if (!text && partial && el && el.value === '' && !el.validity.badInput) {
      setPartial(false);
      onChange('');
      return;
    }
    const unfinished = text ? !completeDateText(text) : partial;
    if (unfinished) onIncomplete(text);
  };
  return (
    <Input
      ref={(el) => {
        own.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      {...rest}
      value={text}
      onChange={(e) => {
        const v = e.target.value;
        setText(v);
        const cut = v === '' && e.target.validity.badInput;
        setPartial(cut);
        if (v === '' ? !cut : completeDateText(v)) onChange(v);
      }}
      onBlur={(e) => {
        settle();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') settle();
        onKeyDown?.(e);
      }}
    />
  );
});
