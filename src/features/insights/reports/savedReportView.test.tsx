/** A report opened from a saved view: what somebody else saved meanwhile is never replaced silently (review of a22af9f, W2). */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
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
const V = (version: number, preset: string, more = {}) => ({
  id: 'v1', name: 'Week', source: 'STANDARD', report: 'RPT-01', query: { filters: { period: { preset } } }, withheld: false, owner: { id: 'o', name: 'Asha' }, mine: false,
  visibility: 'SHARED', roleIds: [], system: false, canEdit: true, canShare: true, version, updatedAt: '2026-12-31T06:00:00.000Z', ...more,
});

beforeEach(() => void vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => true, any: () => true, all: () => true, scope: () => 'ORG', scopeOf: () => 'ORG' }) as never));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Change = { version: number; name?: string; query?: unknown; share?: { visibility: string; roleIds: string[] } };
/** As beatplan_back answers: only reading a view gives its question, a change is answered with `query: null`; an old version is 409. */
function show(saved = 'THIS_MONTH') {
  const server = { view: V(3, saved) as Record<string, unknown> & { version: number } };
  const view = vi.fn(async () => server.view);
  const updateView = vi.fn(async (_id: string, { version, share, ...w }: Change) => {
    if (version !== server.view.version) throw new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'VERSION_MISMATCH', version: server.view.version } as never });
    server.view = { ...server.view, ...w, ...share, version: version + 1 };
    return { ...server.view, query: null, withheld: false };
  });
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
  await again();
  expect(await screen.findByTestId('report-view-newer')).toHaveTextContent(t('insights.builder.newer'));
  expect(router.state.location.search).toContain('LAST_WEEK');
  fireEvent.click(screen.getByTestId('view-save-changes'));
  await waitFor(() => expect(updateView).toHaveBeenCalled());
  expect(updateView.mock.calls[0]![1]).toMatchObject({ version: 3 });
  expect(server.view.version).toBe(4);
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

const openMenu = async (key: 'insights.views.rename' | 'insights.views.share') => {
  fireEvent.click(await screen.findByTestId('view-menu'));
  fireEvent.click(await screen.findByRole('menuitem', { name: t(key) }));
};
const rename = async (name: string) => {
  await openMenu('insights.views.rename');
  fireEvent.change(screen.getByTestId('view-name'), { target: { value: name } });
  fireEvent.click(screen.getByTestId('view-save'));
};

it('renamed only: nothing is left to save; with a change of mine on screen it still is, under the new version', async () => {
  const { updateView } = show('LAST_WEEK');
  await screen.findByTestId('view-menu');
  await rename('Other');
  expect(await screen.findByText('Other')).toBeTruthy();
  expect(screen.queryByTestId('view-save-changes')).toBeNull();
  cleanup();
  const two = show();
  await screen.findByTestId('view-save-changes');
  await rename('Other');
  expect(await screen.findByText('Other')).toBeTruthy();
  fireEvent.click(screen.getByTestId('view-save-changes'));
  await waitFor(() => expect(screen.queryByTestId('view-save-changes')).toBeNull());
  expect(updateView.mock.calls.map((c) => c[1].version)).toEqual([3]);
  expect(two.updateView.mock.calls.map((c) => c[1].version)).toEqual([3, 4]);
});

it('refused because somebody saved meanwhile (409): their version is offered at once', async () => {
  const { server } = show();
  await screen.findByTestId('view-save-changes');
  server.view = V(4, 'TODAY');
  fireEvent.click(screen.getByTestId('view-save-changes'));
  expect(await screen.findByTestId('report-view-newer')).toBeTruthy();
  expect(server.view).toEqual(V(4, 'TODAY'));
});

it('somebody else’s shared view to only its owner: asked first, Back changes nothing, then the page is left', async () => {
  const { server, updateView, router } = show();
  await openMenu('insights.views.share');
  fireEvent.click(screen.getByRole('radio', { name: t('insights.views.onlyOwner', { name: 'Asha' }) }));
  fireEvent.click(screen.getByTestId('view-save'));
  expect(screen.getByTestId('view-private-ask')).toHaveTextContent(t('insights.views.takeAwayAsk', { name: 'Asha' }));
  fireEvent.click(screen.getByTestId('view-private-confirm'), { detail: 2 });
  fireEvent.click(screen.getByTestId('view-private-back'));
  expect(updateView).not.toHaveBeenCalled();
  expect(screen.getByTestId('view-save')).toHaveFocus();
  fireEvent.click(screen.getByTestId('view-save'));
  fireEvent.click(screen.getByTestId('view-private-confirm'));
  await waitFor(() => expect(router.state.location.search).toBe('?tab=shared'));
  expect(server.view).toMatchObject({ visibility: 'PRIVATE', roleIds: [] });
});
