/**
 * §4.2a no. 11: the help of a report column at its head. A button (keyboard, touch), named "Help: {column}"; the text
 * is its description for screen readers, and opens below it on click, Enter or Space; Escape or leaving closes it.
 * Nothing at all when there is no help.
 */
import { useId, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { t } from '@/i18n';

export function HelpTip({ label, text }: { label: string; text: string | null | undefined }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <span className="relative ml-1 inline-flex align-middle" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button
        type="button"
        className="inline-flex size-5 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
        aria-label={t('insights.reports.helpOf', { column: label })}
        aria-describedby={`${id}-text`}
        aria-expanded={open}
        onClick={() => setOpen((x) => !x)}
        onBlur={() => setOpen(false)}
        data-testid="report-help"
      >
        <CircleHelp size={13} aria-hidden />
      </button>
      <span
        id={`${id}-text`}
        role="note"
        className={open ? 'absolute top-full left-1/2 z-30 mt-1 w-60 -translate-x-1/2 rounded-lg bg-hero px-2.5 py-1.5 text-xs font-normal whitespace-normal text-white shadow-pop' : 'sr-only'}
      >
        {text}
      </span>
    </span>
  );
}
