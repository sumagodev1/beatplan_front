/** Phase 11 (W5): a question of the builder in words, for the export dialog. Codes are named; ids are never shown. */
import { formatList, t, tn, type MessageKey } from '@/i18n';
import { fieldOf, inputKindOf, valueKindOf } from './model';
import { operatorText } from './operatorText';
import type { BuilderDataset, ReportQuery } from './schemas';

export function questionWords(q: ReportQuery, d: BuilderDataset): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  if (q.period) out.push({ label: t('insights.reports.period'), value: 'preset' in q.period ? t(`insights.period.${q.period.preset}` as MessageKey) : `${q.period.from} – ${q.period.to}` });
  for (const x of q.filters) {
    const f = fieldOf(d, x.field);
    if (!f) continue;
    const op = operatorText(x.op, f);
    const kind = valueKindOf(x.op);
    const all = x.value === undefined ? [] : Array.isArray(x.value) ? x.value : [x.value];
    const input = inputKindOf(f);
    const said =
      kind === 'NONE'
        ? ''
        : input === 'LOOKUP'
          ? tn('insights.builder.valuesChosen', all.length)
          : formatList(all.map((v) => (typeof v === 'boolean' ? t(v ? 'insights.reports.yes' : 'insights.reports.no') : (f.values?.find((z) => z.code === v)?.label ?? String(v)))));
    out.push({ label: f.label, value: [op, said].filter(Boolean).join(' ') });
  }
  return out;
}
