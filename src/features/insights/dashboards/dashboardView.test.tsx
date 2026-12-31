/** Phase 11 W3: a dashboard drawn from the server's layout: which one opens, what the cards ask, states, my cards. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import * as hooks from '@/hooks';
import { cardRequest, choiceBody, ignoredFilters, myCards, openingBoard } from './boardModel';
import { DashboardView } from './DashboardView';
import { pageOf } from './cards';
import type { DashboardLayout, DashboardList, DashboardWidget, WidgetData, WidgetDataRequest } from './types';

const LIST: DashboardList = [
  { key: 'ORG_ADMIN', title: 'Organization', surface: 'WEB' },
  { key: 'MANAGER', title: 'Team', surface: 'BOTH' },
  { key: 'EMPLOYEE', title: 'My work', surface: 'BOTH' },
];
const card = (id: string, widget: string, x: Partial<DashboardWidget> = {}): DashboardWidget =>
  ({ id, widget, title: `Card ${id}`, size: 'M', config: {}, usesPeriod: false, usesFilters: ['nodeId', 'userId'], ...x }) as DashboardWidget;
const layout = (key: string, widgets: DashboardWidget[], x: Partial<DashboardLayout> = {}): DashboardLayout => ({ key, title: key, version: 1, period: { preset: 'THIS_MONTH' }, filters: [], widgets, ...x });
const answer = (id: string, widget: string, data: unknown): WidgetData => ({ id, widget, generatedAt: '2026-12-31T06:00:00.000Z', filterIgnored: [], data }) as unknown as WidgetData;
const TASKS = { open: 7, dueToday: 2, overdue: 1 };

function setup(over: Partial<Record<'list' | 'layout' | 'choose' | 'data', unknown>> = {}, at = '/org', portal: 'org' | 'mgr' | 'me' = 'org') {
  const api = {
    list: vi.fn(async () => LIST),
    layout: vi.fn(async (key: string) => layout(key, [card('a', 'tasks_open'), card('b', 'approvals_waiting')])),
    choose: vi.fn(async (key: string) => layout(key, [card('b', 'approvals_waiting'), card('a', 'tasks_open', { hidden: true })])),
    data: vi.fn(async (id: string, _r: WidgetDataRequest) => (id === 'a' ? answer('a', 'tasks_open', TASKS) : answer('b', 'approvals_waiting', { waiting: 4, delegated: 0, overdue: 0, oldestAt: null }))),
    ...over,
  };
  const fetchOptions = vi.fn(async (q: { ids?: string[] }) => ({ available: true, items: q.ids ? q.ids.map((id) => ({ id, name: 'North', code: null })) : [], page: 1, hasMore: false }));
  render(
    <MemoryRouter initialEntries={[at]}>
      <DashboardView portal={portal} api={api as never} fetchOptions={fetchOptions as never} />
    </MemoryRouter>,
  );
  return { api, fetchOptions };
}
let keys: string[] = [];
beforeEach(() => {
  keys = ['dashboard.org.view'];
  vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: (k: string) => keys.includes(k), any: (...k: string[]) => k.some((x) => keys.includes(x)) }) as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('rules', () => {
  it('each portal opens its own dashboard; the others stay reachable', () => {
    expect(openingBoard(LIST, 'org', true)).toBe('ORG_ADMIN');
    expect(openingBoard(LIST, 'mgr', true)).toBe('MANAGER');
    expect(openingBoard(LIST, 'me', true)).toBe('EMPLOYEE');
    expect(openingBoard(LIST.slice(1), 'mgr', false)).toBe('MANAGER');
    expect(openingBoard([LIST[2]!], 'mgr', false)).toBe('EMPLOYEE');
    expect(openingBoard([], 'org', true)).toBeNull();
  });
  it('a card is asked only for what it uses, and names the filters it does not use', () => {
    const w = { usesPeriod: true, usesFilters: ['nodeId'] } as never;
    expect(cardRequest(w, { preset: 'TODAY' }, { nodeId: 'n', customerId: 'c' }, 2)).toEqual({ period: { preset: 'TODAY' }, nodeId: 'n', page: 2 });
    expect(cardRequest({ usesPeriod: false, usesFilters: [] } as never, { preset: 'TODAY' }, { nodeId: 'n' })).toEqual({});
    expect(ignoredFilters(w, { nodeId: 'n', customerId: 'c' }).map((f) => f.param)).toEqual(['customerId']);
  });
  it('my choice: the whole order and the hidden ones', () => {
    const c = myCards(layout('X', [card('a', 'alerts'), card('b', 'alerts', { hidden: true })]));
    expect(choiceBody(c, 'TODAY')).toEqual({ hidden: ['b'], order: ['a', 'b'], period: 'TODAY' });
  });
  it('own cards lead to my work in every portal; a page a portal does not have is no link', () => {
    expect(pageOf('my_tasks', 'org')).toBe('/me/tasks');
    expect(pageOf('tasks_open', 'mgr')).toBe('/mgr/tasks');
    expect(pageOf('approvals_waiting', 'me')).toBeUndefined();
    expect(pageOf('org_counts', 'org')).toBeUndefined();
  });
});

describe('view', () => {
  it('shows the cards in the order of the layout with the figures of the server', async () => {
    const { api } = setup();
    expect(await screen.findByText('7')).toBeTruthy();
    expect(api.layout).toHaveBeenCalledWith('ORG_ADMIN');
    expect([...document.querySelectorAll('[data-widget]')].map((x) => x.getAttribute('data-widget'))).toEqual(['tasks_open', 'approvals_waiting']);
    expect(within(within(screen.getByTestId('card-a')).getByTestId('count-overdue')).getByText('1')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open: Card a/ }).getAttribute('href')).toBe('/org/tasks');
  });
  it('one failed card leaves the others alone', async () => {
    setup({
      data: vi.fn(async (id: string) => {
        if (id === 'a') throw new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 });
        return answer('b', 'approvals_waiting', { waiting: 4, delegated: 0, overdue: 0, oldestAt: null });
      }),
    });
    expect(await screen.findByText('4')).toBeTruthy();
    expect(await within(screen.getByTestId('card-a')).findByTestId('insight-error')).toBeTruthy();
  });
  it('a card of a later server says so and breaks nothing', async () => {
    setup({ layout: vi.fn(async (k: string) => layout(k, [card('a', 'something_new'), card('b', 'approvals_waiting')])), data: vi.fn(async (id: string) => (id === 'a' ? answer('a', 'something_new', { x: 1 }) : answer('b', 'approvals_waiting', { waiting: 4, delegated: 0, overdue: 0, oldestAt: null }))) });
    expect(await screen.findByText(/This card is new/)).toBeTruthy();
    expect(await screen.findByText('4')).toBeTruthy();
  });
  it('a dashboard of the address that is not mine falls back to the one of the portal', async () => {
    const { api } = setup({}, '/org?board=SECRET');
    await screen.findByText('7');
    expect(api.layout).toHaveBeenCalledTimes(1);
    expect(api.layout).toHaveBeenCalledWith('ORG_ADMIN');
  });
  it('another dashboard is one click away', async () => {
    const { api } = setup();
    await screen.findByText('7');
    fireEvent.click(within(screen.getByTestId('board-choice')).getByText('Team'));
    await waitFor(() => expect(api.layout).toHaveBeenLastCalledWith('MANAGER'));
  });
  it('a filter of the address is checked before any card asks; a card that ignores it says so', async () => {
    const { api } = setup({ layout: vi.fn(async (k: string) => layout(k, [card('a', 'tasks_open'), card('b', 'approvals_waiting', { usesFilters: [] })], { filters: ['nodeId'] })) }, '/org?nodeId=n1');
    await screen.findByText('7');
    expect(api.data).toHaveBeenCalledWith('a', { nodeId: 'n1' });
    expect(api.data).toHaveBeenCalledWith('b', {});
    expect(screen.getByTestId('card-b-ignored').textContent).toMatch(/does not use the filter/);
    expect(screen.queryByTestId('card-a-ignored')).toBeNull();
  });
  it('the live map opens on a click only', async () => {
    const { api } = setup({ layout: vi.fn(async (k: string) => layout(k, [card('m', 'live_map')])), data: vi.fn(async () => answer('m', 'live_map', { points: [], total: 0 })) });
    fireEvent.click(await screen.findByTestId('live-map-open'));
    await waitFor(() => expect(api.data).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Nobody sends a location/)).toBeTruthy();
  });
  it('no layout: the error with Retry; no cards: why', async () => {
    setup({ layout: vi.fn(async () => Promise.reject(new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 }))) });
    expect(await screen.findByRole('button', { name: /Try again|Retry/ })).toBeTruthy();
    cleanup();
    setup({ layout: vi.fn(async (k: string) => layout(k, [])) });
    expect(await screen.findByText(/No card is open to you/)).toBeTruthy();
  });
});

describe('my cards', () => {
  it('hides and moves a card, saves the whole choice and shows the answer', async () => {
    const { api } = setup();
    await screen.findByText('7');
    fireEvent.click(screen.getByTestId('board-arrange'));
    const list = screen.getByTestId('mine-cards');
    fireEvent.click(within(list).getByLabelText('Card a'));
    fireEvent.click(within(list).getAllByRole('button', { name: /down/i })[0]!);
    fireEvent.click(screen.getByTestId('mine-save'));
    await waitFor(() => expect(api.choose).toHaveBeenCalledWith('ORG_ADMIN', { hidden: ['a'], order: ['b', 'a'], period: 'THIS_MONTH' }));
    await waitFor(() => expect(document.querySelectorAll('[data-widget]').length).toBe(1));
  });
  it('a refused save keeps the dialog with the reason', async () => {
    setup({ choose: vi.fn(async () => Promise.reject(new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 }))) });
    await screen.findByText('7');
    fireEvent.click(screen.getByTestId('board-arrange'));
    fireEvent.click(screen.getByTestId('mine-save'));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeTruthy();
  });
});

it('no type of target in use (`targetType: null`): the card says that target figures are not set up, not just “no data”', async () => {
  const w = card('a', 'ranking', { title: 'Best', config: { code: 'target_achievement_pct', length: 5 } });
  const data = { period: { from: '2026-12-01', to: '2026-12-31' }, subject: { kind: 'NODE', id: null, name: null }, columns: [], rows: [], totals: [], omitted: [], currency: 'INR', pagination: { page: 1, pageSize: 5, total: 0 }, minBase: 1, belowBase: 0, generatedAt: '2026-12-31T06:00:00.000Z', asOf: '2026-12-31T06:00:00.000Z' };
  setup({ layout: vi.fn(async (key: string) => layout(key, [w])), data: vi.fn(async () => ({ ...answer('a', 'ranking', data), targetType: null })) });
  expect(await screen.findByTestId('board-ranking-target')).toHaveTextContent('Target figures are not set up');
});
