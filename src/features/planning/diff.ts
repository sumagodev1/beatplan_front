/** §11.1 change diff → readable lines (shared by the diff table and tests). */
import type { ChangeDiff, PlanItem } from './schemas';

export const DIFF_TONE = { ADDED: 'green', REMOVED: 'red', MOVED: 'blue', CHANGED: 'amber' } as const;
type Kind = keyof typeof DIFF_TONE;
export interface DiffLine {
  kind: Kind;
  what: string;
  fields: string[];
  fromDate: string | null;
  toDate: string | null;
  fromSequence: number | null;
  toSequence: number | null;
}
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const num = (v: unknown) => (typeof v === 'number' ? v : null);

/** Diff → readable lines (exported for tests). */
export function diffLines(diff: ChangeDiff, items: readonly PlanItem[] = []): DiffLine[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const label = (i: PlanItem | undefined, fallback: Record<string, unknown> = {}) =>
    i?.customerName ?? i?.title ?? str(fallback.customerName) ?? str(fallback.title) ?? str(fallback.customerId) ?? '—';
  return [
    ...diff.add.map((a): DiffLine => ({ kind: 'ADDED', what: label(undefined, a), fields: [], fromDate: null, toDate: str(a.date), fromSequence: null, toSequence: num(a.sequence) })),
    ...diff.remove.map((id): DiffLine => {
      const i = byId.get(id);
      return { kind: 'REMOVED', what: label(i), fields: [], fromDate: i?.date ?? null, toDate: null, fromSequence: i?.sequence ?? null, toSequence: null };
    }),
    ...diff.update.map((u): DiffLine => {
      const i = byId.get(u.id);
      const moved = 'date' in u.patch || 'sequence' in u.patch;
      return {
        kind: moved ? 'MOVED' : 'CHANGED',
        what: label(i),
        fields: Object.keys(u.patch).filter((k) => k !== 'date' && k !== 'sequence'),
        fromDate: i?.date ?? null,
        toDate: str(u.patch.date) ?? i?.date ?? null,
        fromSequence: i?.sequence ?? null,
        toSequence: num(u.patch.sequence) ?? i?.sequence ?? null,
      };
    }),
  ];
}
export const diffSize = (d: ChangeDiff) => d.add.length + d.remove.length + d.update.length;
