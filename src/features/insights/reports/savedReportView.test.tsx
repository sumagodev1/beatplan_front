/** A report opened from a saved view: what somebody else saved meanwhile is never replaced silently (review of a22af9f, W2). */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reloadAll } from '@/api/saveEvents';
import * as hooks from '@/hooks';
import { t } from '@/i18n';
import { ReportPage } from './ReportPage';
import { reportDefinitionSchema, reportResultSchema } from './schemas';

const C = [{ key: 'label', label: 'Name', type: 'TEXT', sortable: true, total: false }];
const def = reportDefinitionSchema.parse({
  code: 'RPT-01', title: 'Attendance', description: null, group: { code: 'v', label: 'V' }, subject: 'PERSON', columns: C, defaultColumns: ['label'], hiddenFields: [],
  defaultSort: { key: 'label', dir: 'ASC' }, defaultPeriod: 'THIS_MONTH', maxDays: 366, fileMaxDays: 366, pickers: [], includeInactive: false, filters: [], pageSizes: [25], detail: null,
});
const answer = reportResultSchema.parse({
  code: 'RPT-01', title: 'Attendance', period: { from: '2026-12-01', to: '2026-12-31' }, currency: 'INR', columns: C, rows: [], totals: { cells: {} }, tiles: [], chart: null,
  pagination: { page: 1, pageSize: 25, total: 0 }, generatedAt: '2026-12-31T10:00:00.000Z', asOf: '2026-12-31T10:00:00.000Z',
});
const V = (version: number, preset: string) => ({
  id: 'v1', name: 'Week', source: 'STANDARD', report: 'RPT-01', query: { filters: { period: { preset } } }, withheld: false, owner: { id: 'o', name: 'Asha' }, mine: false,
  visibility: 'SHARED', roleIds: [], system: false, canEdit: true, canShare: true, version, updatedAt: '2026-12-31T06:00:00.000Z',
});

beforeEach(() => void vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => true, any: () => true, all: () => true, scope: () => 'ORG', scopeOf: () => 'ORG' }) as never));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show() {
  const server = { view: V(3, 'THIS_MONTH') };
  const view = vi.fn(async () => server.view);
  const updateView = vi.fn(async (_id: string, w: { version: number }) => (server.view = V(w.version + 1, 'LAST_WEEK')));
  const fetchOptions = async () => ({ available: true, items: [], page: 1, hasMore: false });
  const page = <ReportPage code="RPT-01" backTo="/org/reports" backLabel="R" api={{ definition: async () => def, run: async () => answer } as never} viewsApi={{ view, updateView } as never} fetchOptions={fetchOptions as never} />;
  const router = createMemoryRouter([{ path: '*', element: page }], { initialEntries: ['/org/reports/view/RPT-01?period=LAST_WEEK&view=v1'] });
  render(<RouterProvider router={router} />);
  const again = async () => {
    const n = view.mock.calls.length;
    act(() => reloadAll());
    await waitFor(() => expect(view.mock.calls.length).toBeGreaterThan(n));
    await act(async () => {});
  };
  return { server, updateView, router, again };
}

it('somebody saved meanwhile: said, my save still names the version I started from, and theirs comes when I ask for it', async () => {
  const { server, updateView, router, again } = show();
  await screen.findByTestId('view-save-changes');
  expect(screen.queryByTestId('report-view-newer')).toBeNull();
  server.view = V(4, 'TODAY');
  updateView.mockRejectedValue(new Error('changed meanwhile'));
  await again();
  expect(await screen.findByTestId('report-view-newer')).toHaveTextContent(t('insights.builder.newer'));
  expect(router.state.location.search).toContain('LAST_WEEK');
  fireEvent.click(screen.getByTestId('view-save-changes'));
  await waitFor(() => expect(updateView).toHaveBeenCalled());
  expect(updateView.mock.calls[0]![1]).toMatchObject({ version: 3 });
  expect(screen.getByTestId('report-view-newer')).toBeTruthy();
  fireEvent.click(screen.getByTestId('report-view-load-newer'));
  await waitFor(() => expect(router.state.location.search).toContain('TODAY'));
  expect(screen.queryByTestId('report-view-newer')).toBeNull();
  expect(screen.queryByTestId('view-save-changes')).toBeNull();
});

it('my own save is not somebody else’s: nothing said, and the next save names the new version', async () => {
  const { updateView, again } = show();
  fireEvent.click(await screen.findByTestId('view-save-changes'));
  await waitFor(() => expect(screen.queryByTestId('view-save-changes')).toBeNull());
  await again();
  expect(updateView).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('report-view-newer')).toBeNull();
});
