/** The rows behind a row (§4.2a no. 9): their file names the row, and "Back to groups" finds the groups as they were. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as hooks from '@/hooks';
import { t } from '@/i18n';
import { exportsApi } from '../exports/api';
import { ReportPage } from './ReportPage';
import { reportDefinitionSchema, reportResultSchema } from './schemas';

const C = [
  { key: 'label', label: 'Outcome', type: 'TEXT', sortable: true, total: false },
  { key: 'visits', label: 'Visits', type: 'COUNT', sortable: true, total: true },
];
const DC = [
  { key: 'person', label: 'Person', type: 'TEXT', sortable: true, total: false },
  { key: 'dist', label: 'Distance', type: 'METERS', sortable: true, total: false },
];
const def = reportDefinitionSchema.parse({
  code: 'RPT-11', title: 'Outcomes', description: null, group: { code: 'v', label: 'V' }, subject: 'GROUP', columns: C, defaultColumns: ['label', 'visits'], hiddenFields: [],
  defaultSort: { key: 'visits', dir: 'DESC' }, defaultPeriod: 'THIS_MONTH', maxDays: 366, fileMaxDays: 366, pickers: [], includeInactive: false, filters: [], pageSizes: [25], exportNarrower: false,
  detail: { columns: DC, defaultColumns: ['person', 'dist'], defaultSort: { key: 'person', dir: 'ASC' }, hiddenFields: [] },
});
const answer = (group: boolean) =>
  reportResultSchema.parse({
    code: 'RPT-11', title: 'Outcomes', period: { from: '2026-12-01', to: '2026-12-31' }, currency: 'INR', columns: group ? DC : C,
    rows: group ? [{ key: 'r1', cells: { person: 'Asha', dist: { value: '1200.00', over: true } } }] : [{ key: 'g1', cells: { label: 'Order taken', visits: '3.00' } }],
    totals: { cells: {} }, tiles: [], chart: null, pagination: { page: 1, pageSize: 25, total: 1 }, generatedAt: '2026-12-31T10:00:00.000Z', asOf: '2026-12-31T10:00:00.000Z',
  });
beforeEach(() => {
  vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => true, any: () => true, all: () => true, scope: () => 'ORG', scopeOf: () => 'ORG' }) as never);
  vi.spyOn(exportsApi, 'options').mockResolvedValue({ available: true, lists: [], formats: [{ format: 'XLSX', maxRows: 100000 }], syncMaxRows: 1000, keepDays: 7, monthlyRows: { used: 0, limit: null } } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(search: string) {
  const run = vi.fn(async (_c: string, r: { groupKey?: string }) => answer(Boolean(r.groupKey)));
  const fetchOptions = async () => ({ available: true, items: [], page: 1, hasMore: false });
  const page = <ReportPage code="RPT-11" backTo="/org/reports" backLabel="R" exportsPath="/org/reports/exports" api={{ definition: async () => def, run } as never} viewsApi={{} as never} fetchOptions={fetchOptions as never} />;
  const router = createMemoryRouter([{ path: '*', element: page }], { initialEntries: [`/org/reports/view/RPT-11${search}`] });
  render(<RouterProvider router={router} />);
  return { run, router };
}
const words = async () => {
  fireEvent.click(screen.getAllByTestId('report-export')[0]!);
  return (await screen.findByTestId('file-export-filters')).textContent;
};

it('opened from its row: the file names the row; back to the groups with their columns, order, search and page', async () => {
  const { run, router } = show('?cols=label&sort=label:ASC&q=ord&page=2');
  await screen.findByText('Order taken');
  fireEvent.click(screen.getByRole('row', { name: t('insights.reports.openGroup', { row: 'Order taken' }) }));
  await screen.findByText('Asha');
  expect(run.mock.calls.at(-1)![1]).toMatchObject({ groupKey: 'g1' });
  expect(run.mock.calls.at(-1)![1]).not.toHaveProperty('sort');
  expect(screen.getByTestId('report-table')).toHaveTextContent('More than 1,200 m');
  expect(await words()).toContain('Order taken');
  fireEvent.click(screen.getByRole('button', { name: t('common.cancel') }));
  fireEvent.click(screen.getByRole('button', { name: t('insights.reports.backToGroups') }));
  await screen.findByText('Order taken');
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({ cols: 'label', sort: 'label:ASC', q: 'ord', page: '2' });
});

it('period or filter changed inside: the groups are others now, so back to their first page, with the same columns and search', async () => {
  const { router } = show('?group=g1&up.cols=label&up.q=ord&up.page=2');
  await screen.findByText('Asha');
  fireEvent.change(screen.getByLabelText(t('insights.reports.searchRows')), { target: { value: 'ash' } });
  await vi.waitFor(() => expect(router.state.location.search).toContain('q=ash'));
  expect(router.state.location.search).toContain('up.page=2');
  fireEvent.change(screen.getByLabelText(t('insights.period.label')), { target: { value: 'LAST_MONTH' } });
  await vi.waitFor(() => expect(router.state.location.search).toContain('LAST_MONTH'));
  await screen.findByText('Asha');
  fireEvent.click(screen.getByRole('button', { name: t('insights.reports.backToGroups') }));
  await screen.findByText('Order taken');
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({ period: 'LAST_MONTH', cols: 'label', q: 'ord' });
});

it('opened from an address, where only the key is known: the file still says that it has the rows of one row', async () => {
  show('?group=g1&sort=dist:DESC');
  await screen.findByText('Asha');
  expect(await words()).toContain(t('insights.reports.groupRowUnnamed'));
});
