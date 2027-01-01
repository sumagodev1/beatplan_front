/**
 * Contract §13.B6c (RPT-14 to RPT-18, RPT-21, RPT-23, RPT-24): rows that are places or people with a target, whose
 * figures the totals line shows, the filters the tiles do not use, the reasons of targets, and what a refusal says.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api';
import { cellReasonText, cellText, ReportCellView } from './cells';
import { ReportPage } from './ReportPage';
import { reportDefinitionSchema, reportResultSchema, type ReportDefinition, type ReportResult } from './schemas';

const f = { date: (v: string) => v, dateTime: (v: string) => v, currency: 'INR' };
const node = (id: string, name: string, more = {}) => ({ id, code: id.toUpperCase(), name, level: { code: 'zone', label: 'Zone' }, ...more });
const NODE_COLUMNS = [
  { key: 'node', label: 'Team', type: 'NODE', sortable: true, total: false },
  { key: 'people', label: 'People', type: 'COUNT', sortable: false, total: false },
  { key: 'completed_visits', label: 'Completed', type: 'COUNT', sortable: true, total: true },
];
const definition = (over: Record<string, unknown> = {}): ReportDefinition =>
  reportDefinitionSchema.parse({
    code: 'RPT-16',
    title: 'Team Performance',
    description: null,
    group: { code: 'performance', label: 'Performance' },
    subject: 'NODE',
    columns: NODE_COLUMNS,
    defaultColumns: NODE_COLUMNS.map((x) => x.key),
    hiddenFields: [],
    defaultSort: { key: 'node', dir: 'ASC' },
    defaultPeriod: 'THIS_MONTH',
    maxDays: 366,
    fileMaxDays: 366,
    pickers: [],
    includeInactive: false,
    filters: [{ key: 'level', label: 'Level', kind: 'SELECT', options: [{ value: 'zone', label: 'Zone' }] }],
    pageSizes: [25, 50, 100],
    ...over,
  });
const answer = (over: Record<string, unknown> = {}): ReportResult =>
  reportResultSchema.parse({
    code: 'RPT-16',
    title: 'Team Performance',
    subject: 'NODE',
    period: { from: '2026-12-01', to: '2026-12-31' },
    currency: 'INR',
    columns: NODE_COLUMNS,
    rows: [
      { key: 'n1', cells: { node: node('n1', 'North'), people: '3', completed_visits: '10' } },
      { key: 'n2', cells: { node: node('n2', 'Old South', { inactive: true }), people: '1', completed_visits: '5' } },
    ],
    totals: { cells: { completed_visits: '15' } },
    tiles: [{ code: 'coverage_pct', label: 'Coverage %', unit: 'PERCENT', direction: 'UP', value: '90.00', definitionVersion: 1 }],
    chart: null,
    pagination: { page: 1, pageSize: 25, total: 2 },
    generatedAt: '2026-12-31T10:00:00.000Z',
    asOf: '2026-12-31T10:00:00.000Z',
    ...over,
  });
function show(a: () => ReportResult, { def = definition(), search = '' } = {}) {
  const run = vi.fn(async () => a());
  render(
    <MemoryRouter initialEntries={[`/org/reports/view/${def.code}${search}`]}>
      <ReportPage code={def.code} backTo="/org/reports" backLabel="Reports" api={{ definition: async () => def, run }} fetchOptions={async () => ({ available: true, items: [], page: 1, hasMore: false })} />
    </MemoryRouter>,
  );
  return run;
}
const lastRow = async () => {
  const rows = within(await screen.findByTestId('report-table')).getAllByRole('row');
  return rows.at(-1)!.textContent!;
};

describe('cells of places and of people with a target', () => {
  it('a place: name, code, level, "Removed"; a person: "Left"; in words the name', () => {
    const { container, rerender } = render(<ReportCellView value={node('n2', 'Old South', { inactive: true })} column={{ type: 'NODE' }} f={f} />);
    for (const x of ['Old South', 'N2', 'Zone', 'Removed']) expect(container.textContent).toContain(x);
    rerender(<ReportCellView value={{ kind: 'USER', id: 'u', code: null, name: 'Asha', inactive: true }} column={{ type: 'SUBJECT' }} f={f} />);
    expect(container.textContent).toBe('AshaLeftEmployee');
    rerender(<ReportCellView value={{ kind: 'NODE', id: 'n', code: 'N', name: 'North' }} column={{ type: 'SUBJECT' }} f={f} />);
    expect(container.textContent).toBe('NorthNTeam or area');
    expect(cellText(node('n1', 'North'), { type: 'NODE' }, f)).toBe('North');
    expect(cellText({ kind: 'SOMETHING_NEW', id: 'x', code: null, name: 'Named' }, { type: 'SUBJECT' }, f)).toBe('Named');
    // a value that is no place is nothing, never a guess
    expect(cellText('text', { type: 'NODE' }, f)).toBeNull();
  });

  it('the reasons of targets have words of their own', () => {
    const words = ['WHOLE_MONTHS', 'PARTIAL', 'NOT_OPEN'].map(cellReasonText);
    expect(words).toEqual(['Set for whole months only', 'Some people in this target can’t be seen by you', 'You can’t see the figures of this target']);
  });
});

describe('whose figures the last line shows', () => {
  it('nothing chosen: the total of the rows, never of a place, and what is not in it', async () => {
    show(() => answer());
    expect(await lastRow()).toContain('Total of 2 rows');
    expect(screen.queryByTestId('report-totals-of')).toBeNull();
    expect(screen.getByTestId('report-totals-rows').textContent).toBe('The last line adds up all lines of this report. Work of people who belong directly to your own unit, and to none of these lines, is not in it.');
  });

  it('rows of people: no sentence about units; a total that changed after the week was closed says so, as a row does', async () => {
    const columns = [
      { key: 'person', label: 'Employee', type: 'PERSON', sortable: true, total: false },
      { key: 'completed_visits', label: 'Completed', type: 'NUMBER', sortable: true, total: true },
    ];
    show(
      () =>
        answer({
          code: 'RPT-14',
          subject: 'USER',
          columns,
          rows: [{ key: 'u', cells: { person: { id: 'u', code: 'E-1', name: 'Asha', node: null }, completed_visits: '4' } }],
          totals: { cells: { completed_visits: '4' }, changedSinceClosure: true },
          pagination: { page: 1, pageSize: 25, total: 1 },
        }),
      { def: definition({ code: 'RPT-14', subject: 'USER', columns, defaultColumns: columns.map((x) => x.key), defaultSort: { key: 'person', dir: 'ASC' }, filters: [] }) },
    );
    const line = await lastRow();
    expect(line).toContain('Total of 1 row');
    expect(line).toContain('Changed after the week was closed');
    expect(screen.getAllByText('Changed after the week was closed')).toHaveLength(1);
    expect(screen.queryByTestId('report-totals-rows')).toBeNull();
  });

  it('a chosen place: its name on the line, and a sentence that it is not the sum', async () => {
    show(() => answer({ totals: { cells: { node: node('top', 'West'), completed_visits: '19' } } }));
    const line = await lastRow();
    expect(line).toContain('Total of West');
    expect(line).toContain('19');
    expect(line).not.toContain('2 rows');
    expect(screen.getByTestId('report-totals-of').textContent).toContain('figures of West itself');
    expect(screen.queryByTestId('report-totals-rows')).toBeNull();
  });

  it('says whose they are also when the column of the place is not shown', async () => {
    const columns = NODE_COLUMNS.slice(2);
    show(() => answer({ columns, totals: { cells: { node: node('top', 'West'), completed_visits: '19' } } }), { search: '?cols=completed_visits' });
    expect(await lastRow()).toContain('19');
    expect(screen.getByTestId('report-totals-of').textContent).toContain('West');
  });

  it('a place with nothing below it still shows its own figures', async () => {
    show(() => answer({ rows: [], totals: { cells: { node: node('top', 'West'), completed_visits: '4' } }, pagination: { page: 1, pageSize: 25, total: 0 } }));
    expect(await lastRow()).toContain('Total of West');
    expect(screen.getByTestId('report-totals-of').textContent).toBe('There is nothing to list below West. The line shows its own figures.');
    expect(screen.queryByText('No rows for these filters')).toBeNull();
  });

  it('places of a level: the line is of everything the person may see, not of the rows', async () => {
    show(() => answer({ tilesIgnore: ['level'] }), { search: '?f.level=zone' });
    expect(await lastRow()).toContain('Total of everything you may see');
    expect(screen.queryByTestId('report-totals-rows')).toBeNull();
    expect(screen.getByTestId('report-tiles-ignore').textContent).toBe('These figures do not use the filter Level.');
  });

  it('targets: the subject of the line, with the reason where the achievement is not known', async () => {
    const columns = [
      { key: 'subject', label: 'Team or employee', type: 'SUBJECT', sortable: true, total: false },
      { key: 'planned', label: 'Planned', type: 'NUMBER', sortable: false, total: false },
      { key: 'achievement_pct', label: 'Achievement %', type: 'PERCENT', sortable: false, total: false },
    ];
    show(
      () =>
        answer({
          code: 'RPT-23',
          columns,
          rows: [{ key: 'USER:u:visits', cells: { subject: { kind: 'USER', id: 'u', code: 'E-1', name: 'Asha' }, planned: null, achievement_pct: null }, reasons: { planned: 'WHOLE_MONTHS', achievement_pct: 'NOT_OPEN' } }],
          totals: { cells: { subject: { kind: 'NODE', id: 'top', code: 'W', name: 'West' }, planned: '20.00', achievement_pct: null }, reasons: { achievement_pct: 'PARTIAL' } },
          tiles: [],
          pagination: { page: 1, pageSize: 25, total: 1 },
        }),
      { def: definition({ code: 'RPT-23', columns, defaultColumns: columns.map((x) => x.key), defaultSort: { key: 'subject', dir: 'ASC' }, filters: [] }) },
    );
    const line = await lastRow();
    expect(line).toContain('Total of West');
    expect(line).toContain('Some people in this target can’t be seen by you');
    const table = screen.getByTestId('report-table');
    expect(within(table).getByText('Set for whole months only')).toBeTruthy();
    expect(within(table).getByText('You can’t see the figures of this target')).toBeTruthy();
  });
});

describe('what a refusal says', () => {
  const refused = (details: unknown) => new ApiError({ code: 'FORBIDDEN', status: 403, message: 'You do not have access to this report', details });
  const open = (e: ApiError) =>
    render(
      <MemoryRouter>
        <ReportPage
          code="RPT-16"
          backTo="/org/reports"
          backLabel="Reports"
          api={{
            definition: async () => {
              throw e;
            },
            run: async () => answer(),
          }}
        />
      </MemoryRouter>,
    );

  it.each([
    ['ORG_REPORTING', 'This report lists teams of the reporting structure, and your access doesn’t cover any of them.'],
    ['TERRITORY', 'This report lists territories, and your access doesn’t cover any of them.'],
    ['SOMETHING_NEW', 'This report lists parts of your organization that your access doesn’t cover.'],
  ])('403 with the tree %s names what the report lists', async (tree, words) => {
    open(refused({ tree }));
    expect((await screen.findByTestId('insight-denied')).textContent).toContain(words);
  });

  it('targets for a period that is neither a week nor a month: says what to choose', async () => {
    show(() => {
      throw new ApiError({ code: 'VALIDATION_FAILED', status: 400, message: 'Choose a week or a month', details: [{ path: 'filters.period', code: 'NOT_ALLOWED' }] });
    });
    expect((await screen.findByTestId('report-period-whole')).textContent).toContain('Choose one week or one month');
  });
});
