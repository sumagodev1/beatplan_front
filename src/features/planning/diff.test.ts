/** §11.1 change diff in words: added / removed / moved / changed lines named from the plan's items. */
import { describe, expect, it } from 'vitest';
import { diffLines } from './diff';
import { changeDiffSchema, planItemSchema } from './schemas';

const item = (id: string, name: string, date: string, sequence: number) =>
  planItemSchema.parse({ id, planId: 'p', itemType: 'VISIT', customerName: name, date, sequence, source: 'MANUAL', state: 'PLANNED', version: 1 });

describe('diffLines', () => {
  it('names removed, moved and changed items from the plan; added rows from the request', () => {
    const items = [item('a', 'Asha Stores', '2026-12-17', 1), item('b', 'Bala Traders', '2026-12-17', 2), item('c', 'Chetan Mart', '2026-12-18', 1)];
    const diff = changeDiffSchema.parse({
      add: [{ itemType: 'VISIT', customerId: 'x', customerName: 'New Shop', date: '2026-12-19', sequence: 1 }],
      remove: ['a'],
      update: [
        { id: 'b', patch: { date: '2026-12-18', sequence: 2 } },
        { id: 'c', patch: { purposeCode: 'ORDER' } },
      ],
    });
    const lines = diffLines(diff, items);
    expect(lines.map((l) => [l.kind, l.what])).toEqual([
      ['ADDED', 'New Shop'],
      ['REMOVED', 'Asha Stores'],
      ['MOVED', 'Bala Traders'],
      ['CHANGED', 'Chetan Mart'],
    ]);
    expect(lines[2]).toMatchObject({ fromDate: '2026-12-17', toDate: '2026-12-18', toSequence: 2 });
    expect(lines[3].fields).toEqual(['purposeCode']);
  });
  it('an empty or missing diff gives no lines', () => {
    expect(diffLines(changeDiffSchema.parse({}))).toEqual([]);
  });
});
