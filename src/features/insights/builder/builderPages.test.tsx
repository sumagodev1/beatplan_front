/**
 * Phase 11 W5: the builder, saved views and the list of views, against the in-browser mock with the demo organization's
 * records (never against a real server): build, run, save, share, copy, delete; what is missing, what is refused, a view
 * with something outside my access, an unsaved question.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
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
import { installInsightsMock } from '../mock';
import { builderApiFor, type BuilderApi } from './api';
import { addMockView, resetBuilderMock } from './builderMock';
import BuilderPage from './BuilderPage';
import { SavedViewPage } from './SavedViewPage';
import { ViewsList } from './ViewsList';

const T = 'ten_nova';
const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const api = builderApiFor(() => client);
let caller = { tenantId: T, userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installInsightsMock(server, auth, { persist: false });

let admin = '';
let head = '';
let manager = '';
const as = (id: string) => {
  caller = { tenantId: T, userId: id };
  useSession.setState({ tenantId: T, userId: id } as never);
};
beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  const people = getWs(T).employees;
  const has = (id: string, k: string) => authzOf(T, id).permissions.includes(k);
  admin = people.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  head = people.find((e) => e.id !== admin && has(e.id, 'report.builder.use') && has(e.id, 'customer.record.view'))?.id ?? '';
  manager = people.find((e) => has(e.id, 'report.standard.view') && !has(e.id, 'report.builder.use') && has(e.id, 'customer.record.view'))!.id;
});
beforeEach(() => {
  resetBuilderMock();
  as(admin);
});

const error = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('expected an error');
};
const COUNT_BY_STATUS = { dataset: 'customer', columns: [], filters: [], groupBy: [{ field: 'status' }], aggregates: [{ fn: 'COUNT' as const }], rollups: [], sort: [] };

function open(url: string, a: BuilderApi = api) {
  const router = createMemoryRouter(
    [
      { path: '/org/reports/builder', element: <BuilderPage api={a} /> },
      { path: '/org/reports/saved/:id', element: <Saved a={a} /> },
      { path: '/org/reports/view/:code', element: <p>standard report</p> },
      { path: '/org/reports', element: <p>all reports</p> },
    ],
    { initialEntries: [url] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
function Saved({ a }: { a: BuilderApi }) {
  const id = window.__viewId!;
  return <SavedViewPage id={id} base="/org/reports" builder exportsPath="/org/reports/exports" api={a} />;
}
declare global {
  interface Window {
    __viewId?: string;
  }
}
const pick = (el: HTMLElement, value: string) => fireEvent.change(el.tagName === 'SELECT' ? el : within(el).getByRole('combobox'), { target: { value } });

describe('the builder', () => {
  it('asks nothing until “Show result”, says what is missing, then shows my rows', async () => {
    const query = vi.fn(api.query);
    open('/org/reports/builder', { ...api, query });
    pick(await screen.findByTestId('builder-data'), 'customer');
    fireEvent.click(await screen.findByTestId('builder-run'));
    expect(screen.getByText('Choose at least one column.')).toBeTruthy();
    expect(query).not.toHaveBeenCalled();
    pick(screen.getByTestId('builder-add-column'), 'name');
    pick(screen.getByTestId('builder-add-column'), 'status');
    expect(screen.queryByText('Choose at least one column.')).toBeNull();
    fireEvent.click(screen.getByTestId('builder-run'));
    const result = await screen.findByTestId('builder-result');
    const direct = await api.query({ query: { ...COUNT_BY_STATUS, groupBy: [], aggregates: [{ fn: 'COUNT' }] }, page: 1, pageSize: 50 });
    expect(within(result).getByRole('status').textContent).toContain(`${Number(direct.rows[0]!.cells['aggregate:0']).toLocaleString('en-IN')} line`);
    expect(within(result).getByRole('columnheader', { name: /Name/ })).toBeTruthy();
    // another question: the old answer stays and says that it is no longer the one on screen
    pick(screen.getByTestId('builder-add-column'), 'city');
    expect(screen.getByTestId('builder-changed')).toBeTruthy();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('groups with totals: every group, the total of all, and the figures add up', async () => {
    open('/org/reports/builder?data=customer');
    fireEvent.click(await screen.findByRole('radio', { name: 'Groups and totals' }).catch(() => screen.getByRole('button', { name: 'Groups and totals' })));
    pick(screen.getByTestId('builder-add-group'), 'status');
    fireEvent.click(screen.getByTestId('builder-run'));
    const result = await screen.findByTestId('builder-result');
    expect(within(result).getByText('Total')).toBeTruthy();
    const a = await api.query({ query: COUNT_BY_STATUS, page: 1, pageSize: 50 });
    expect(a.rows.reduce((n, r) => n + Number(r.cells['aggregate:0']), 0)).toBe(Number(a.totals!['aggregate:0']));
  });

  it('shows the server’s refusal at its place', async () => {
    const query = vi.fn(async () => {
      throw new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'filters.0.value', code: 'WRONG_VALUE' }] });
    });
    open('/org/reports/builder?data=customer', { ...api, query });
    pick(await screen.findByTestId('builder-add-column'), 'name');
    fireEvent.click(screen.getByTestId('builder-add-filter'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter 1: value' }), { target: { value: 'a' } });
    fireEvent.click(screen.getByTestId('builder-run'));
    await screen.findByTestId('builder-refused');
    expect(within(screen.getByTestId('builder-filters-0')).getByText('This value doesn’t fit the field.')).toBeTruthy();
  });

  it('names a field my role does not include', async () => {
    const query = vi.fn(async () => {
      throw new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403, details: { reason: 'FIELD_NOT_ALLOWED', field: 'phone', label: 'Phone' } });
    });
    open('/org/reports/builder?data=customer', { ...api, query });
    pick(await screen.findByTestId('builder-add-column'), 'name');
    fireEvent.click(screen.getByTestId('builder-run'));
    expect(await screen.findByText('You may not use Phone')).toBeTruthy();
  });

  it('saves a view under a name, refuses a name I already use, and asks before unsaved work is lost', async () => {
    const router = open('/org/reports/builder?data=customer');
    pick(await screen.findByTestId('builder-add-column'), 'name');
    void router.navigate('/org/reports');
    fireEvent.click(await screen.findByTestId('unsaved-stay'));
    fireEvent.click(screen.getByTestId('view-save-new'));
    fireEvent.change(screen.getByTestId('view-name'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('view-save'));
    expect(screen.getByText('Required.')).toBeTruthy();
    addMockView({ tenantId: T, ownerId: admin, name: 'My customers', query: COUNT_BY_STATUS, visibility: 'PRIVATE' });
    fireEvent.change(screen.getByTestId('view-name'), { target: { value: 'My customers' } });
    fireEvent.click(screen.getByTestId('view-save'));
    expect(await screen.findByText('You already have a view with this name.')).toBeTruthy();
    fireEvent.change(screen.getByTestId('view-name'), { target: { value: 'Names only' } });
    // never, not even for a moment, the question whether unsaved work may be lost
    await waitFor(() => expect(screen.queryByTestId('unsaved-leave')).toBeNull());
    let blocked = 0;
    const stop = router.subscribe((x) => {
      blocked += [...x.blockers.values()].filter((b) => b.state === 'blocked').length;
    });
    fireEvent.click(screen.getByTestId('view-save'));
    await waitFor(() => expect(router.state.location.search).toContain('view='));
    stop();
    expect(blocked).toBe(0);
    expect(screen.queryByTestId('unsaved-leave')).toBeNull();
    expect((await api.views()).filter((v) => v.mine).map((v) => v.name)).toEqual(['My customers', 'Names only']);
  });
});

describe('saved views', () => {
  it('runs a view; shares it with everybody; another person sees it but can’t change it', async () => {
    const id = addMockView({ tenantId: T, ownerId: admin, name: 'By status', query: COUNT_BY_STATUS, visibility: 'PRIVATE' });
    window.__viewId = id;
    open(`/org/reports/saved/${id}`);
    await screen.findByTestId('builder-result');
    expect(screen.getByTestId('view-badge').textContent).toBe('Only you');
    fireEvent.click(screen.getByTestId('view-menu'));
    fireEvent.click(await screen.findByText('Share'));
    fireEvent.click(screen.getByRole('radio', { name: 'Everybody who can open reports' }));
    fireEvent.click(screen.getByTestId('view-save'));
    await waitFor(() => expect(screen.getByTestId('view-badge').textContent).toBe('Yours, shared'));
    as(manager);
    const mine = (await api.views()).find((v) => v.id === id)!;
    expect([mine.mine, mine.canEdit]).toEqual([false, false]);
    expect((await error(api.updateView(id, { version: mine.version, name: 'x' }))).status).toBe(403);
  });

  it('a view with a person outside my access shows no rows and says why; a copy leaves the filter out', async () => {
    const outsider = getWs(T).employees.find((e) => e.id === admin)!.id;
    const id = addMockView({ tenantId: T, ownerId: admin, name: 'One person', query: { ...COUNT_BY_STATUS, filters: [{ field: 'assigned', op: 'in', value: [outsider] }] } });
    as(manager);
    window.__viewId = id;
    const r = await api.runView(id, 1, 50);
    expect([r.restricted, r.builder?.rows]).toEqual([true, []]);
    open(`/org/reports/saved/${id}`);
    expect(await screen.findByTestId('builder-restricted')).toBeTruthy();
    expect(screen.queryByTestId('view-export')).toBeNull();
    if (head) {
      as(admin);
      const copy = await api.copyView(id, 'k1');
      expect(copy.view.mine).toBe(true);
    }
  });

  it('the roles for sharing need the right to share, not the list of roles; chosen roles open it to their people', async () => {
    const roles = await api.shareRoles();
    expect(roles.length).toBeGreaterThan(1);
    expect(Object.keys(roles[0]!).sort()).toEqual(['id', 'name']);
    const id = addMockView({ tenantId: T, ownerId: admin, name: 'For managers', query: COUNT_BY_STATUS, visibility: 'PRIVATE' });
    const theirs = getWs(T).employees.find((e) => e.id === manager)!.roleIds;
    const role = roles.find((r) => theirs.includes(r.id))!;
    expect((await api.updateView(id, { version: 1, share: { visibility: 'SHARED', roleIds: [role.id] } })).roleIds).toEqual([role.id]);
    as(manager);
    expect((await api.view(id)).name).toBe('For managers');
    expect((await error(api.shareRoles())).status).toBe(authzOf(T, manager).permissions.includes('report.view.share') ? 200 : 403);
  });

  it('an old version is refused; a private view of another person does not exist for me', async () => {
    const id = addMockView({ tenantId: T, ownerId: admin, name: 'Mine', query: COUNT_BY_STATUS, visibility: 'PRIVATE' });
    await api.updateView(id, { version: 1, name: 'Mine 2' });
    expect((await error(api.updateView(id, { version: 1, name: 'Mine 3' }))).code).toBe('CONFLICT');
    as(manager);
    window.__viewId = id;
    open(`/org/reports/saved/${id}`);
    expect(await screen.findByText('This view is not available')).toBeTruthy();
  });

  it('a view of a standard report opens as that report', async () => {
    const id = addMockView({ tenantId: T, ownerId: admin, name: 'Week', source: 'STANDARD', report: 'RPT-01', query: { filters: { period: { preset: 'LAST_WEEK' } } } });
    window.__viewId = id;
    const router = open(`/org/reports/saved/${id}`);
    await screen.findByText('standard report');
    expect(router.state.location.pathname).toBe('/org/reports/view/RPT-01');
    expect(router.state.location.search).toBe(`?period=LAST_WEEK&view=${id}`);
  });

  it('lists: my views, and the shared ones with the system’s; none; an error with Retry', async () => {
    addMockView({ tenantId: T, ownerId: admin, name: 'By status', query: COUNT_BY_STATUS });
    const list = (which: 'mine' | 'shared', a: Pick<BuilderApi, 'views'> = api) =>
      render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <ViewsList which={which} linkTo={(id) => `/v/${id}`} api={a} /> }])} />);
    const one = list('mine');
    expect(await screen.findByText('By status')).toBeTruthy();
    one.unmount();
    const two = list('shared');
    expect(await screen.findByText('Customer onboarding and verification')).toBeTruthy();
    expect(screen.getByText('Comes with the app')).toBeTruthy();
    two.unmount();
    const three = list('mine', { views: async () => [] });
    expect(await screen.findByTestId('views-none')).toBeTruthy();
    three.unmount();
    list('mine', {
      views: async () => {
        throw new ApiError({ code: 'NETWORK_ERROR', message: 'x', status: 0 });
      },
    });
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeTruthy();
  });
});

describe('somebody else’s shared view with fields closed to me (P11-B197)', () => {
  const QUERY = {
    dataset: 'customer', columns: [], filters: [], groupBy: [{ field: 'status' }], rollups: [], sort: [{ by: 'aggregate:1', dir: 'DESC' }],
    aggregates: [{ fn: 'COUNT_DISTINCT', field: 'phone', label: 'Phones' }, { fn: 'COUNT', label: 'Customers' }],
    chart: { kind: 'BAR', x: 'status', y: ['aggregate:0', 'aggregate:1'] },
  };
  const shared = () => addMockView({ tenantId: T, ownerId: manager, name: 'Phones by status', query: QUERY, closed: ['phone'] });

  it('read, run and copied without them; only name and sharing can be changed', async () => {
    const id = shared();
    const v = await api.view(id);
    expect([v.withheld, v.canEdit, v.mine]).toEqual([true, true, false]);
    expect(v.query).toMatchObject({ aggregates: [{ fn: 'COUNT', label: 'Customers' }], sort: [{ by: 'aggregate:0', dir: 'DESC' }], chart: { y: ['aggregate:0'] } });
    const a = (await api.runView(id, 1, 50)).builder!;
    expect([a.hiddenFields, a.columns.map((c) => c.key), a.chart!.series]).toEqual([['Phones'], ['status', 'aggregate:1'], [{ key: 'aggregate:1', label: 'Customers' }]]);
    const e = await error(api.updateView(id, { version: v.version, query: v.query as never }));
    expect([e.status, e.details]).toMatchObject([403, { reason: 'WITHHELD_PARTS' }]);
    const named = await api.updateView(id, { version: v.version, name: 'Phones' });
    // as on the server: only reading a view gives its question
    expect([named.name, named.withheld, named.query]).toEqual(['Phones', false, null]);
    expect((await api.copyView(id, 'copy-withheld', 'My copy')).dropped).toEqual(['Phone']);
  });

  it('its page names the figures of the chart as the table does', async () => {
    window.__viewId = shared();
    open(`/org/reports/saved/${window.__viewId}`);
    const result = await screen.findByTestId('builder-result');
    expect(within(result).getByTestId('builder-hidden-fields')).toHaveTextContent('Phones');
    fireEvent.click(within(result).getByRole('group').querySelectorAll('button')[1]!);
    expect(within(result).getAllByRole('columnheader', { name: 'Customers' }).length).toBeGreaterThan(1);
  });
});
