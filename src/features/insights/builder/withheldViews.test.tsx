/**
 * Somebody else's shared view of which parts are left out for me (beatplan_back P11-B192 / B197): it is never saved
 * over, a chart never stands under a guessed name, and what I have not saved stays when the page loads again. The
 * answers are written by hand as the server gives them; builderPages.test.tsx has the same against the mock.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import { emitSaveEvent } from '@/api/saveEvents';
import * as hooks from '@/hooks';
import { t } from '@/i18n';
import { platformErrorView } from '@/features/platform/errors';
import type { BuilderApi } from './api';
import BuilderPage from './BuilderPage';
import { ResultView } from './ResultView';

const field = (key: string, label: string) => ({ key, label, type: 'text', sensitivity: 'NORMAL', custom: false, operators: ['eq', 'contains'], groupable: true, aggregates: ['COUNT_DISTINCT'], sortable: true, dateField: false, options: null });
const DATA = { key: 'customer', label: 'Customer', kind: 'STANDARD', module: null, dateFields: [], defaultPeriod: null, fields: [field('name', 'Name'), field('city', 'City')], relations: [], hiddenFields: [] };
const QUERY = { dataset: 'customer', columns: [{ field: 'name' }], filters: [], groupBy: [], aggregates: [], rollups: [], sort: [] };
const VIEW = { id: 'v1', name: 'Sales list', source: 'BUILDER', report: null, query: QUERY, withheld: true, owner: { id: 'o', name: 'Asha' }, mine: false, visibility: 'SHARED', roleIds: [], system: false, canEdit: true, canShare: true, version: 3, updatedAt: '2026-12-31T06:00:00.000Z' };

// the answer to a change has no question and says nothing of what is left out, as beatplan_back answers it
const updateView = vi.fn(async (_id: string, b: Record<string, unknown>) => ({ ...VIEW, ...b, query: null, withheld: false, version: 4 }));
function open(over: Partial<Record<keyof BuilderApi, unknown>>) {
  const api = {
    datasets: vi.fn(async () => [DATA]),
    dataset: vi.fn(async () => DATA),
    view: vi.fn(async () => VIEW),
    updateView,
    ...over,
  };
  render(<RouterProvider router={createMemoryRouter([{ path: '*', element: <BuilderPage api={api as never} /> }], { initialEntries: ['/org/reports/builder?view=v1'] })} />);
}
const addCity = async () => {
  const el = await screen.findByTestId('builder-add-column');
  fireEvent.change(el.tagName === 'SELECT' ? el : el.querySelector('select')!, { target: { value: 'city' } });
};
const loadAgain = () =>
  act(async () => {
    emitSaveEvent({ kind: 'RELOAD' } as never);
    await new Promise((r) => setTimeout(r, 30));
  });
beforeEach(() => void vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => true, any: () => true, all: () => true, scope: () => 'ORG', scopeOf: () => 'ORG', hasOrg: () => true }) as never));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a view with parts left out', () => {
  it('is not saved over: only a new view, and the note says what can be missing', async () => {
    open({});
    await addCity();
    expect(screen.queryByTestId('view-save-changes')).toBeNull();
    expect(screen.getByTestId('view-save-new')).toBeInTheDocument();
    expect(screen.getByTestId('builder-withheld-note')).toHaveTextContent(/columns, totals, order or filter values/);
  });

  it('can be renamed with its name alone, and still cannot be saved over after that', async () => {
    updateView.mockClear();
    open({});
    await addCity();
    fireEvent.click(screen.getByTestId('view-menu'));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('insights.views.rename') }));
    fireEvent.change(screen.getByTestId('view-name'), { target: { value: 'Sales list 2' } });
    fireEvent.click(screen.getByTestId('view-save'));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(updateView.mock.calls).toEqual([['v1', { version: 3, name: 'Sales list 2' }]]);
    // the page says the new name at once
    await vi.waitFor(() => expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Sales list 2'));
    expect(screen.queryByTestId('view-save-changes')).toBeNull();
    expect(screen.getByTestId('builder-withheld-note')).toBeInTheDocument();
  });

  it('nothing left out, or my own view: saving is offered', async () => {
    open({ view: vi.fn(async () => ({ ...VIEW, withheld: false })) });
    await addCity();
    expect(screen.getByTestId('view-save-changes')).toBeInTheDocument();
  });

  it('the server’s refusal has its words', () => {
    const v = platformErrorView(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403, details: { reason: 'WITHHELD_PARTS', withheld: ['Phone'] } }));
    expect(v.message).toBe(t('err.FORBIDDEN.WITHHELD_PARTS'));
  });
});

describe('unsaved work', () => {
  const mine = { ...VIEW, withheld: false };
  it('stays when loading again fails', async () => {
    let n = 0;
    open({
      view: vi.fn(async () => mine),
      datasets: vi.fn(async () => {
        if (n++) throw new ApiError({ code: 'NETWORK_ERROR', message: 'x', status: 0 });
        return [DATA];
      }),
    });
    await addCity();
    await loadAgain();
    expect(n).toBeGreaterThan(1);
    expect(screen.getByTestId('view-save-changes')).toBeInTheDocument();
  });

  it('stays when somebody else saved meanwhile; the newer version comes when I ask for it', async () => {
    let n = 0;
    open({ view: vi.fn(async () => ({ ...mine, version: n++ ? 4 : 3 })) });
    await addCity();
    expect(screen.queryByTestId('builder-newer')).toBeNull();
    await loadAgain();
    expect(screen.getByTestId('view-save-changes')).toBeInTheDocument();
    expect(screen.getByTestId('builder-newer')).toHaveTextContent(t('insights.builder.newer'));
    fireEvent.click(screen.getByTestId('builder-load-newer'));
    expect(screen.queryByTestId('builder-newer')).toBeNull();
    expect(screen.queryByTestId('view-save-changes')).toBeNull();
  });
});

describe('what was saved, and what was not', () => {
  const mine = { ...VIEW, withheld: false };
  const inMenu = async (name: string) => {
    fireEvent.click(screen.getByTestId('view-menu'));
    fireEvent.click(await screen.findByRole('menuitem', { name }));
  };
  it.each(['insights.views.rename', 'insights.views.share'] as const)('%s saved without a change: my unsaved column is still to be saved', async (key) => {
    updateView.mockClear();
    open({ view: vi.fn(async () => mine) });
    await addCity();
    await inMenu(t(key));
    fireEvent.click(screen.getByTestId('view-save'));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(updateView.mock.calls[0]![1]).not.toHaveProperty('query');
    fireEvent.click(screen.getByTestId('view-save-changes'));
    await vi.waitFor(() => expect(screen.queryByTestId('view-save-changes')).toBeNull());
    expect(updateView.mock.calls[1]![1]).toMatchObject({ version: 4, query: { columns: [{ field: 'name' }, { field: 'city' }] } });
  });

  it('refused (409): the newer version is offered; a dialog that was open keeps its old version, so it is refused too', async () => {
    let version = 3;
    const sent: number[] = [];
    const refuse = vi.fn(async (_id: string, b: { version: number }) => {
      sent.push(b.version);
      throw new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'VERSION_MISMATCH', version } as never });
    });
    open({ view: vi.fn(async () => ({ ...mine, version })), updateView: refuse });
    await addCity();
    await inMenu(t('insights.views.rename'));
    version = 4;
    fireEvent.click(screen.getByTestId('view-save'));
    expect(await screen.findByTestId('builder-newer')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('view-save'));
    await vi.waitFor(() => expect(sent).toEqual([3, 3]));
    expect(screen.getByTestId('view-save-changes')).toBeInTheDocument();
  });

  it('deleted with unsaved work on screen: the work stays, to be saved as a new view', async () => {
    open({ view: vi.fn(async () => mine), deleteView: vi.fn(async () => ({ id: 'v1', deleted: true })) });
    await addCity();
    await inMenu(t('st.delete'));
    fireEvent.click(screen.getByTestId('view-delete-confirm'));
    await vi.waitFor(() => expect(screen.queryByTestId('view-menu')).toBeNull());
    expect(screen.queryByTestId('view-save-changes')).toBeNull();
    expect(screen.getByTestId('view-save-new')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).not.toHaveTextContent('Sales list');
  });
});

describe('the chart of a view with totals left out', () => {
  const col = (key: string, label: string, kind = 'AGGREGATE') => ({ key, label, type: kind === 'GROUP' ? 'text' : 'number', kind });
  const result = (series?: string[]) => ({
    columns: [col('status', 'Status', 'GROUP'), col('aggregate:1', 'Visits'), col('aggregate:2', 'Orders')],
    rows: [{ level: 1, cells: { status: 'Open', 'aggregate:1': '10', 'aggregate:2': '99' } }],
    total: 1, page: 1, pageSize: 50, totals: null, hiddenFields: ['Salary'], limited: true, restricted: false, period: null,
    chart: { ...(series ? { series: series.map((key) => ({ key, label: key })) } : {}), points: [{ x: 'Open', y: ['10', '99'] }] },
  });
  const table = (y: string[], r: unknown, withheld?: boolean) => {
    const { container } = render(
      <MemoryRouter>
        <ResultView title="T" result={r as never} chart={{ kind: 'BAR', x: 'status', y }} withheld={withheld} onPage={() => {}} onPageSize={() => {}} />
      </MemoryRouter>,
    );
    const card = [...container.querySelectorAll('section')].find((s) => s.querySelector('[role=group]'));
    if (!card) return 'no chart';
    fireEvent.click(card.querySelectorAll('[role=group] button')[1]!);
    return within(card as HTMLElement)
      .getAllByRole('row')
      .map((x) => [...x.children].map((c) => c.textContent).join('|'))
      .join(' / ');
  };
  it('the server names the column of each series: those names, whatever the question says', () =>
    expect(table(['aggregate:0', 'aggregate:1'], result(['aggregate:1', 'aggregate:2']), true)).toMatch(/Status\|Visits\|Orders \/ Open\|10\|99/));
  it('without names, my own view: the series that are left, in the order of the question', () =>
    expect(table(['aggregate:0', 'aggregate:1', 'aggregate:2'], result())).toMatch(/Status\|Visits\|Orders \/ Open\|10\|99/));
  it('without names, somebody else’s view: no chart', () => {
    expect(table(['aggregate:0', 'aggregate:1'], result(), true)).toBe('no chart');
    expect(table(['aggregate:0', 'aggregate:1'], result())).toBe('no chart');
    expect(table(['aggregate:1', 'aggregate:2'], result(), true)).toBe('no chart');
  });
  it('a name that is not among the columns: no chart', () => expect(table(['aggregate:1', 'aggregate:2'], result(['aggregate:1', 'aggregate:7']))).toBe('no chart'));
});
