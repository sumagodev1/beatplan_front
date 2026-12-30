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
])('N1 a week half a year ago (%s)', async (_n, order) => {
  const on = vi.fn();
  render(<P on={on} />);
  const d: Record<string, string> = { from: '2026-06-08', to: '2026-06-14' };
  for (const k of order) type('period-' + k, d[k]!);
  await waitFor(() => expect(on).toHaveBeenLastCalledWith({ from: '2026-06-08', to: '2026-06-14' }));
});
const v = { code: 'a', label: 'A', unit: 'COUNT', direction: 'UP', value: '1.00', definitionVersion: 1 };
it('N2 going back from an empty page never says there is nothing', async () => {
  let total = 130;
  const f = vi.fn(async (r: { page?: number }) => {
    await new Promise((x) => setTimeout(x, 30));
    if ((r.page ?? 1) < 1) throw new Error('page 0');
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
      rows: Array.from({ length: n }, (_, i) => ({ key: { kind: 'USER', id: 'u' + (from + i), code: null, name: 'P' + (from + i) }, values: [v] })),
      totals: [v],
      pagination: { page: r.page ?? 1, pageSize: 100, total },
    } as never;
  });
  render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" fetchBreakdown={f} />);
  await screen.findAllByTestId('pb-row');
  total = 90;
  const seen: string[] = [];
  const o = new MutationObserver(() => {
    if (/no .*period|nothing|no figures/i.test(document.body.textContent ?? '')) seen.push(document.body.textContent!.slice(0, 80));
  });
  o.observe(document.body, { childList: true, subtree: true, characterData: true });
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  await waitFor(() => expect(f).toHaveBeenCalledTimes(3), { timeout: 4000 });
  await waitFor(() => expect(screen.queryAllByTestId('pb-row')).toHaveLength(90), { timeout: 6000 });
  o.disconnect();
  expect(seen).toEqual([]);
}, 20000);
