/**
 * Phase 11 §6.9 / §13.B7b 3 (W4): the export dialog of a list — direct download up to the server's `syncMaxRows`, a
 * background job above it (one operation id per content), the direct route when a job is not possible, formats with
 * PDF not available, the filters in force, the rows and the monthly rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { useToasts } from '@/store/toast';
import { useServerAuthz } from '@/store/serverMe';
import type { ExportOptions } from './schemas';

const api = { options: vi.fn(), request: vi.fn() };
vi.mock('./api', () => ({ exportsApi: { options: (...a: unknown[]) => api.options(...a), request: (...a: unknown[]) => api.request(...a) } }));
const saved = vi.fn();
vi.mock('@/features/platform/ui', async (orig) => ({ ...(await orig<typeof import('@/features/platform/ui')>()), saveDownload: (...a: unknown[]) => saved(...a) }));
const { ListExportDialog } = await import('./ListExportDialog');

const options: ExportOptions = {
  available: true,
  lists: ['CUSTOMERS'],
  formats: [
    { format: 'CSV', maxRows: 2_000_000 },
    { format: 'XLSX', maxRows: 2_000_000 },
  ],
  syncMaxRows: 10_000,
  maxWaiting: 10,
  keepDays: 7,
  monthlyRows: { used: 0, limit: 1_000_000 },
};
const direct = vi.fn();
/** The signed-in person's scopes for seeing and for exporting customers (from /auth/me `scopesByPermission`). */
const sameScopes = (view: string, exp: string) =>
  useServerAuthz.setState({
    authz: {
      userId: 'u1',
      permissions: ['customer.record.view', 'customer.record.export'],
      dataScope: view,
      scopes: { 'customer.record.view': { dataScope: view, maxDepth: null }, 'customer.record.export': { dataScope: exp, maxDepth: null } },
      channels: [],
      authzVersion: 1,
      roleKeys: [],
    } as never,
  });
const show = (rows: number | null, extra: { filterWords?: { label: string; value: string }[] } = {}) =>
  render(
    <MemoryRouter>
      <ListExportDialog
        open
        onClose={() => undefined}
        list="CUSTOMERS"
        listLabel="Customers"
        filters={{ status: 'ACTIVE' }}
        filterWords={extra.filterWords ?? [{ label: 'Status', value: 'Active' }]}
        rows={rows}
        direct={direct}
        directFileName={(f) => (f === 'XLSX' ? 'customers.xlsx' : 'customers.csv')}
        exportsPath="/org/reports/exports"
      />
    </MemoryRouter>,
  );

beforeEach(() => {
  api.options.mockResolvedValue(options);
  direct.mockResolvedValue({ blob: new Blob(['a']), filename: 'customers.csv' });
});
afterEach(() => {
  useServerAuthz.setState({ authz: null });
  Object.values(api).forEach((f) => f.mockReset());
  direct.mockReset();
  saved.mockReset();
  useToasts.setState({ items: [] });
});

