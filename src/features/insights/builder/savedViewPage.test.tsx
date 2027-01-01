/** The page of a view when somebody else saved another question meanwhile (review of 9f910f7, P1): name and rows belong together. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import * as hooks from '@/hooks';
import { t } from '@/i18n';
import { SavedViewPage } from './SavedViewPage';

const Q = { dataset: 'customer', columns: [{ field: 'name' }], filters: [], groupBy: [], aggregates: [], rollups: [], sort: [] };
const V = (version: number, name: string) => ({
  id: 'v1', name, source: 'BUILDER', report: null, query: Q, withheld: false, owner: { id: 'o', name: 'Asha' }, mine: false, visibility: 'SHARED', roleIds: [], system: false,
  canEdit: true, canShare: true, version, updatedAt: '2026-12-31T06:00:00.000Z',
});
beforeEach(() => void vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => true, any: () => true, all: () => true, scope: () => 'ORG', scopeOf: () => 'ORG' }) as never));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** As beatplan_back: rows of the question as it is now; a change is answered with `query: null`, an old version with 409. */
async function show() {
  const server = { view: V(3, 'Open customers') };
  const runView = vi.fn(async (_id: string, page: number) => ({
    view: { id: 'v1', name: server.view.name, source: 'BUILDER', report: null }, report: null, restricted: false,
    builder: { columns: [{ key: 'name', label: 'Name', type: 'text', kind: 'FIELD' }], rows: [{ level: 0, cells: { name: `${server.view.name}, page ${page}` } }], totals: null, page, pageSize: 50, total: 120, limited: false, hiddenFields: [], restricted: false, period: null, chart: null },
  }));
  const updateView = vi.fn(async (_id: string, w: { version: number; name?: string }) => {
    if (w.version !== server.view.version) throw new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'VERSION_MISMATCH', version: server.view.version } as never });
    server.view = V(w.version + 1, w.name!);
    return { ...server.view, query: null };
  });
  const page = <SavedViewPage id="v1" base="/org/reports" builder exportsPath="/e" api={{ runView, updateView, view: async () => server.view } as never} />;
  render(<RouterProvider router={createMemoryRouter([{ path: '*', element: page }])} />);
  await screen.findByText('Open customers, page 1');
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  await screen.findByText('Open customers, page 2');
  return { server, runView };
}
const rename = async () => {
  fireEvent.click(screen.getByTestId('view-menu'));
  fireEvent.click(await screen.findByRole('menuitem', { name: t('insights.views.rename') }));
  fireEvent.change(screen.getByTestId('view-name'), { target: { value: 'Mine' } });
};
const heading = () => screen.getByRole('heading', { level: 1, hidden: true }).textContent;

it('refused (409): under the newer name are the newer rows, from page 1', async () => {
  const { server, runView } = await show();
  await rename();
  server.view = V(4, 'Closed customers');
  fireEvent.click(screen.getByTestId('view-save'));
  expect(await screen.findByText('Closed customers, page 1')).toBeInTheDocument();
  await waitFor(() => expect(heading()).toContain('Closed customers'));
  expect(screen.queryByText(/^Open customers, page/)).toBeNull();
  expect(runView.mock.calls.map((c) => c[1])).toEqual([1, 2, 1]);
  expect(server.view).toEqual(V(4, 'Closed customers'));
});

it('my own rename: the new name, the same rows and page, nothing asked again', async () => {
  const { runView } = await show();
  await rename();
  fireEvent.click(screen.getByTestId('view-save'));
  await waitFor(() => expect(heading()).toContain('Mine'));
  expect(screen.getByText('Open customers, page 2')).toBeInTheDocument();
  expect(runView).toHaveBeenCalledTimes(2);
});
