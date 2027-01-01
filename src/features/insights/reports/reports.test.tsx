/**
 * Phase 11 W5: the standard reports — cells, column help, the catalogue, the report page (filters in the address, tiles,
 * totals, notes, every state) and the mock against the server's rules (b62814c).
 */
import { useEffect } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { installInsightsMock, resetMockKpis } from '../mock';
import { reportsApiFor } from './api';
import { cellReasonText, cellText, ReportCellView } from './cells';
import { HelpTip } from './HelpTip';
import { ReportPage } from './ReportPage';
import { ReportsCatalogue } from './ReportsCatalogue';
import { resetReportsMock } from './reportsMock';
import { reportDefinitionSchema, reportListSchema, reportResultSchema, type ReportDefinition, type ReportResult, type ReportRunRequest } from './schemas';

const f = { date: (v: string) => `D:${v}`, dateTime: (v: string) => `T:${v}`, currency: 'INR' };

describe('report cells', () => {
  it('numbers keep the server’s digits; units are added; an unknown type reads as text', () => {
    expect(cellText('1234', { type: 'COUNT' }, f)).toBe('1,234');
    // a KPI of a report has two decimals also when it counts; half a day stays half a day
    expect(cellText('23.00', { type: 'COUNT' }, f)).toBe('23');
    expect(cellText('4.50', { type: 'COUNT' }, f)).toBe('4.50');
    expect(cellText({ value: '412.50' }, { type: 'METERS' }, f)).toBe('413 m');
    expect(cellText({ value: '500.00', over: true }, { type: 'METERS' }, f)).toBe('More than 500 m');
    expect(cellText('425', { type: 'DURATION' }, f)).toBe('7 h 5 min');
    expect(cellText('2026-12-01', { type: 'DATE' }, f)).toBe('D:2026-12-01');
    expect(cellText(true, { type: 'BOOLEAN' }, f)).toBe('Yes');
    expect(cellText({ code: 'P', label: 'Present' }, { type: 'LABEL' }, f)).toBe('Present');
    expect(
      cellText(
        [
          { code: 'A', label: 'One' },
          { code: 'B', label: 'Two' },
        ],
        { type: 'LABELS' },
        f,
      ),
    ).toBe('One, Two');
    expect(cellText({ id: 'c1', code: 'C-1', name: 'Shree Stores' }, { type: 'CUSTOMER' }, f)).toBe('Shree Stores');
    expect(cellText('plain', { type: 'SOMETHING_NEW' }, f)).toBe('plain');
    expect(cellText({ code: 'X', label: 'Coded' }, { type: 'SOMETHING_NEW' }, f)).toBe('Coded');
    // a value the type can't read is nothing ("—"), never a guess
    expect(cellText(12, { type: 'COUNT' }, f)).toBeNull();
  });

  it('an empty cell says why; an unknown reason says "not available"; without a reason it is "—"', () => {
    expect(cellReasonText('BUILDING')).toBe('Still being calculated');
    expect(cellReasonText('SOMETHING')).toBe('This figure is not available here');
    const { container, rerender } = render(<ReportCellView value={null} column={{ type: 'COUNT' }} reason="SCOPE" f={f} />);
    expect(container.querySelector('[data-reason="SCOPE"]')).not.toBeNull();
    expect(screen.getByText('Only people you can’t see here had a value')).toBeTruthy();
    rerender(<ReportCellView value={null} column={{ type: 'COUNT' }} f={f} />);
    expect(container.textContent).toBe('—');
    rerender(<ReportCellView value={{ id: 'u', code: 'E-7', name: 'Asha', node: 'North', inactive: true }} column={{ type: 'PERSON' }} f={f} />);
    for (const s of ['Asha', 'E-7', 'North', 'Left']) expect(container.textContent).toContain(s);
  });
});

describe('column help', () => {
  it('is a named button whose text describes it; click opens, Escape closes; nothing without help', () => {
    const { container, rerender } = render(<HelpTip label="Worked" text="Time between check-in and check-out" />);
    const btn = screen.getByRole('button', { name: 'Help: Worked' });
    expect(document.getElementById(btn.getAttribute('aria-describedby')!)?.textContent).toBe('Time between check-in and check-out');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(btn, { key: 'Escape' });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    rerender(<HelpTip label="Worked" text={null} />);
    expect(container.innerHTML).toBe('');
  });
});

