/**
 * Phase 11 §6.9 / §13.B7b 3 (W4): the export dialog of a list — direct download up to the server's `syncMaxRows`, a
 * background job above it (one operation id per content), the direct route when a job is not possible, formats with
 * PDF not available, the filters in force, the rows and the monthly rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { useToasts } from '@/store/toast';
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

  it('one row is said in the singular', async () => {
    show(1);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    expect(screen.getByTestId('list-export-rows')).toHaveTextContent(/^1 row will be exported$/);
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
    expect(await screen.findByTestId('list-export-started')).toHaveTextContent('Export started');
    expect(screen.getByText('Export started')).toHaveFocus();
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

  it('without the right to start a job (403) a large list uses the direct download and says so before the start', async () => {
    api.options.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403, details: { permission: 'report.export.run' } }));
    show(50_000);
    await waitFor(() => expect(screen.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct'));
    expect(screen.getByTestId('list-export-direct-only')).toHaveTextContent('up to 10,000 rows');
    expect(screen.getByTestId('list-export-mode')).toHaveTextContent('up to 10,000 rows');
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
