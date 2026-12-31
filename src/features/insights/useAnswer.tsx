/**
 * One rule for every insights page (review of W5 and W7, 2026-12-30): an answer belongs to the question it was asked
 * for. When the question changes (a filter, a day, a page, a sort), the old answer is outdated at once, not when the
 * new one arrives: a report can take up to 10 s, and a total of the old choice must never be read as the new one.
 * - `useAnswer` knows which question an answer belongs to: `stale` = what is there was asked for another question;
 *   `current` = the answer of this question, else nothing.
 * - `Outdated` shows an outdated answer dimmed, says "Loading …" to screen readers (aria-busy, a status line) and makes
 *   it inert, so that nothing in it can be exported, opened or drilled into.
 * - Pages where a value belongs to a place or a day (map, calendar) show `current` only: the old points go at once.
 * A plain refresh of the same question keeps the content as it is.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';

export type Answer<T> = {
  /** the last answer, possibly of an earlier question */
  data: T | undefined;
  /** the answer of the present question, else undefined */
  current: T | undefined;
  /** `data` belongs to an earlier question */
  stale: boolean;
  error: unknown;
  loading: boolean;
  reload: () => void;
};

type Got<T> = { question: string } & ({ ok: true; data: T } | { ok: false; error: unknown });

/**
 * `question`: everything the answer depends on, as one string (e.g. JSON of the request). An error belongs to its
 * question too: under another question it is not shown (review MM7), and Retry asks the present question.
 */
export function useAnswer<T>(fn: (() => Promise<T>) | null, question: string): Answer<T> {
  const res = useAsync<Got<T>>(
    fn
      ? () =>
          fn().then(
            (data) => ({ ok: true as const, data, question }),
            (error: unknown) => ({ ok: false as const, error, question }),
          )
      : null,
    [question, Boolean(fn)],
  );
  const got = res.data;
  const ofThis = got?.question === question;
  const data = got?.ok ? got.data : undefined;
  const stale = got?.ok === true && !ofThis;
  // Retry of a failed question: the error goes while it is asked again, so the page shows that it is loading
  const error = !res.loading && got && !got.ok && ofThis ? got.error : null;
  return { data, current: stale ? undefined : data, stale, error, loading: res.loading, reload: res.reload };
}

/**
 * An answer that may be outdated: dimmed, inert and announced while the new one loads. `quiet`: a second part of the
 * same answer (e.g. a table below its tiles) is dimmed and inert too but does not announce it again.
 */
export function Outdated({ stale, children, className, testId, quiet }: { stale: boolean; children: ReactNode; className?: string; testId?: string; quiet?: boolean }) {
  // The part turns inert while the new answer loads, which takes the focus away from a control in it (a sort button
  // pressed by keyboard). The last focused element is remembered and gets the focus back once the answer is there,
  // unless the person has moved on meanwhile.
  const box = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (stale) return;
    const el = focused.current;
    const now = document.activeElement;
    if (el && el.isConnected && el !== now && (!now || now === document.body || box.current?.contains(now))) el.focus({ preventScroll: true });
  }, [stale]);
  return (
    <div
      ref={box}
      className={className}
      aria-busy={stale || undefined}
      data-outdated={stale || undefined}
      data-testid={testId}
      onFocus={(e) => {
        focused.current = e.target instanceof HTMLElement ? e.target : null;
      }}
      onBlur={(e) => {
        // the focus left the part for good (not just lost to inert): forget it
        if (e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) focused.current = null;
      }}
    >
      {stale && !quiet && (
        <p role="status" className="mb-2 inline-flex items-center gap-2 rounded-lg bg-mint px-2.5 py-1 text-xs font-medium text-ink-2" data-testid="answer-outdated">
          <Loader2 size={12} className="animate-spin" aria-hidden />
          {t('insights.outdated')}
        </p>
      )}
      <div inert={stale} className={cn(stale && 'opacity-40 grayscale select-none')}>
        {children}
      </div>
    </div>
  );
}
