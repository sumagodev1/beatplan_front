/** Exceptions ticked on two pages: the button and the dialog mean the same ones; other filters untick them (review X1). */
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const m = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('./api', async (o) => {
  const real = await o<Record<string, object>>();
  return { ...real, exceptionsApi: { ...real.exceptionsApi, list: m.list, carryForwards: async () => ({ rows: [], total: 0 }) } };
});
vi.mock('./adapters', async (o) => ({ ...(await o<object>()), openExceptionCounts: async () => ({ total: 2, mine: 0, escalated: 0, byKind: {} }) }));
vi.mock('./ui', async (o) => {
  const all = new Proxy({}, { get: () => true });
  return { ...(await o<object>()), useP8: () => all };
});
import ExceptionsPage from './Exceptions';

const row = (id: string) => ({
  id, date: '2026-12-30', kind: 'MISSED', status: 'OPEN', userId: 'u', userName: `Person ${id}`, customerId: 'c', customerName: `Shop ${id}`, reasonCode: null, remark: null,
  carryForwardCount: 0, escalationLevel: 0, ownerName: null, pendingAction: null, actions: [], source: 'X', version: 1,
  availableActions: [{ action: 'CANCEL', labels: { en: 'Cancel' }, reasonRequired: false, dateRequired: false, userRequired: false }],
});
const tick = () => fireEvent.click(screen.getByTestId('p8-exc-list').querySelector('tbody input[type=checkbox]')!);

beforeEach(() => {
  m.list.mockImplementation(async (q: { page: number }) => ({ rows: [row(q.page === 1 ? 'one' : 'two')], page: q.page, pageSize: 1, total: 2, hasMore: q.page === 1 }));
});
const show = async () => {
  render(
    <MemoryRouter>
      <ExceptionsPage />
    </MemoryRouter>,
  );
  await screen.findByText('Shop one');
  tick();
};

it('one ticked on page 1 and one on page 2: both are in the dialog', async () => {
  await show();
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  await screen.findByText('Shop two');
  tick();
  expect(screen.getByTestId('p8-exc-bulk')).toHaveTextContent(/2 selected/);
  fireEvent.click(screen.getByTestId('p8-exc-bulk-CANCEL'));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Shop one');
  expect(dialog).toHaveTextContent('Shop two');
});

it('another status: nothing is ticked any more, and no row of the filter before can be ticked while it loads', async () => {
  await show();
  expect(screen.getByTestId('p8-exc-bulk')).toBeInTheDocument();
  m.list.mockImplementation(() => new Promise(() => undefined));
  const status = screen.getByTestId('p8-exc-status');
  fireEvent.change(status.matches('select') ? status : status.querySelector('select')!, { target: { value: 'ALL' } });
  await waitFor(() => expect(m.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined })));
  await act(async () => undefined);
  expect(screen.queryByTestId('p8-exc-bulk')).toBeNull();
  expect(screen.queryByTestId('p8-exc-list')).toBeNull();
});