describe('ListExportDialog', () => {
  it('a list up to syncMaxRows is downloaded at once in the chosen format; PDF is shown as not available', async () => {
    show(10_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    expect(screen.getByTestId('list-export-rows')).toHaveTextContent('10,000 rows will be exported');
    expect(screen.getByTestId('list-export-filters')).toHaveTextContent('Status: Active');
    expect(screen.getByText('The file has the same columns as the direct export.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /PDF/ })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Format' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Excel/ }));
    fireEvent.click(screen.getByTestId('list-export-start'));
    await waitFor(() => expect(direct).toHaveBeenCalledWith('XLSX'));
    expect(saved).toHaveBeenCalledTimes(1);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('one row is said in the singular; exact when the export right reaches as far as the view right', async () => {
    sameScopes('REPORTING_SUBTREE', 'REPORTING_SUBTREE');
    show(1);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    expect(screen.getByTestId('list-export-rows')).toHaveTextContent(/^1 row will be exported$/);
    expect(screen.queryByTestId('list-export-rows-why')).toBeNull();
  });

  it('an export right narrower than the view right: "up to" with the reason', async () => {
    sameScopes('ORG', 'REPORTING_SUBTREE');
    show(1200);
    expect(await screen.findByTestId('list-export-rows')).toHaveTextContent(/^Up to 1,200 rows will be exported$/);
    expect(screen.getByTestId('list-export-rows-why')).toHaveTextContent('The file has only the customers you may also export');
  });

  it('above syncMaxRows a background export starts with the filters; a second press after a lost answer sends the same operation id', async () => {
    api.request.mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'offline', status: 0 })).mockResolvedValue({ job: { id: 'j1' }, replayed: true });
    show(10_001);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
    expect(screen.getByTestId('list-export-mode')).toHaveTextContent('kept for 7 days');
    expect(screen.getByTestId('list-export-quota')).toHaveTextContent('Export rows this month: 0 of 10,00,000');
    fireEvent.click(screen.getByTestId('list-export-start'));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    expect(api.request.mock.calls[0][0]).toEqual({ source: { list: 'CUSTOMERS' }, filters: { status: 'ACTIVE' }, format: 'CSV' });
    await waitFor(() => expect(screen.getByTestId('list-export-start')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('list-export-start'));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
    expect(api.request.mock.calls[1][1]).toBe(api.request.mock.calls[0][1]);
    // The server already had it (same key): one sentence, no "started" and no toast next to it (review).
    const done = await screen.findByTestId('list-export-started');
    expect(done).toHaveTextContent('This export had already been started: you find it in my exports.');
    expect(done).not.toHaveTextContent('Export started');
    expect(screen.getByText('This export had already been started: you find it in my exports.')).toHaveFocus();
    expect(useToasts.getState().items).toHaveLength(0);
    expect(screen.getByTestId('list-export-open-list')).toHaveAttribute('href', '/org/reports/exports');
    expect(direct).not.toHaveBeenCalled();
  });

  it('a third format the server offers (PDF) appears by itself for a background export and is sent as chosen', async () => {
    api.options.mockResolvedValue({ ...options, formats: [...options.formats, { format: 'PDF', maxRows: 50_000 }] });
    api.request.mockResolvedValue({ job: { id: 'j1' }, replayed: false });
    show(20_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
    const pdf = screen.getByRole('radio', { name: /PDF/ });
    expect(pdf).toBeEnabled();
    expect(screen.queryByText('Not available yet')).toBeNull();
    fireEvent.click(pdf);
    fireEvent.click(screen.getByTestId('list-export-start'));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    expect(api.request.mock.calls[0][0]).toMatchObject({ format: 'PDF' });
  });

  it('PDF where the options name it: a small list chosen as PDF becomes a background export', async () => {
    api.options.mockResolvedValue({ ...options, formats: [...options.formats, { format: 'PDF', maxRows: 10_000 }] });
    api.request.mockResolvedValue({ job: { id: 'j1' }, replayed: false });
    show(50);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    fireEvent.click(screen.getByRole('radio', { name: /PDF/ }));
    expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job');
    fireEvent.click(screen.getByTestId('list-export-start'));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    expect(api.request.mock.calls[0][0]).toMatchObject({ format: 'PDF' });
    expect(direct).not.toHaveBeenCalled();
  });

  it('PDF has its own row limit: above it the format cannot be chosen and says why', async () => {
    sameScopes('ORG', 'ORG'); // exact rows: the limits block
    api.options.mockResolvedValue({ ...options, formats: [...options.formats, { format: 'PDF', maxRows: 10_000 }] });
    show(20_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
    const pdf = screen.getByRole('radio', { name: /PDF/ });
    expect(pdf).toBeDisabled();
    expect(screen.getByText('Up to 10,000 rows in this format: narrow the filters to use it')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /CSV/ })).toBeChecked();
  });

  it('no format can take the rows: said, no button', async () => {
    sameScopes('ORG', 'ORG'); // exact rows: the limits block
    api.options.mockResolvedValue({ ...options, formats: [{ format: 'PDF', maxRows: 10_000 }] });
    show(20_000);
    expect(await screen.findByTestId('list-export-no-format')).toBeInTheDocument();
    expect(screen.getByTestId('list-export-start')).toBeDisabled();
  });

  it('without background exports PDF is not offered (not available)', async () => {
    api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 }));
    show(50);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    expect(screen.getByRole('radio', { name: /PDF/ })).toBeDisabled();
    expect(screen.getByText('Not available yet')).toBeInTheDocument();
  });

  it('without the right to start a job (403) a large list is downloaded directly up to the direct route’s 100,000 rows', async () => {
    api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403, details: { permission: 'report.export.run' } }));
    show(50_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    expect(screen.getByTestId('list-export-mode')).toHaveTextContent('up to 1,00,000 rows');
    expect(screen.getByRole('dialog').textContent).not.toMatch(/up to 10,000 rows/);
    expect(screen.queryByTestId('list-export-direct-only')).toBeNull();
    expect(screen.getByTestId('list-export-start')).toBeEnabled();
  });

  it('without the right to start a job and more rows than the direct route sends: said before the start, no button', async () => {
    sameScopes('ORG', 'ORG'); // exact rows: the limits block
    api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 }));
    show(150_000);
    expect(await screen.findByTestId('list-export-direct-only')).toHaveTextContent('up to 1,00,000 rows');
    expect(screen.getByTestId('list-export-start')).toBeDisabled();
  });

  it('a plan without exports: the direct download, with the reason', async () => {
    api.options.mockResolvedValue({ ...options, available: false });
    show(50_000);
    expect(await screen.findByTestId('list-export-direct-only')).toHaveTextContent('not part of your organization’s plan');
    expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct');
  });

  it('the monthly rows left are not enough: a warning (the server decides); the refusal is shown in words', async () => {
    api.options.mockResolvedValue({ ...options, monthlyRows: { used: 995_000, limit: 1_000_000 } });
    api.request.mockRejectedValue(
      new ApiError({ code: 'QUOTA_EXCEEDED', message: 'x', status: 409, details: { limitKey: 'export_rows_per_month', used: 995_000, limit: 1_000_000, requested: 20_000 } }),
    );
    show(20_000);
    expect(await screen.findByTestId('list-export-quota-short')).toHaveTextContent('This export needs 20,000 rows, but 5,000 are left this month.');
    fireEvent.click(screen.getByTestId('list-export-start'));
    expect(await screen.findByText(/This month’s export rows are used up: 9,95,000 of 10,00,000 used, this export needs 20,000/)).toBeInTheDocument();
  });

  it('too many waiting and too many rows are said in words', async () => {
    api.request.mockRejectedValueOnce(new ApiError({ code: 'RATE_LIMITED', message: 'x', status: 429, details: { reason: 'TOO_MANY_WAITING', max: 10 } }));
    api.request.mockRejectedValueOnce(new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: { reason: 'TOO_MANY_ROWS', total: 3_000_000, max: 2_000_000 } }));
    show(20_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
    fireEvent.click(screen.getByTestId('list-export-start'));
    expect(await screen.findByText(/10 of your exports are already waiting/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('list-export-start')).not.toBeDisabled());
    fireEvent.click(screen.getByRole('radio', { name: /Excel/ }));
    fireEvent.click(screen.getByTestId('list-export-start'));
    expect(await screen.findByText(/More than 20,00,000 rows match these filters/)).toBeInTheDocument();
  });

  it('the export settings could not be loaded: a retry, and the direct download still works', async () => {
    api.options.mockRejectedValueOnce(new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 })).mockResolvedValue(options);
    show(20_000, { filterWords: [] });
    expect(await screen.findByTestId('list-export-options-error')).toBeInTheDocument();
    expect(screen.getByTestId('list-export-filters')).toHaveTextContent('No filters');
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
  });
});