const DEF: ReportDefinition = reportDefinitionSchema.parse({
  code: 'RPT-01',
  title: 'Daily Attendance',
  description: null,
  group: { code: 'attendance', label: 'Attendance & leave' },
  columns: [
    { key: 'day', label: 'Date', type: 'DATE', sortable: true, total: false },
    { key: 'person', label: 'Employee', type: 'PERSON', sortable: true, total: false },
    { key: 'worked', label: 'Worked', type: 'DURATION', sortable: true, total: true, helpText: 'From check-in to check-out' },
    { key: 'flags', label: 'Remarks', type: 'LABELS', sortable: false, total: false },
  ],
  defaultColumns: ['day', 'person', 'worked'],
  hiddenFields: [],
  defaultSort: { key: 'day', dir: 'ASC' },
  defaultPeriod: 'THIS_WEEK',
  maxDays: 92,
  fileMaxDays: 92,
  pickers: ['EMPLOYEE', 'SOMETHING_NEW'],
  includeInactive: true,
  filters: [
    {
      key: 'status',
      label: 'Status',
      kind: 'SELECT',
      options: [
        { value: 'P', label: 'Present' },
        { value: 'A', label: 'Absent' },
      ],
      single: true,
    },
    { key: 'min', label: 'At least minutes', kind: 'NUMBER', min: 1, max: 1440 },
    { key: 'odd', label: 'Odd', kind: 'RANGE_OF_SOMETHING' },
  ],
  pageSizes: [25, 50, 100],
});

const answer = (over: Record<string, unknown> = {}): ReportResult =>
  reportResultSchema.parse({
    code: 'RPT-01',
    title: 'Daily Attendance',
    period: { from: '2026-12-21', to: '2026-12-27' },
    currency: 'INR',
    columns: DEF.columns.slice(0, 3),
    rows: [
      { key: 'r1', cells: { day: '2026-12-21', person: { id: 'u1', code: 'E-1', name: 'Asha', node: 'North' }, worked: '480' } },
      { key: 'r2', cells: { day: '2026-12-21', person: { id: 'u2', code: null, name: 'Ravi', node: null }, worked: null }, reasons: { worked: 'BUILDING' }, changedSinceClosure: true },
    ],
    totals: { cells: { worked: '480' } },
    tiles: [{ code: 'attendance_pct', label: 'Attendance %', unit: 'PERCENT', direction: 'UP', value: '90.00', definitionVersion: 1 }],
    chart: null,
    pagination: { page: 1, pageSize: 25, total: 2 },
    generatedAt: '2026-12-28T10:00:00.000Z',
    asOf: '2026-12-28T10:00:00.000Z',
    ...over,
  });

