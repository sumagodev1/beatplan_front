/**
 * Phase 11 §4.1, §13.B6a (W5): one report cell in words, by the column's type. The server sends every number as a
 * string (whole, or with two decimals: a figure of a KPI is "23.00" also when it counts) and calculates nothing here; this
 * only groups digits, leaves out the decimals of a whole count and of metres, and adds units. An empty cell with a reason (SCOPE, BUILDING, WHOLE_MONTHS, …) says why, never "0"; an empty cell
 * without a reason has nothing ("—"). A type this web does not know is read as text; a value it can't read is "—".
 */
import type { ReactNode } from 'react';
import { t, type MessageKey } from '@/i18n';
import { Badge } from '@/components/ui';
import { formatFull, formatTile } from '../kpiFormat';
import { isDecimalString, shorten, wholeWhenWhole } from '../decimal';
import { codedCellSchema, columnKind, customerCellOfSchema, metersCellSchema, NO_CELL_REASONS, nodeCellSchema, personCellSchema, subjectCellSchema, type ReportColumn } from './schemas';

export interface CellFormat {
  date: (v: string) => string;
  dateTime: (v: string) => string;
  currency?: string;
}

/** Why a value is missing, in words; a reason this web does not know says "not available". */
export function cellReasonText(reason: string): string {
  return (NO_CELL_REASONS as readonly string[]).includes(reason) ? t(`insights.reports.reason.${reason}` as MessageKey) : t('insights.notAvailable');
}

const numberText = (v: string, kind: string, currency?: string): string | null => {
  if (!isDecimalString(v)) return null;
  switch (kind) {
    case 'MONEY':
      return formatFull(v, 'CURRENCY', currency);
    case 'PERCENT':
      return formatFull(v, 'PERCENT');
    case 'DISTANCE':
      return formatFull(v, 'DISTANCE');
    case 'DURATION':
      // whole minutes: "7 h 5 min"
      return formatTile(v, 'DURATION');
    case 'COUNT':
      return formatFull(wholeWhenWhole(v), 'COUNT');
    default:
      return formatFull(v, 'COUNT');
  }
};

/** Whole metres, or "more than …" where the server gives the organization's limit instead of the real distance (§4.2d). */
export function metersText(value: unknown): string | null {
  const m = metersCellSchema.safeParse(value);
  if (!m.success || !isDecimalString(m.data.value)) return null;
  return t(m.data.over ? 'insights.fmt.metersOver' : 'insights.fmt.meters', { value: formatFull(shorten(m.data.value, 0), 'COUNT') });
}

/** The cell as plain text (also for the chart and for screen readers); null = nothing to show. */
export function cellText(value: unknown, column: Pick<ReportColumn, 'type'>, f: CellFormat): string | null {
  if (value === null || value === undefined) return null;
  const kind = columnKind(column.type);
  switch (kind) {
    case 'COUNT':
    case 'NUMBER':
    case 'MONEY':
    case 'PERCENT':
    case 'DISTANCE':
    case 'DURATION':
      return typeof value === 'string' ? (numberText(value, kind, f.currency) ?? value) : null;
    case 'DATE':
      return typeof value === 'string' ? f.date(value) : null;
    case 'DATETIME':
      return typeof value === 'string' ? f.dateTime(value) : null;
    case 'BOOLEAN':
      return typeof value === 'boolean' ? t(value ? 'insights.reports.yes' : 'insights.reports.no') : null;
    case 'LABEL': {
      const c = codedCellSchema.safeParse(value);
      return c.success ? c.data.label : typeof value === 'string' ? value : null;
    }
    case 'LABELS': {
      if (!Array.isArray(value)) return null;
      const labels = value.map((x) => codedCellSchema.safeParse(x).data?.label).filter((x): x is string => !!x);
      return labels.length ? labels.join(', ') : null;
    }
    case 'PERSON': {
      const p = personCellSchema.safeParse(value);
      return p.success ? p.data.name : null;
    }
    case 'CUSTOMER': {
      const c = customerCellOfSchema.safeParse(value);
      return c.success ? c.data.name : null;
    }
    case 'METERS':
      return metersText(value);
    case 'NODE':
    case 'SUBJECT': {
      const n = (kind === 'NODE' ? nodeCellSchema : subjectCellSchema).safeParse(value);
      return n.success ? n.data.name : null;
    }
    default: {
      // TEXT and every type this web does not know yet: a string as it is, a coded value or a name by its words
      if (typeof value === 'string') return value;
      if (typeof value === 'boolean') return t(value ? 'insights.reports.yes' : 'insights.reports.no');
      const coded = codedCellSchema.safeParse(value);
      if (coded.success) return coded.data.label;
      const named = customerCellOfSchema.safeParse(value);
      return named.success ? named.data.name : null;
    }
  }
}

