/** Phase 11 W6: the settings of the dashboards: draft and request, limits, saving with a reason, conflict, reset. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import * as hooks from '@/hooks';
import type { DashboardTemplate } from '../dashboards/types';
import { kpiDefinitionsApi } from './api';
import { masterOptionsApi } from '@/features/studio/api';
import { bodyOf, draftOf, fits, isChanged, missingOf, newCard } from './dashboardModel';
import DashboardSettings from './DashboardSettings';

const L = (en: string) => ({ en });
const T = {
  key: 'MANAGER',
  labels: L('Team'),
  surface: 'BOTH',
  match: { permission: 'dashboard.team.view' },
  priority: 50,
  active: true,
  version: 3,
  changed: true,
  maxWidgets: 3,
  widgets: [
    { id: 'w1', widget: 'tasks_open', labels: null, enabled: true, size: 'M', surface: 'BOTH', config: {}, extraPermissions: [] },
    { id: 'w2', widget: 'missed_today', labels: null, enabled: true, size: 'L', surface: 'WEB', config: { windowDays: 1, length: 10, later: 'kept' }, extraPermissions: [] },
  ],
  catalogue: [
    { widget: 'tasks_open', labels: L('Open tasks'), requires: ['task.record.view'], module: 'tasks', fields: [] },
    { widget: 'missed_today', labels: L('Missed today'), requires: ['exception.record.view'], module: null, fields: [{ key: 'windowDays', type: 'INT', labels: L('Days back'), min: 1, max: 7, default: 1 }] },
    { widget: 'target_trend', labels: L('Target trend'), requires: [], module: null, fields: [], available: false },
  ],
  optionKeys: { alerts: [], counts: [] },
} as unknown as DashboardTemplate;
const { widgets: _w, catalogue: _c, optionKeys: _o, maxWidgets: _m, ...HEAD } = T;

describe('model', () => {
  it('unchanged stays unchanged; settings this web does not know are kept', () => {
    const d = draftOf(T);
    expect(isChanged(d, T)).toBe(false);
    expect(bodyOf(d).widgets[1]).toMatchObject({ id: 'w2', config: { later: 'kept' } });
  });
  it('a new card has the defaults of the catalogue and no id', () => {
    const c = newCard(T.catalogue[1]!, 'n1');
    expect(c.config).toEqual({ windowDays: 1 });
    expect(bodyOf({ ...draftOf(T), cards: [c] }).widgets[0]).not.toHaveProperty('id');
  });
  it('limits come from the catalogue', () => {
    const f = T.catalogue[1]!.fields[0]!;
    expect([0, 1, 7, 8, null, 1.5].map((v) => fits(f, v))).toEqual([false, true, true, false, false, false]);
    expect(fits({ type: 'CHOICE', default: null } as never, null)).toBe(true);
    expect(fits({ type: 'KINDS', default: null } as never, [])).toBe(false);
    const d = draftOf(T);
    d.cards[1]!.config = { windowDays: 9 };
    expect([...missingOf(d, T.catalogue)]).toEqual(['w2.windowDays']);
  });
});

function setup(over: Record<string, unknown> = {}) {
  const api = {
    list: vi.fn(async () => [{ key: 'MANAGER', title: 'Team', surface: 'BOTH' }]),
    templates: vi.fn(async () => [{ ...HEAD, widgetCount: 2 }, { ...HEAD, key: 'EMPLOYEE', labels: L('My work'), match: {}, priority: 90, changed: false, widgetCount: 1 }]),
    template: vi.fn(async (key: string) => (key === 'MANAGER' ? T : { ...T, key, labels: L('My work'), match: {} })),
    updateTemplate: vi.fn(async () => ({ ...T, version: 4 })),
    resetTemplate: vi.fn(async () => ({ ...T, version: 4, changed: false })),
    ...over,
  };
  const router = createMemoryRouter([{ path: '*', element: <DashboardSettings api={api as never} /> }], { initialEntries: ['/org/settings/dashboards'] });
  render(<RouterProvider router={router} />);
  return { api };
}
const confirm = async (reason = 'new season') => {
  const d = await screen.findByRole('dialog');
  fireEvent.change(within(d).getByRole('textbox'), { target: { value: reason } });
  fireEvent.click(within(d).getAllByRole('button').at(-1)!);
};
beforeEach(() => {
  vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => false, any: () => false }) as never);
  vi.spyOn(kpiDefinitionsApi, 'list').mockResolvedValue([] as never);
  vi.spyOn(masterOptionsApi, 'values').mockResolvedValue({ values: [] } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('page', () => {
  it('the cards of targets: types by name, none ticked means all, a type switched off can be seen and taken away', async () => {
    vi.spyOn(masterOptionsApi, 'values').mockResolvedValue({ values: [{ code: 'SALES', labels: L('Sales') }, { code: 'VISIT', labels: L('Calls') }] } as never);
    const KINDS = { key: 'types', type: 'KINDS', labels: L('Type of target'), options: ['SALES', 'VISIT'], min: 0, default: [] };
    const ONE = { key: 'type', type: 'CHOICE', labels: L('Type of target'), options: ['SALES', 'VISIT'], default: null };
    const t = {
      ...T,
      widgets: [
        { ...T.widgets[0], id: 'a', widget: 'target_achievement', config: { types: ['OLD'] } },
        { ...T.widgets[0], id: 'b', widget: 'target_trend', config: { type: 'VISIT' } },
      ],
      catalogue: [
        { widget: 'target_achievement', labels: L('Targets'), requires: [], module: null, fields: [KINDS] },
        { widget: 'target_trend', labels: L('Targets by month'), requires: [], module: null, fields: [ONE] },
      ],
    };
    const { api } = setup({ template: vi.fn(async () => t) });
    fireEvent.click(await screen.findByTestId('dash-card-0'));
    expect(await screen.findByText('Nothing ticked: all of them.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'A type that is no longer used' }));
    fireEvent.click(screen.getByTestId('dash-card-1'));
    const select = await screen.findByRole('combobox', { name: /Type of target/ });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['The first type of the list', 'Sales', 'Calls']);
    fireEvent.change(select, { target: { value: 'SALES' } });
    fireEvent.click(screen.getByTestId('dash-save'));
    await confirm();
    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalled());
    const body = (api.updateTemplate.mock.calls[0] as unknown as [string, { widgets: { config: unknown }[] }])[1];
    expect(body.widgets.map((w) => w.config)).toEqual([{ types: [] }, { type: 'SALES' }]);
  });
  it('moves and switches off a card, then saves the whole list with version and reason', async () => {
    const { api } = setup();
    await screen.findByTestId('dash-cards');
    expect((screen.getByTestId('dash-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Open tasks.*down|down.*Open tasks/i }));
    fireEvent.click(screen.getByRole('switch', { name: /Show Open tasks/ }));
    fireEvent.click(screen.getByTestId('dash-save'));
    await confirm();
    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalledTimes(1));
    const [key, body] = api.updateTemplate.mock.calls[0] as unknown as [string, { version: number; reason: string; widgets: { id: string; enabled: boolean }[] }];
    expect([key, body.version, body.reason]).toEqual(['MANAGER', 3, 'new season']);
    expect(body.widgets.map((w) => [w.id, w.enabled])).toEqual([['w2', true], ['w1', false]]);
  });
  it('a name of its own starts empty with the usual name in grey, and only what is typed is saved', async () => {
    const usual = { en: 'Open jobs', hi: 'खुले Job', mr: 'खुली Job' };
    const one = { ...T, catalogue: [{ ...T.catalogue[0]!, labels: usual }, ...T.catalogue.slice(1)] };
    const { api } = setup({ template: vi.fn(async () => one) });
    fireEvent.click(await screen.findByTestId('dash-card-0'));
    const own = screen.getByRole('switch', { name: 'Own name for this card' });
    fireEvent.click(own);
    const fields = () => within(screen.getByTestId('dash-card-name')).getAllByRole('textbox') as HTMLInputElement[];
    expect(fields().map((x) => [x.value, x.placeholder])).toEqual([['', usual.en], ['', usual.hi], ['', usual.mr]]);
    // nothing typed: still the usual name, nothing to save
    expect((screen.getByTestId('dash-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(fields()[0]!, { target: { value: 'New jobs' } });
    // without a word of their own Hindi and Marathi show the English name
    expect(fields().map((x) => [x.value, x.placeholder]).slice(1)).toEqual([['', 'New jobs'], ['', 'New jobs']]);
    fireEvent.click(screen.getByTestId('dash-save'));
    await confirm();
    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalled());
    expect((vi.mocked(api.updateTemplate).mock.calls[0] as unknown as [string, { widgets: { labels: unknown }[] }])[1].widgets.map((w) => w.labels)).toEqual([{ en: 'New jobs' }, null]);
  });
  it('a value outside the limits is marked and nothing is sent', async () => {
    const { api } = setup();
    fireEvent.click(await screen.findByTestId('dash-card-1'));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('dash-save'));
    expect(await screen.findByTestId('dash-incomplete')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.updateTemplate).not.toHaveBeenCalled();
  });
  it('somebody else was faster: says so and loads the newer one on request', async () => {
    const { api } = setup({ updateTemplate: vi.fn(async () => Promise.reject(new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'VERSION_CONFLICT', currentVersion: 4 } as never }))) });
    fireEvent.click(await screen.findByRole('switch', { name: /Show Open tasks/ }));
    fireEvent.click(screen.getByTestId('dash-save'));
    await confirm();
    fireEvent.click(await screen.findByTestId('dash-reload'));
    await waitFor(() => expect(api.template).toHaveBeenCalledTimes(2));
  });
  it('a refusal stays at the card it is about when cards are moved, and goes with a card that is removed', async () => {
    setup({ updateTemplate: vi.fn(async () => Promise.reject(new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'widgets.1.size', code: 'INVALID' }] as never }))) });
    fireEvent.click(await screen.findByRole('switch', { name: /Show Open tasks/ }));
    fireEvent.click(screen.getByTestId('dash-save'));
    await confirm();
    expect(await screen.findByTestId('dash-refused')).toHaveTextContent('Missed today');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /cancel/i }));
    fireEvent.click(screen.getByRole('button', { name: /Move Missed today up/ }));
    expect(screen.getByTestId('dash-refused')).toHaveTextContent('Missed today');
    expect(screen.getByTestId('dash-refused')).not.toHaveTextContent('Open tasks');
    fireEvent.click(screen.getByRole('button', { name: /Remove Missed today/ }));
    expect(screen.queryByTestId('dash-refused')).toBeNull();
  });
  it('back to the default asks for a reason', async () => {
    const { api } = setup();
    fireEvent.click(await screen.findByTestId('dash-reset'));
    await confirm('start again');
    await waitFor(() => expect(api.resetTemplate).toHaveBeenCalledWith('MANAGER', { version: 3, reason: 'start again' }));
  });
  it('the dashboard for everybody can not be switched off', async () => {
    setup();
    fireEvent.click(await screen.findByTestId('dash-template-EMPLOYEE'));
    await waitFor(() => expect((screen.getByRole('switch', { name: /In use/ }) as HTMLButtonElement).disabled).toBe(true));
  });
});