let lastSearch = '';
const remember = (search: string) => {
  lastSearch = search;
};
function Where() {
  const search = useLocation().search;
  useEffect(() => remember(search), [search]);
  return null;
}
type PageApi = { definition: (c: string) => Promise<ReportDefinition>; run: (c: string, b: ReportRunRequest) => Promise<ReportResult> };
function renderPage(api: PageApi, url = '/org/reports/view/RPT-01') {
  const fetchOptions = vi.fn(async () => ({ available: true, items: [], page: 1, hasMore: false }));
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/org/reports/view/:code"
          element={
            <>
              <ReportPage code="RPT-01" backTo="/org/reports" backLabel="Reports" api={api} fetchOptions={fetchOptions} />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('report page', () => {
  it('shows tiles, rows, the total of all rows, reasons, help and the marks; offers the pickers and filters it knows', async () => {
    const run = vi.fn(async () => answer({ tilesIgnore: ['status'], hiddenPeopleWhy: ['NOT_VISIBLE', 'LEFT'], hiddenPeople: true, hiddenFields: ['Distance'] }));
    renderPage({ definition: async () => DEF, run });
    const table = await screen.findByTestId('report-table');
    expect(within(table).getByText('Asha')).toBeTruthy();
    expect(within(table).getByText('Total of 2 rows')).toBeTruthy();
    expect(within(table).getAllByText('8 h').length).toBe(2);
    expect(within(table).getByText('Still being calculated')).toBeTruthy();
    expect(within(table).getByText('Changed after the week was closed')).toBeTruthy();
    expect(within(table).getByRole('button', { name: 'Help: Worked' })).toBeTruthy();
    expect(within(table).queryByRole('button', { name: 'Help: Date' })).toBeNull();
    expect(screen.getByTestId('report-tiles-ignore').textContent).toBe('These figures do not use the filter Status.');
    expect(screen.getByTestId('report-hidden-fields').textContent).toContain('Distance');
    // one sentence per reason, in the server's order
    const why = screen.getByTestId('report-hidden-people').querySelectorAll('li');
    expect([...why].map((li) => li.getAttribute('data-why'))).toEqual(['NOT_VISIBLE', 'LEFT']);
    // the list and its totals leave them out; only the figures above include them (contract §13.B6a)
    expect(why[0]!.textContent).toContain('Work of people you can’t see here is in the figures but not in this list.');
    expect(why[1]!.textContent).toContain('Work of people who left is in the figures but not in this list.');
    // the request: the default period, page 1 of 25, nothing else
    expect(run).toHaveBeenCalledWith('RPT-01', { filters: { period: { preset: 'THIS_WEEK' } }, page: 1, pageSize: 25 });
    // pickers and filters: the known ones only
    expect(screen.getByLabelText('Status').tagName).toBe('SELECT');
    expect(screen.getByLabelText('At least minutes')).toBeTruthy();
    expect(screen.queryByText('Odd')).toBeNull();
  });

  it('“show them in the list” asks again with people who have left; filters go in the address and start at page 1', async () => {
    const run = vi.fn(async () => answer({ hiddenPeopleWhy: ['LEFT'], hiddenPeople: true }));
    renderPage({ definition: async () => DEF, run }, '/org/reports/view/RPT-01?page=2');
    fireEvent.click(await screen.findByTestId('report-show-left'));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', { filters: { period: { preset: 'THIS_WEEK' }, includeInactive: true }, page: 1, pageSize: 25 }));
    expect(lastSearch).toContain('inactive=1');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'A' } });
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', { filters: { period: { preset: 'THIS_WEEK' }, includeInactive: true, status: ['A'] }, page: 1, pageSize: 25 }));
  });

  it('values the definition does not know are not sent; a sort by a sortable column is', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => DEF, run }, '/org/reports/view/RPT-01?f.status=Z&f.min=9999&cols=person,nope,worked&sort=flags:ASC&size=33');
    await screen.findByTestId('report-table');
    expect(run).toHaveBeenCalledWith('RPT-01', { filters: { period: { preset: 'THIS_WEEK' } }, columns: ['person', 'worked'], page: 1, pageSize: 25 });
    fireEvent.click(within(screen.getByTestId('report-table')).getByRole('button', { name: /^Worked/ }));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ sort: { key: 'worked', dir: 'ASC' } })));
  });

  it('too many reports at once: "try again shortly" with Retry, which runs again', async () => {
    let n = 0;
    const run = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new ApiError({ code: 'RATE_LIMITED', status: 429, message: 'busy', details: { reason: 'TOO_MANY_RUNNING' } });
      return answer();
    });
    renderPage({ definition: async () => DEF, run });
    expect(await screen.findByText('Too many reports are running right now')).toBeTruthy();
    fireEvent.click(screen.getByTestId('report-busy-retry'));
    expect(await screen.findByTestId('report-table')).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('the person runs too many already, or the server is busy: each says so, with Retry', async () => {
    const busy = (details: Record<string, unknown>) =>
      vi.fn(async () => {
        throw new ApiError({ code: 'RATE_LIMITED', status: 429, message: 'busy', details: { reason: 'TOO_MANY_RUNNING', retryAfterSeconds: 5, ...details } });
      });
    const first = renderPage({ definition: async () => DEF, run: busy({ scope: 'PERSON', max: 2 }) });
    expect(await screen.findByText('You have 2 reports running already')).toBeTruthy();
    expect(screen.getByText(/also in other tabs/)).toBeTruthy();
    first.unmount();
    renderPage({ definition: async () => DEF, run: busy({ scope: 'SERVER', max: 8 }) });
    expect(await screen.findByText('Many reports are running on the server right now')).toBeTruthy();
    expect(screen.getByTestId('report-busy-retry')).toBeTruthy();
  });

  it('rows can be missing: a notice above the table, not an error', async () => {
    renderPage({ definition: async () => DEF, run: vi.fn(async () => answer({ incomplete: 'RETENTION' })) });
    await screen.findByTestId('report-table');
    expect(screen.getByTestId('report-incomplete').textContent).toMatch(/older than the figures the organization keeps/);
  });

  it('a period longer than the report allows is not sent', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => DEF, run }, '/org/reports/view/RPT-01?from=2026-01-01&to=2026-12-01');
    expect(await screen.findByText('This report covers at most 92 days')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
  });

  it('the server’s own period limit is said too', async () => {
    const refused = vi.fn(async () => {
      throw new ApiError({ code: 'VALIDATION_FAILED', status: 400, message: 'long', details: [{ path: 'filters.period', code: 'OUT_OF_RANGE', params: { maxDays: 31 } }] });
    });
    renderPage({ definition: async () => DEF, run: refused }, '/org/reports/view/RPT-01?from=2026-12-01&to=2026-12-20');
    expect(await screen.findByText('This report covers at most 31 days')).toBeTruthy();
  });

  it('a column the person may not use (old saved address): the usual view drops its sort and its choice, keeps the rest', async () => {
    const run = vi.fn(async (_c: string, b: ReportRunRequest) => {
      if (b.sort || b.columns?.includes('worked')) throw new ApiError({ code: 'FORBIDDEN', status: 403, message: 'no', details: { reason: 'FIELD_NOT_ALLOWED', field: 'worked' } });
      return answer();
    });
    renderPage({ definition: async () => DEF, run }, '/org/reports/view/RPT-01?sort=worked:DESC&cols=person,worked');
    expect(await screen.findByText('You may not sort or filter by this column')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual order' }));
    expect(await screen.findByTestId('report-table')).toBeTruthy();
    expect(lastSearch).not.toContain('sort=');
    expect(lastSearch).toContain('cols=person');
    expect(lastSearch).not.toContain('worked');
  });

  it('an unknown or hidden report says so', async () => {
    const gone = vi.fn(async () => {
      throw new ApiError({ code: 'NOT_FOUND', status: 404, message: 'Not found' });
    });
    renderPage({ definition: gone, run: vi.fn() });
    expect(await screen.findByText('This report is not available')).toBeTruthy();
  });

  it('a report with no rows says so', async () => {
    const run = vi.fn(async () => answer({ rows: [], totals: { cells: {} }, pagination: { page: 1, pageSize: 25, total: 0 } }));
    renderPage({ definition: async () => DEF, run });
    expect(await screen.findByText('No rows for these filters')).toBeTruthy();
  });
});

