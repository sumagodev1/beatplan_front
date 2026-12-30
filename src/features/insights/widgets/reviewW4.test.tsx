import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PeriodPicker } from '../PeriodPicker';
import { PeopleBreakdown } from './PeopleBreakdown';
import type { Period } from '../types';
function P({ on }: { on: (p: Period) => void }) {
  const [v, set] = useState<Period>({ from: '2026-12-28', to: '2027-01-03' });
  return (
    <PeriodPicker
      value={v}
      today="2026-12-29"
      weekStart={1}
      onChange={(p) => {
        set(p);
        on(p);
      }}
    />
  );
}
const type = (id: string, v: string) => {
  const i = screen.getByTestId(id);
  fireEvent.change(i, { target: { value: v } });
  fireEvent.blur(i);
};
it.each([
  ['from first', ['from', 'to']],
  ['to first', ['to', 'from']],
])('P1 a week more than a year ago can be chosen (%s)', async (_n, order) => {
  const on = vi.fn();
  render(<P on={on} />);
  const d: Record<string, string> = { from: '2025-10-06', to: '2025-10-12' };
  for (const k of order) type(`period-${k}`, d[k]!);
  await waitFor(() => expect(on).toHaveBeenLastCalledWith({ from: '2025-10-06', to: '2025-10-12' }));
});
it('P0 control: a week a month ago', async () => {
  const on = vi.fn();
  render(<P on={on} />);
  type('period-from', '2026-11-02');
  type('period-to', '2026-11-08');
  await waitFor(() => expect(on).toHaveBeenLastCalledWith({ from: '2026-11-02', to: '2026-11-08' }));
});
const v = { code: 'a', label: 'A', unit: 'COUNT', direction: 'UP', value: '1.00', definitionVersion: 1 };
it('G1 page 2 has become empty meanwhile: the list goes back to a page with rows', async () => {
  let total = 130;
  const f = vi.fn(async (r: { page?: number }) => {
    const from = ((r.page ?? 1) - 1) * 100;
    const n = Math.max(0, Math.min(100, total - from));
    return {
      subject: { kind: 'ORG' },
      period: { from: '2027-01-04', to: '2027-01-10', kind: 'WEEK', running: false, closed: false },
      currency: 'INR',
      generatedAt: 'x',
      asOf: 'x',
      omitted: [],
      columns: [{ code: 'a', label: 'A', unit: 'COUNT', direction: 'UP' }],
      rows: Array.from({ length: n }, (_, i) => ({ key: { kind: 'USER', id: `u${from + i}`, code: null, name: `P${from + i}` }, values: [v] })),
      totals: [v],
      pagination: { page: r.page ?? 1, pageSize: 100, total },
    } as never;
  });
  render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" fetchBreakdown={f} />);
  expect(await screen.findAllByTestId('pb-row')).toHaveLength(100);
  total = 90;
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  await waitFor(() => expect(screen.queryAllByTestId('pb-row').length).toBeGreaterThan(0), { timeout: 1500 });
});
