/**
 * Phase 11 W5, review of 50c2417 (aa09, RR1–RR4 taken from the reviewer's specs): the answer belongs to its filters,
 * "use the usual order" always gets out of a closed column, a page past the end, Back to another search, chart words,
 * a too-slow run without an export, the reason of an empty cell in sight.
 */
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { ApiError } from '@/api';
import { ReportPage } from './ReportPage';
import { reportDefinitionSchema, reportResultSchema, type ReportDefinition, type ReportResult, type ReportRunRequest } from './schemas';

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
  const nav = useNavigate();
  const search = useLocation().search;
  useEffect(() => remember(search), [search]);
  return (
    <button type="button" data-testid="go-back" onClick={() => nav(-1)}>
      back
    </button>
  );
}
type PageApi = { definition: (c: string) => Promise<ReportDefinition>; run: (c: string, b: ReportRunRequest) => Promise<ReportResult> };
function renderPage(api: PageApi, url: string | string[] = '/org/reports/view/RPT-01') {
  const fetchOptions = vi.fn(async () => ({ available: true, items: [], page: 1, hasMore: false }));
  return render(
    <MemoryRouter initialEntries={[url].flat()}>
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

describe('W5 review: answers, order, pages, search, chart', () => {
  const never = () => new Promise<never>(() => undefined);
  it('RR1 other filters while the run is under way: the old figures are dimmed, inert and said to be outdated', async () => {
    let n = 0;
    const run = vi.fn(async () => (++n === 1 ? answer() : never()));
    renderPage({ definition: async () => DEF, run });
    await screen.findByText('Asha');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'A' } });
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('answer-outdated')).toHaveTextContent('Loading the figures for your new choice');
    expect(screen.getAllByTestId('answer-outdated')).toHaveLength(1);
    expect(screen.getByTestId('report-answer')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Asha').closest('[inert]')).not.toBeNull();
    // the search and the columns stay usable
    expect(screen.getByLabelText('Search in this report').closest('[inert]')).toBeNull();
  });
  it('another page: the rows are outdated, the pager stays usable (the focus stays on it)', async () => {
    let n = 0;
    const run = vi.fn(async () => (++n === 1 ? answer({ pagination: { page: 1, pageSize: 25, total: 60 } }) : never()));
    renderPage({ definition: async () => DEF, run });
    await screen.findByText('Asha');
    const next = within(screen.getByTestId('report-pager')).getByRole('button', { name: /Next/ });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ page: 2 })));
    expect(screen.getByText('Asha').closest('[inert]')).not.toBeNull();
    expect(next.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(next);
  });
  it('a refresh of the same question keeps the answer as it is', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => DEF, run });
    await screen.findByText('Asha');
    expect(screen.queryByTestId('answer-outdated')).toBeNull();
  });
  it('RR2 a filter on a closed column (server names the column, the filter has another key): the button gets out of it', async () => {
    const def = reportDefinitionSchema.parse({ ...DEF, filters: [{ key: 'below', label: 'Below', kind: 'NUMBER', min: 0, max: 100 }] });
    const run = vi.fn(async (_c: string, x: ReportRunRequest) => {
      if (x.filters.below !== undefined) throw new ApiError({ code: 'FORBIDDEN', status: 403, message: 'no', details: { reason: 'FIELD_NOT_ALLOWED', field: 'worked' } });
      return answer();
    });
    renderPage({ definition: async () => def, run }, '/org/reports/view/RPT-01?f.below=80');
    fireEvent.click(await screen.findByRole('button', { name: 'Use the usual order' }));
    expect(await screen.findByTestId('report-table')).toBeTruthy();
    expect(lastSearch).not.toContain('f.below');
  });
  it('the usual order itself is closed: the button sorts by another column', async () => {
    const run = vi.fn(async (_c: string, x: ReportRunRequest) => {
      if (!x.sort) throw new ApiError({ code: 'FORBIDDEN', status: 403, message: 'no', details: { reason: 'FIELD_NOT_ALLOWED', field: 'day' } });
      return answer();
    });
    renderPage({ definition: async () => DEF, run });
    fireEvent.click(await screen.findByRole('button', { name: 'Use the usual order' }));
    expect(await screen.findByTestId('report-table')).toBeTruthy();
    expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ sort: { key: 'person', dir: 'ASC' } }));
  });
  it('the usual order is marked in the header, and its column can be turned around', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => reportDefinitionSchema.parse({ ...DEF, defaultSort: { key: 'day', dir: 'DESC' } }), run });
    const head = await screen.findByRole('columnheader', { name: /Date/ });
    expect(head).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(within(head).getByRole('button'));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ sort: { key: 'day', dir: 'ASC' } })));
  });
  it('a number filter waits until typing stops: one run for "480", not three; a number out of its range is not sent', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => DEF, run });
    await screen.findByText('Asha');
    const box = screen.getByLabelText('At least minutes');
    for (const v of ['4', '48', '480']) fireEvent.change(box, { target: { value: v } });
    expect(box).toHaveValue(480);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ filters: expect.objectContaining({ min: 480 }) }));
    expect(box).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(box, { target: { value: '9999' } });
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Not used. Enter a whole number from 1 to 1440.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 450));
    expect(run).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('go-back'));
  });
  it('a digit typed while the number before it is being sent stays; Back and forward show the number of the address', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => DEF, run }, ['/org/reports/view/RPT-01?f.min=48', '/org/reports/view/RPT-01', '/org/reports/view/RPT-01?f.min=48']);
    await screen.findByTestId('report-table');
    const box = () => screen.getByLabelText('At least minutes');
    expect(box()).toHaveValue(48);
    vi.useFakeTimers();
    try {
      fireEvent.change(box(), { target: { value: '60' } });
      act(() => {
        vi.advanceTimersByTime(360); // 60 is sent; the page has not been drawn again yet
        fireEvent.change(box(), { target: { value: '600' } });
      });
      act(() => void vi.advanceTimersByTime(10));
      expect(box()).toHaveValue(600);
      act(() => void vi.advanceTimersByTime(400));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ filters: expect.objectContaining({ min: 600 }) })));
    fireEvent.click(screen.getByTestId('go-back'));
    await waitFor(() => expect(box()).toHaveValue(null));
    fireEvent.click(screen.getByTestId('go-back'));
    await waitFor(() => expect(box()).toHaveValue(48));
  });
  it('RR3 a page past the end: not "no rows for these filters", and a way to the last page', async () => {
    const run = vi.fn(async (_c: string, x: ReportRunRequest) => (x.page! > 1 ? answer({ rows: [], pagination: { page: x.page, pageSize: 25, total: 2 } }) : answer()));
    renderPage({ definition: async () => DEF, run }, '/org/reports/view/RPT-01?page=9');
    expect(await screen.findByText('This page is past the end of the list')).toBeTruthy();
    expect(screen.queryByText('No rows for these filters')).toBeNull();
    fireEvent.click(screen.getByTestId('report-last-page'));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ page: 1 })));
    expect(await screen.findByText('Asha')).toBeTruthy();
  });
  it('RR4 Back to another search: the box shows it, so nothing writes the old one back', async () => {
    const run = vi.fn(async () => answer());
    renderPage({ definition: async () => DEF, run }, ['/org/reports/view/RPT-01?q=asha', '/org/reports/view/RPT-01?q=ravi']);
    await screen.findByTestId('report-table');
    expect(screen.getByLabelText('Search in this report')).toHaveValue('ravi');
    fireEvent.click(screen.getByTestId('go-back'));
    await waitFor(() => expect(screen.getByLabelText('Search in this report')).toHaveValue('asha'));
    expect(lastSearch).toContain('q=asha');
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('RPT-01', expect.objectContaining({ q: 'asha' })));
  });
  it('a share chart draws only parts with a value and names the others; days are written as dates', async () => {
    const chart = {
      kind: 'SHARE',
      series: [{ key: 'n', label: 'Visits', type: 'COUNT' }],
      points: [
        { key: 'a', label: 'North', values: ['3'] },
        { key: 'b', label: 'South', values: [null] },
      ],
    };
    renderPage({ definition: async () => DEF, run: async () => answer({ chart }) });
    expect(await screen.findByTestId('report-chart-no-value')).toHaveTextContent('No value yet, so not drawn: South.');
  });
  it('a chart by day writes the days as dates, not yyyy-mm-dd', async () => {
    const chart = { kind: 'BAR', series: [{ key: 'n', label: 'Visits', type: 'COUNT' }], points: [{ key: '2026-12-21', label: '2026-12-21', values: ['3'] }] };
    renderPage({ definition: async () => DEF, run: async () => answer({ chart }) });
    await screen.findByTestId('report-table');
    expect(screen.queryByText('2026-12-21')).toBeNull();
  });
  it('too slow and no export here: no advice to export, and a retry', async () => {
    let n = 0;
    const run = vi.fn(async () => {
      if (++n === 1) throw new ApiError({ code: 'REPORT_TIMEOUT', status: 503, message: 'slow' });
      return answer();
    });
    renderPage({ definition: async () => DEF, run });
    const box = await screen.findByTestId('insight-timeout');
    expect(box).not.toHaveTextContent(/export/i);
    fireEvent.click(within(box).getByTestId('insight-timeout-retry'));
    expect(await screen.findByText('Asha')).toBeTruthy();
  });
  it('the reason of an empty cell is in sight, not only a tooltip', async () => {
    renderPage({ definition: async () => DEF, run: async () => answer() });
    const why = (await screen.findByTestId('report-table')).querySelector('[data-reason="BUILDING"]')!;
    expect(why.querySelector('.sr-only')).toBeNull();
    expect(why).toHaveTextContent('Still being calculated');
    expect(why.getAttribute('title')).toBeNull();
  });

  it('RR5 a letter typed while the search before it is being sent is not lost', async () => {
    renderPage({ definition: async () => DEF, run: vi.fn(async () => answer()) });
    await screen.findByTestId('report-table');
    const box = () => screen.getByLabelText('Search in this report') as HTMLInputElement;
    vi.useFakeTimers();
    try {
      fireEvent.change(box(), { target: { value: 'ab' } });
      act(() => {
        vi.advanceTimersByTime(360); // "ab" is sent; the page has not been drawn again yet
        fireEvent.change(box(), { target: { value: 'abc' } });
      });
      act(() => void vi.advanceTimersByTime(10));
      expect(box().value).toBe('abc');
      act(() => void vi.advanceTimersByTime(400));
      expect(lastSearch).toContain('q=abc');
    } finally {
      vi.useRealTimers();
    }
  });
  it('RR6 a page past the end: the pager names no rows that do not exist', async () => {
    const run = vi.fn(async (_c: string, x: ReportRunRequest) => answer({ rows: [], pagination: { page: x.page, pageSize: 25, total: 2 } }));
    renderPage({ definition: async () => DEF, run }, '/org/reports/view/RPT-01?page=9');
    await screen.findByTestId('report-last-page');
    expect(screen.getByTestId('report-pager').textContent).not.toMatch(/201|of 2/);
  });
  it('a double click on Next adds one address to the history: Back goes to the first page', async () => {
    const run = vi.fn(async (_c: string, x: ReportRunRequest) => answer({ pagination: { page: x.page ?? 1, pageSize: 25, total: 120 } }));
    renderPage({ definition: async () => DEF, run });
    await screen.findByText('Asha');
    const next = within(screen.getByTestId('report-pager')).getByRole('button', { name: /Next/ });
    fireEvent.click(next);
    fireEvent.click(next);
    await waitFor(() => expect(lastSearch).toContain('page=2'));
    fireEvent.click(screen.getByTestId('go-back'));
    await waitFor(() => expect(lastSearch).toBe(''));
  });
  it('sorting by keyboard: the sort button has the focus again once the new order is there', async () => {
    let release: (r: ReportResult) => void = () => undefined;
    let n = 0;
    const run = vi.fn(async () => (++n === 1 ? answer() : new Promise<ReportResult>((r) => (release = r))));
    renderPage({ definition: async () => DEF, run });
    await screen.findByText('Asha');
    const sortBy = within(screen.getByRole('columnheader', { name: /Worked/ })).getAllByRole('button')[0]!;
    sortBy.focus();
    fireEvent.click(sortBy);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(sortBy.closest('[inert]')).not.toBeNull();
    // a browser takes the focus from an inert part
    sortBy.blur();
    act(() => release(answer()));
    await waitFor(() => expect(sortBy.closest('[inert]')).toBeNull());
    expect(document.activeElement).toBe(sortBy);
  });
});