describe('reports catalogue', () => {
  it('groups in the server’s order, searches title, code and description, links each report', async () => {
    const list = vi.fn(async () =>
      reportListSchema.parse({
        reports: [
          { code: 'RPT-01', title: 'Daily Attendance', description: null, group: { code: 'attendance', label: 'Attendance & leave' } },
          { code: 'RPT-06', title: 'GPS Movement', description: 'Distance by day', group: { code: 'tracking', label: 'Location & tracking' } },
        ],
        views: [],
      }),
    );
    render(
      <MemoryRouter>
        <ReportsCatalogue viewLinkTo={(id: string) => `/org/reports/saved/${id}`} title="Reports" linkTo={(c) => `/org/reports/view/${c}`} api={{ list }} />
      </MemoryRouter>,
    );
    const cat = await screen.findByTestId('reports-catalogue');
    expect([...cat.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Attendance & leave', 'Location & tracking']);
    expect(screen.getByTestId('report-link-RPT-06').getAttribute('href')).toBe('/org/reports/view/RPT-06');
    fireEvent.change(screen.getByLabelText('Search reports'), { target: { value: 'distance' } });
    expect(screen.queryByTestId('report-link-RPT-01')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search reports'), { target: { value: 'nothing like it' } });
    expect(screen.getByText('No report matches this search')).toBeTruthy();
  });

  it('none to open says what to do', async () => {
    render(
      <MemoryRouter>
        <ReportsCatalogue viewLinkTo={(id: string) => `/org/reports/saved/${id}`} title="Reports" linkTo={(c) => c} api={{ list: async () => ({ reports: [], views: [] }) }} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No reports to open')).toBeTruthy();
  });
});

describe('reports mock (as b62814c)', () => {
  const server = createMockServer();
  const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
  const api = reportsApiFor(() => client);
  let caller = { tenantId: 'ten_nova', userId: '' };
  const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
  installRbacMock(server, auth, { persist: false });
  installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
  installHierarchyMock(server, auth, { persist: false });
  installStudioMock(server, auth, { persist: false });
  installOrgCoreMock(server, auth, { persist: false });
  installInsightsMock(server, auth, { persist: false });
  let admin = '';
  const err = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as ApiError;
    }
    throw new Error('expected an error');
  };
  beforeAll(() => {
    usePlatform.setState(seedPlatform('SAMPLE'));
    useSession.setState({ tenantId: 'ten_nova' });
    admin = getWs('ten_nova').employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  });
  beforeEach(() => {
    resetMockKpis();
    resetReportsMock();
    caller = { tenantId: 'ten_nova', userId: admin };
  });

  it('lists and defines the open reports in the server’s shapes', async () => {
    const list = await api.list();
    expect(list.reports.map((r) => r.code)).toContain('RPT-01');
    const def = await api.definition('RPT-01');
    expect(def.defaultColumns).not.toContain('statuses');
    expect(def.pageSizes).toEqual([25, 50, 100]);
    expect(def.filters.find((x) => x.key === 'flag')?.options?.length).toBeGreaterThan(0);
    expect((await err(api.definition('RPT-99'))).code).toBe('NOT_FOUND');
  });

  it('a run never makes up a number: measured cells and totals are empty with a reason', async () => {
    const a = await api.run('RPT-01', { filters: { period: { preset: 'LAST_7_DAYS' } }, page: 1, pageSize: 25 });
    expect(a.rows.length).toBeGreaterThan(0);
    expect(a.rows[0]!.cells.worked).toBeNull();
    expect(a.rows[0]!.reasons?.worked).toBe('BUILDING');
    expect(a.totals.reasons?.worked).toBe('BUILDING');
    expect(a.tiles.every((x) => x.value === null && x.reason === 'BUILDING')).toBe(true);
  });

  it('checks a run like the server', async () => {
    const bad = await err(api.run('RPT-01', { filters: { period: { preset: 'THIS_WEEK' }, nope: true }, columns: ['day', 'zzz'], sort: { key: 'flags', dir: 'ASC' } }));
    expect(bad.details).toEqual([
      { path: 'columns.1', code: 'NOT_IN_LIST', params: { list: 'columns' } },
      { path: 'sort.key', code: 'NOT_IN_LIST', params: { list: 'columns' } },
      { path: 'filters.nope', code: 'NOT_ALLOWED' },
    ]);
    const long = await err(api.run('RPT-06', { filters: { period: { from: '2026-01-01', to: '2026-12-01' } } }));
    expect(long.details).toEqual([{ path: 'filters.period', code: 'OUT_OF_RANGE', params: { maxDays: 92, fileMaxDays: 92 } }]);
    // RPT-05: 92 days on the page, a year as a file (B6a 828bb09); both are read from the answer
    expect(await api.definition('RPT-05')).toMatchObject({ maxDays: 92, fileMaxDays: 366 });
    const activity = await err(api.run('RPT-05', { filters: { period: { from: '2026-01-01', to: '2026-12-01' } } }));
    expect(activity.details).toEqual([{ path: 'filters.period', code: 'OUT_OF_RANGE', params: { maxDays: 92, fileMaxDays: 366 } }]);
    const num = await err(api.run('RPT-03', { filters: { period: { preset: 'THIS_WEEK' }, min_minutes: 0 } }));
    expect(num.details).toEqual([{ path: 'filters.min_minutes', code: 'OUT_OF_RANGE', params: { min: 1, max: 1440 } }]);
  });

  it('a person without the report’s key is refused (403)', async () => {
    const plain = getWs('ten_nova').employees.find((e) => !authzOf('ten_nova', e.id).permissions.includes('att.record.view'));
    expect(plain).toBeTruthy();
    caller = { tenantId: 'ten_nova', userId: plain!.id };
    expect(['FORBIDDEN', 'MODULE_NOT_ENABLED']).toContain((await err(api.definition('RPT-01'))).code);
  });
});