/** Review of 83b947a M2 / S4 (reviewer's N1–N4): an export right that may reach fewer rows never blocks; the server decides. */
describe('ListExportDialog: rows that are only an upper bound', () => {
  const refused = () => api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 }));
  it('N1 sees 150 000, may export fewer, no background exports: the direct download stays possible, with a hint', async () => {
    sameScopes('ORG', 'REPORTING_SUBTREE');
    refused();
    show(150_000);
    expect(await screen.findByTestId('list-export-direct-only')).toHaveTextContent('can still fit');
    expect(screen.getByTestId('list-export-start')).not.toBeDisabled();
  });
  it('N2 sees 12 000, may export fewer: PDF (10 000) can be asked for, its limit said', async () => {
    sameScopes('ORG', 'REPORTING_SUBTREE');
    api.options.mockResolvedValue({ ...options, formats: [...options.formats, { format: 'PDF', maxRows: 10_000 }] });
    show(12_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job'));
    const pdf = screen.getByRole('radio', { name: /PDF/ });
    expect(pdf).not.toBeDisabled();
    fireEvent.click(pdf);
    expect(screen.getByTestId('list-export-formats')).toHaveTextContent('may have fewer rows than the list');
    expect(screen.getByTestId('list-export-start')).not.toBeDisabled();
  });
  it('N3 the same rights: above the direct limit the button stays off', async () => {
    sameScopes('ORG', 'ORG');
    refused();
    show(150_000);
    expect(await screen.findByTestId('list-export-direct-only')).toHaveTextContent('more rows than can be downloaded at once');
    expect(screen.getByTestId('list-export-start')).toBeDisabled();
  });
  it('N4 sees by territory, exports by reporting line (or the other way): never an exact number', async () => {
    sameScopes('REPORTING_SUBTREE', 'TERRITORY_SUBTREE');
    show(1200);
    expect(await screen.findByTestId('list-export-rows')).toHaveTextContent('Up to');
    cleanup();
    sameScopes('TERRITORY_SUBTREE', 'REPORTING_SUBTREE');
    show(1200);
    expect(await screen.findByTestId('list-export-rows')).toHaveTextContent('Up to');
  });
  it('no per-permission scopes (older server, browser sample): one scope for both, exact rows, limits block', async () => {
    useServerAuthz.setState({ authz: null });
    api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 }));
    show(150_000);
    expect(await screen.findByTestId('list-export-rows')).not.toHaveTextContent('Up to');
    expect(screen.getByTestId('list-export-start')).toBeDisabled();
  });
  it('exporting the whole organization: exact, whatever the view', async () => {
    sameScopes('TERRITORY_SUBTREE', 'ORG');
    show(1200);
    expect(await screen.findByTestId('list-export-rows')).not.toHaveTextContent('Up to');
  });
});