/** Numbers line up on the right. */
export const isNumeric = (type: string) => ['COUNT', 'NUMBER', 'MONEY', 'PERCENT', 'DISTANCE', 'DURATION', 'METERS'].includes(columnKind(type));

/** A node, or a node or person with a target: name, code, what it is, and "removed" or "left". */
function PlaceView({ name, code, below, gone }: { name: string; code: string | null; below?: string; gone?: string }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-ink-1">{name}</span>
        {code && <span className="text-xs text-ink-3">{code}</span>}
        {gone && <Badge>{gone}</Badge>}
      </span>
      {below && <span className="text-xs text-ink-3">{below}</span>}
    </span>
  );
}

/** One cell on screen: the value, a person with code, place of the day and "left", or the reason of an empty cell. */
export function ReportCellView({ value, column, reason, f }: { value: unknown; column: Pick<ReportColumn, 'type'>; reason?: string; f: CellFormat }): ReactNode {
  if ((value === null || value === undefined) && reason) {
    const why = cellReasonText(reason);
    return (
      <span className="inline-flex items-baseline gap-1 text-ink-3" data-reason={reason}>
        <span aria-hidden>—</span>
        <span className="text-xs">{why}</span>
      </span>
    );
  }
  if (columnKind(column.type) === 'PERSON') {
    const p = personCellSchema.safeParse(value);
    if (p.success)
      return (
        <span className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-ink-1">{p.data.name}</span>
            {p.data.code && <span className="text-xs text-ink-3">{p.data.code}</span>}
            {p.data.inactive && <Badge>{t('insights.reports.inactive')}</Badge>}
          </span>
          {p.data.node && <span className="text-xs text-ink-3">{p.data.node}</span>}
        </span>
      );
  }
  if (columnKind(column.type) === 'CUSTOMER') {
    const c = customerCellOfSchema.safeParse(value);
    if (c.success)
      return (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-ink-1">{c.data.name}</span>
          {c.data.code && <span className="text-xs text-ink-3">{c.data.code}</span>}
        </span>
      );
  }
  if (columnKind(column.type) === 'NODE') {
    const n = nodeCellSchema.safeParse(value);
    if (n.success) return <PlaceView name={n.data.name} code={n.data.code} below={n.data.level.label} gone={n.data.inactive ? t('insights.reports.nodeRemoved') : undefined} />;
  }
  if (columnKind(column.type) === 'SUBJECT') {
    const s = subjectCellSchema.safeParse(value);
    if (s.success)
      return (
        <PlaceView
          name={s.data.name}
          code={s.data.code}
          below={s.data.kind === 'USER' ? t('insights.reports.subject.USER') : s.data.kind === 'NODE' ? t('insights.reports.subject.NODE') : undefined}
          gone={s.data.inactive ? t(s.data.kind === 'NODE' ? 'insights.reports.nodeRemoved' : 'insights.reports.inactive') : undefined}
        />
      );
  }
  const text = cellText(value, column, f);
  return text ?? <span className="text-ink-3">—</span>;
}
