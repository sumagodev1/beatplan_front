/**
 * The diff of a plan change request (§11.1 `diff { add, remove, update }`) in words, with org dates: added items,
 * removed items and changed items (moved to another day / position, or other fields). Item names come from the plan's
 * items when the plan is at hand.
 */
import { t, type MessageKey } from '@/i18n';
import { Badge } from '@/components/ui';
import type { ChangeDiff, PlanItem } from './schemas';
import { DIFF_TONE, diffLines } from './diff';
import { usePlanFormat } from './ui';

export function DiffTable({ diff, items }: { diff: ChangeDiff; items?: readonly PlanItem[] }) {
  const fmt = usePlanFormat();
  const lines = diffLines(diff, items);
  if (!lines.length) return <p className="text-sm text-ink-3">{t('p8.diff.none')}</p>;
  const at = (d: string | null, n: number | null) => (d ? `${fmt.date(d)}${n ? ` #${n}` : ''}` : '—');
  return (
    <table className="w-full text-left text-[13px]" data-testid="p8-diff">
      <caption className="sr-only">{t('p8.diff.caption')}</caption>
      <thead>
        <tr className="border-b border-line text-xs text-ink-3">
          <th scope="col" className="py-1.5 pr-2 font-medium">
            {t('p8.diff.change')}
          </th>
          <th scope="col" className="py-1.5 pr-2 font-medium">
            {t('p8.diff.what')}
          </th>
          <th scope="col" className="py-1.5 pr-2 font-medium">
            {t('p8.diff.before')}
          </th>
          <th scope="col" className="py-1.5 font-medium">
            {t('p8.diff.after')}
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((d, i) => (
          <tr key={i} className="border-b border-line last:border-0">
            <td className="py-1.5 pr-2">
              <Badge tone={DIFF_TONE[d.kind]}>{t(`p8.diff.kind.${d.kind}` as MessageKey)}</Badge>
            </td>
            <td className="py-1.5 pr-2 text-ink-1">
              {d.what}
              {d.fields.length ? <span className="text-ink-3"> · {d.fields.map((f) => t(`p8.diff.field.${f}` as MessageKey)).join(', ')}</span> : null}
            </td>
            <td className="py-1.5 pr-2 text-ink-2">{at(d.fromDate, d.fromSequence)}</td>
            <td className="py-1.5 text-ink-2">{at(d.toDate, d.toSequence)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
