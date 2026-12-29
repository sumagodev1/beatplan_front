/**
 * Phase 11 W4 review of the customer export dialog (D1–D7): one key per content across closing and opening the
 * dialog, no old row count for new filters, names instead of ids, a refusal after closing is still said, a cancelled
 * direct download saves nothing, all filters and only them are sent, and the direct-only note before the start.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { useToasts } from '@/store/toast';
const api: Record<string, Mock<(...a: unknown[]) => unknown>> = { options: vi.fn(), request: vi.fn() };
vi.mock('./api', () => ({
  exportsApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          api[k](...a),
    },
  ),
}));
const list = vi.fn();
const exp = vi.fn();
const saved = vi.fn();
vi.mock('@/features/orgcore/api', async (orig) => {
  const m = await orig<typeof import('@/features/orgcore/api')>();
  return { ...m, customersApi: { ...m.customersApi, list: (...a: unknown[]) => list(...a), export: (...a: unknown[]) => exp(...a), verificationStates: async () => [] } };
});
vi.mock('@/features/platform/ui', async (orig) => ({ ...(await orig<typeof import('@/features/platform/ui')>()), saveDownload: (...a: unknown[]) => saved(...a) }));
vi.mock('@/features/orgcore/ui', async (orig) => {
  const m = await orig<typeof import('@/features/orgcore/ui')>();
  return { ...m, useP7: () => new Proxy({}, { get: () => true }), TerritorySelect: () => null, PersonSelect: () => null };
});
const { default: CustomersPage } = await import('@/features/orgcore/Customers');
const opts = {
  available: true,
  lists: ['CUSTOMERS'],
  formats: [
    { format: 'CSV', maxRows: 2e6 },
    { format: 'XLSX', maxRows: 2e6 },
  ],
  syncMaxRows: 10_000,
  maxWaiting: 10,
  keepDays: 7,
  monthlyRows: { used: 0, limit: 1e6 },
};
const pageOf = (total: number) => ({ rows: [{ id: 'c1', name: 'One', code: 'C1', status: 'ACTIVE', updatedAt: '2027-01-01T00:00:00Z' }], total, page: 1, pageSize: 25, hasMore: true });
const show = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <CustomersPage />
    </MemoryRouter>,
  );
const lost = () => new ApiError({ code: 'NETWORK_ERROR', message: 'x', status: 0 });
beforeEach(() => {
  api.options.mockResolvedValue(opts);
});
afterEach(() => {
  cleanup();
  [...Object.values(api), list, exp, saved].forEach((f) => f.mockReset());
  useToasts.setState({ items: [] });
});
const start = async () => {
  fireEvent.click(await screen.findByTestId('p7-cust-export'));
  await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
  await waitFor(() => expect(screen.getByTestId('list-export-start')).not.toBeDisabled());
  fireEvent.click(screen.getByTestId('list-export-start'));
};
describe('customers export', () => {
  it('D1 lost answer, dialog closed and opened again: the same operation id', async () => {
    list.mockResolvedValue(pageOf(20_000));
    api.request.mockRejectedValueOnce(lost()).mockResolvedValue({ job: { id: 'j' }, replayed: false });
    show('/org/customers?status=ACTIVE');
    await screen.findByText('One');
    await start();
    expect(await screen.findByTestId('list-export-may-have-started')).toHaveTextContent('It may have started');
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByTestId('list-export-start')).toBeNull());
    await start();
    await screen.findByTestId('list-export-started');
    expect(api.request.mock.calls[1][0]).toEqual(api.request.mock.calls[0][0]);
    expect(api.request.mock.calls[1][1]).toBe(api.request.mock.calls[0][1]);
  });
  it('D2 filter changed, the new list not there yet (or failed): no old number of rows', async () => {
    list.mockResolvedValueOnce(pageOf(3)).mockRejectedValue(lost());
    show('/org/customers?status=ACTIVE');
    await screen.findByText('One');
    fireEvent.change(screen.getByPlaceholderText(/Search name/), { target: { value: 'sharma' } });
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('p7-cust-export'));
    await screen.findByTestId('list-export-mode');
    expect(screen.queryByTestId('list-export-rows')).toBeNull();
  });
  it('D3 page loaded with a territory in the address: no raw id in the filter words', async () => {
    list.mockResolvedValue(pageOf(3));
    show('/org/customers?node=3f2a9c1e-1111-4222-8333-444455556666&user=9b2a9c1e-1111-4222-8333-444455556666');
    await screen.findByText('One');
    fireEvent.click(screen.getByTestId('p7-cust-export'));
    await screen.findByTestId('list-export-mode');
    expect(screen.getByTestId('list-export-filters').textContent).not.toMatch(/3f2a9c1e|9b2a9c1e/);
  });
  it('D4 closed while the start is on its way and it is refused: the person hears it', async () => {
    let no!: (e: unknown) => void;
    list.mockResolvedValue(pageOf(20_000));
    api.request.mockImplementation(() => new Promise((_r, j) => (no = j)));
    show('/org/customers');
    await screen.findByText('One');
    await start();
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await act(async () => no(new ApiError({ code: 'QUOTA_EXCEEDED', message: 'x', status: 409, details: { limitKey: 'export_rows_per_month', used: 1, limit: 1, requested: 2 } })));
    expect(useToasts.getState().items.length).toBeGreaterThan(0);
  });
  it('D5 a direct download cancelled in the dialog saves no file', async () => {
    let ok!: (e: unknown) => void;
    list.mockResolvedValue(pageOf(3));
    exp.mockImplementation(() => new Promise((r) => (ok = r)));
    show('/org/customers');
    await screen.findByText('One');
    fireEvent.click(screen.getByTestId('p7-cust-export'));
    await screen.findByTestId('list-export-mode');
    await waitFor(() => expect(screen.getByTestId('list-export-start')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('list-export-start'));
    await waitFor(() => expect(exp).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await act(async () => ok({ blob: new Blob(['a']), filename: 'c.csv' }));
    expect(saved).not.toHaveBeenCalled();
  });
  it('D6 control: all filters and only them are sent; a double press sends one id', async () => {
    list.mockResolvedValue(pageOf(20_000));
    api.request.mockResolvedValue({ job: { id: 'j' }, replayed: false });
    show('/org/customers?q=sh&status=ACTIVE&verification=NONE&type=T&class=A&category=C&priority=P&node=n1&user=u1&unassigned=true&sort=updatedAt&page=2');
    await screen.findByText('One');
    fireEvent.click(screen.getByTestId('p7-cust-export'));
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
    const b = screen.getByTestId('list-export-start');
    act(() => {
      b.click();
      b.click();
    });
    await screen.findByTestId('list-export-started');
    const { sort: _s, page: _p, pageSize: _z, ...seen } = list.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect((api.request.mock.calls[0][0] as { filters: unknown }).filters).toEqual(JSON.parse(JSON.stringify(seen)));
    expect(new Set(api.request.mock.calls.map((c) => c[1])).size).toBe(1);
  });
  it('D7 no right for background exports and a large list: the dialog says why it may be refused', async () => {
    list.mockResolvedValue(pageOf(150_000));
    api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 }));
    show('/org/customers');
    await screen.findByText('One');
    fireEvent.click(screen.getByTestId('p7-cust-export'));
    await screen.findByTestId('list-export-mode');
    expect(screen.queryByTestId('list-export-direct-only')).not.toBeNull();
  });
});
