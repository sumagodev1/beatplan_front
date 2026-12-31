/**
 * Phase 11 §6 / §13.B7b (W4): my exports — every state of a job, what can be done with it, the messages when one
 * becomes ready or fails, and the states of the page (loading, empty, error, no permission, module off, not in plan).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { useToasts } from '@/store/toast';
import { exportJobSchema, type ExportJob, type ExportOptions } from './schemas';

const api = { list: vi.fn(), options: vi.fn(), cancel: vi.fn(), download: vi.fn(), repeat: vi.fn() };
vi.mock('./api', () => ({
  exportsApi: new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          (api as Record<string, (...x: unknown[]) => unknown>)[k](...a),
    },
  ),
}));
const { default: ExportsPage } = await import('./ExportsPage');

const job = (p: Partial<ExportJob> = {}): ExportJob => ({
  id: 'j1',
  source: { list: 'CUSTOMERS' },
  filters: { status: 'ACTIVE' },
  locale: 'en',
  info: [{ label: 'Status', value: 'Active' }],
  title: 'Customers',
  format: 'CSV',
  status: 'RUNNING',
  reason: null,
  waiting: null,
  rows: 500,
  totalRows: 2000,
  totalEstimated: false,
  orderApplied: 'REQUESTED',
  sizeBytes: null,
  fileName: 'customers-2027-01-11.csv',
  canRepeat: true,
  createdAt: '2027-01-11T05:00:00.000Z',
  startedAt: '2027-01-11T05:00:01.000Z',
  finishedAt: null,
  expiresAt: null,
  ...p,
});
const options: ExportOptions = {
  available: true,
  lists: ['CUSTOMERS'],
  formats: [{ format: 'CSV', maxRows: 2_000_000 }],
  syncMaxRows: 10_000,
  maxWaiting: 10,
  keepDays: 7,
  monthlyRows: { used: 1200, limit: 1_000_000 },
};
const future = new Date(Date.now() + 86_400_000).toISOString();

const show = () =>
  render(
    <MemoryRouter>
      <ExportsPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  api.options.mockResolvedValue(options);
});
afterEach(() => {
  // unmount first: a page still polling must not call the mocks once they are reset
  cleanup();
  vi.useRealTimers();
  Object.values(api).forEach((f) => f.mockReset());
  useToasts.setState({ items: [] });
});

describe('ExportsPage', () => {
  it('each state in words: waiting, being created with progress, busy database, ready, expired, cancelled, failed with its reason', async () => {
    api.list.mockResolvedValue([
      job({ id: 'q', status: 'QUEUED', rows: 0 }),
      job({ id: 'r' }),
      job({ id: 'b', waiting: 'DATABASE_BUSY' }),
      job({ id: 'd', status: 'READY', rows: 2000, sizeBytes: 300_000, expiresAt: future, finishedAt: '2027-01-11T05:01:00.000Z' }),
      job({ id: 'e', status: 'EXPIRED', reason: 'SCOPE_CHANGED', rows: 2000 }),
      job({ id: 'c', status: 'CANCELLED', reason: 'BY_USER', finishedAt: '2027-01-11T05:01:00.000Z' }),
      job({ id: 'f', status: 'FAILED', reason: 'TOO_MANY_SUBJECTS', finishedAt: '2027-01-11T05:01:00.000Z' }),
      job({ id: 'u', status: 'FAILED', reason: 'SOMETHING_NEW', canRepeat: false }),
    ]);
    show();
    const card = async (id: string) => within(await screen.findByTestId(`export-${id}`));
    expect((await card('q')).getByTestId('export-stage')).toHaveTextContent('Waiting for its turn');
    const r = await card('r');
    expect(r.getByTestId('export-stage')).toHaveTextContent('Being created');
    expect(r.getByTestId('export-progress')).toHaveTextContent('500 of 2,000 rows');
    expect(r.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    expect(r.queryByTestId('export-busy')).toBeNull();
    const b = await card('b');
    expect(b.getByTestId('export-stage')).toHaveTextContent('Waiting: the database is busy');
    expect(b.getByTestId('export-busy')).toHaveTextContent('It goes on by itself');
    const d = await card('d');
    expect(d.getByTestId('export-rows')).toHaveTextContent('2,000 rows · 293 KB');
    expect(d.getByTestId('export-until')).toBeInTheDocument();
    expect(d.getByRole('button', { name: 'Download customers-2027-01-11.csv' })).toBeInTheDocument();
    expect(d.queryByTestId('export-cancel')).toBeNull();
    const e = await card('e');
    expect(e.getByTestId('export-reason')).toHaveTextContent('What you may see changed, so the file was removed');
    expect(e.getByTestId('export-repeat')).toBeInTheDocument();
    expect(e.queryByTestId('export-download')).toBeNull();
    expect((await card('c')).getByTestId('export-reason')).toHaveTextContent('You cancelled it.');
    const f = await card('f');
    expect(f.getByTestId('export-stage')).toHaveTextContent('Failed');
    expect(f.getByTestId('export-reason')).toHaveTextContent(/too many people and customers/i);
    const u = await card('u');
    expect(u.getByTestId('export-reason')).toHaveTextContent('The file could not be created.');
    expect(u.queryByTestId('export-repeat')).toBeNull();
    expect(screen.getByTestId('export-r')).toHaveAttribute('data-stage', 'RUNNING');
    expect(screen.getByTestId('exports-monthly')).toHaveTextContent('Export rows this month: 1,200 of 10,00,000');
    expect(screen.getByRole('list', { name: 'Your exports, newest first' })).toBeInTheDocument();
  });

  it('a job that becomes ready while the page is open is said once (toast and live region); cancel and download', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.list.mockResolvedValueOnce([job()]).mockResolvedValue([job({ status: 'READY', rows: 2000, sizeBytes: 2048, expiresAt: future })]);
    show();
    await screen.findByTestId('export-cancel');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    await waitFor(() => expect(screen.getByTestId('exports-said')).toHaveTextContent('Your export customers-2027-01-11.csv is ready'));
    expect(useToasts.getState().items.filter((x) => x.tone === 'success')).toHaveLength(1);
    api.download.mockResolvedValue({ url: 'data:text/csv,a', expiresAt: future, fileName: 'customers.csv' });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fireEvent.click(screen.getByTestId('export-download'));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(api.download).toHaveBeenCalledWith('j1');
    click.mockRestore();
  });

  it('download refused because access changed: the message, and the list shows the job to create again', async () => {
    api.list.mockResolvedValueOnce([job({ status: 'READY', rows: 2000, sizeBytes: 2048, expiresAt: future })]).mockResolvedValue([job({ status: 'EXPIRED', reason: 'SCOPE_CHANGED', rows: 2000 })]);
    api.download.mockRejectedValue(new ApiError({ code: 'EXPORT_SCOPE_CHANGED', message: 'x', status: 403 }));
    show();
    fireEvent.click(await screen.findByTestId('export-download'));
    await waitFor(() => expect(useToasts.getState().items.some((x) => /What you may see has changed/.test(x.title + (x.description ?? '')))).toBe(true));
    await screen.findByTestId('export-repeat');
  });

  it('create it again: one operation id per press of the same job; a lost answer is sent again with the same id', async () => {
    api.list.mockResolvedValue([job({ status: 'FAILED', reason: 'TIME_LIMIT' })]);
    api.repeat.mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'offline', status: 0 })).mockResolvedValue({ job: job({ id: 'j2', status: 'QUEUED' }), replayed: true });
    show();
    fireEvent.click(await screen.findByTestId('export-repeat'));
    await waitFor(() => expect(api.repeat).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('export-repeat')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('export-repeat'));
    await waitFor(() => expect(api.repeat).toHaveBeenCalledTimes(2));
    expect(api.repeat.mock.calls[1][1]).toBe(api.repeat.mock.calls[0][1]);
  });

  it('page states: empty with the way to a list, error with retry, no permission, module off, plan without exports', async () => {
    api.list.mockResolvedValue([]);
    const { unmount } = show();
    expect(await screen.findByTestId('insight-empty')).toHaveTextContent('You have no exports yet');
    expect(screen.getByRole('link', { name: /Go to Customers/i })).toHaveAttribute('href', '/org/customers');
    unmount();

    api.list.mockRejectedValueOnce(new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 })).mockResolvedValue([job()]);
    const second = show();
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    await screen.findByTestId('export-j1');
    second.unmount();

    api.list.mockRejectedValue(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403, details: { permission: 'report.export.run' } }));
    const third = show();
    await screen.findByTestId('insight-denied');
    third.unmount();

    api.list.mockRejectedValue(new ApiError({ code: 'MODULE_NOT_ENABLED', message: 'x', status: 403 }));
    const fourth = show();
    await screen.findByTestId('insight-module-off');
    fourth.unmount();

    api.list.mockResolvedValue([job({ status: 'READY', rows: 1, sizeBytes: 10, expiresAt: future })]);
    api.options.mockResolvedValue({ ...options, available: false });
    show();
    expect(await screen.findByTestId('exports-not-in-plan')).toHaveTextContent('not part of your organization’s plan');
    await screen.findByTestId('export-download');
  });

  it('files of reports, views and queries are listed with those of lists; a source, format or state of a later server too (GAPS 2026-12-31)', async () => {
    // as the server sends them, read with the schema of the list
    const raw = [
      { ...job({ id: 'l' }), source: { list: 'CUSTOMERS' } },
      { ...job({ id: 'r', title: 'Attendance' }), source: { report: 'RPT-01' } },
      { ...job({ id: 'v', title: 'My week' }), source: { view: '0b0f2c5e-2a53-4a43-9d86-6e0d7f1f6f11' } },
      { ...job({ id: 'q', title: 'Visits' }), source: { query: { dataset: 'visit', columns: [{ field: 'date' }] } } },
      { ...job({ id: 'n', title: 'Later' }), source: { somethingNew: 1 }, format: 'ODS', status: 'PAUSED', orderApplied: 'LATER' },
    ];
    api.list.mockResolvedValue(raw.map((x) => exportJobSchema.parse(x)));
    show();
    expect(await screen.findByRole('heading', { name: 'Attendance' })).toBeInTheDocument();
    for (const name of ['Customers', 'My week', 'Visits', 'Later']) expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    const later = within(screen.getByTestId('export-n'));
    expect(later.getByTestId('export-stage')).toHaveTextContent('State not known');
    expect(later.getByText(/ODS/)).toBeInTheDocument();
    expect(later.queryAllByRole('button')).toEqual([]);
  });
});
