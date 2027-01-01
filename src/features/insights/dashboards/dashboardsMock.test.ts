/**
 * Phase 11 W3: the dashboards mock answers B5's shapes by B5's rules — templates by match, cards by keys and modules,
 * my choice checked, a card's data checked again (404), filters the card cannot use named, settings in a request
 * refused, the organization's templates with version and reason.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { t as tr } from '@/i18n';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock, mockMasterValues, mockStudioState } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { installFieldworkMock } from '@/features/fieldwork/mock';
import { installPlanningMock } from '@/features/planning/mock';
import { installInsightsMock } from '../mock';
import { dashboardsApiFor } from './api';
import { resetMockDashboards } from './dashboardsMock';

const server = createMockServer();
const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const api = dashboardsApiFor(() => client);
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installFieldworkMock(server, auth, { persist: false });
installPlanningMock(server, auth, { persist: false });
installInsightsMock(server, auth, { persist: false });

const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('expected an error');
};
const NO_ID = '00000000-0000-4000-8000-000000000000';

let admin = '';
let manager = '';
let employee = '';

describe('dashboards mock (B5 shapes)', () => {
  beforeAll(() => {
    usePlatform.setState(seedPlatform('SAMPLE'));
    useSession.setState({ tenantId: 'ten_nova' });
    const people = getWs('ten_nova').employees;
    admin = people.find((e) => e.roleIds.includes('role_org_admin'))!.id;
    manager = people.find((e) => authzOf('ten_nova', e.id).scopesByPermission['dashboard.team.view']?.dataScope === 'REPORTING_SUBTREE')!.id;
    employee = people.find((e) => !authzOf('ten_nova', e.id).permissions.some((k) => k.startsWith('dashboard.')))!.id;
  });
  beforeEach(() => {
    resetMockDashboards();
    caller = { tenantId: 'ten_nova', userId: admin };
  });

  it('templates by match and priority: the Org Admin first gets ORG_ADMIN, a person without a dashboard key EMPLOYEE only', async () => {
    expect((await api.list())[0]!.key).toBe('ORG_ADMIN');
    caller = { tenantId: 'ten_nova', userId: manager };
    expect((await api.list()).map((x) => x.key)).toContain('MANAGER');
    caller = { tenantId: 'ten_nova', userId: employee };
    expect(await api.list()).toEqual([{ key: 'EMPLOYEE', title: 'My day', surface: 'BOTH' }]);
    expect((await err(api.layout('ORG_ADMIN'))).code).toBe('NOT_FOUND');
  });

  it('a layout has the cards of targets (P11-B217); its filters are those of its cards; the period is the default', async () => {
    const l = await api.layout('ORG_ADMIN');
    expect(l.widgets.find((w) => w.widget === 'target_achievement')).toMatchObject({ usesPeriod: true, usesFilters: ['nodeId', 'territoryNodeId', 'teamId', 'userId'] });
    expect(l.period).toEqual({ preset: 'THIS_MONTH' });
    expect(l.filters).toEqual(expect.arrayContaining(['nodeId', 'userId']));
    expect(l.widgets.find((w) => w.widget === 'kpi_row')).toMatchObject({ usesPeriod: true, usesFilters: ['nodeId', 'territoryNodeId', 'teamId', 'userId'] });
  });

  it('my choice: hidden, order and period are kept; an id that is no card of mine, or twice, is refused', async () => {
    const l = await api.layout('ORG_ADMIN');
    const [a, b] = l.widgets;
    const after = await api.choose('ORG_ADMIN', { hidden: [a!.id], order: [b!.id], period: 'LAST_MONTH' });
    expect(after.widgets[0]!.id).toBe(b!.id);
    expect(after.widgets.find((w) => w.id === a!.id)?.hidden).toBe(true);
    expect((await api.layout('ORG_ADMIN')).period.preset).toBe('LAST_MONTH');
    const e = await err(api.choose('ORG_ADMIN', { hidden: [NO_ID, a!.id, a!.id], order: [], period: null }));
    expect(e.details).toEqual([expect.objectContaining({ path: 'hidden.0', code: 'NOT_IN_LIST' }), expect.objectContaining({ path: 'hidden.2', code: 'DUPLICATE' })]);
  });

  it('a card’s data: its shape by widget, filters it cannot use named, settings in the request refused, another dashboard’s card 404', async () => {
    const l = await api.layout('ORG_ADMIN');
    const kpi = l.widgets.find((w) => w.widget === 'kpi_row')!;
    expect(await api.data(kpi.id, { customerId: NO_ID })).toMatchObject({ id: kpi.id, widget: 'kpi_row', filterIgnored: ['customerId'] });
    expect((await err(api.data(kpi.id, { config: {} } as never))).status).toBe(400);
    const counts = l.widgets.find((w) => w.widget === 'org_counts')!;
    const c = await api.data(counts.id, {});
    expect(c.widget === 'org_counts' ? c.data.items.length : 0).toBeGreaterThan(0);
    caller = { tenantId: 'ten_nova', userId: employee };
    expect((await err(api.data(kpi.id, {}))).code).toBe('NOT_FOUND');
    const mine = (await api.layout('EMPLOYEE')).widgets.find((w) => w.widget === 'my_visits');
    if (mine) expect((await api.data(mine.id, {})).widget).toBe('my_visits');
  });

  it('the organization’s settings: catalogue, the limit from the server, version and reason, back to the default', async () => {
    expect((await api.templates()).map((x) => x.key)).toEqual(['ORG_ADMIN', 'BUSINESS_HEAD', 'REGIONAL', 'TEAM_LEADER', 'MANAGER', 'EMPLOYEE']);
    const t = await api.template('MANAGER');
    expect(t.maxWidgets).toBeGreaterThan(0);
    const trend = t.catalogue.find((c) => c.widget === 'target_trend')!;
    expect(trend.available).toBeUndefined();
    // the guide names the cards as the catalogue does
    for (const w of ['target_achievement', 'target_trend'] as const) expect(tr(`insights.dash.card.${w}`)).toBe(t.catalogue.find((c) => c.widget === w)!.labels.en);
    expect(trend.fields.map((f) => [f.key, f.type, f.default])).toEqual([['type', 'CHOICE', null], ['months', 'INT', 6]]);
    expect(trend.fields[0]!.options).toContain('SALES');
    const fewer = await api.updateTemplate('MANAGER', { version: t.version, widgets: t.widgets.slice(1).map(({ id, widget }) => ({ id, widget })), reason: 'Less' });
    expect(fewer).toMatchObject({ version: t.version + 1, changed: true });
    expect(fewer.widgets).toHaveLength(t.widgets.length - 1);
    expect((await err(api.updateTemplate('MANAGER', { version: t.version, active: false, reason: 'Old' }))).code).toBe('CONFLICT');
    expect((await err(api.updateTemplate('MANAGER', { version: fewer.version, reason: ' ' }))).code).toBe('VALIDATION_FAILED');
    expect(await api.resetTemplate('MANAGER', { version: fewer.version, reason: 'Default' })).toMatchObject({ changed: false, version: fewer.version + 1 });
    caller = { tenantId: 'ten_nova', userId: employee };
    expect((await err(api.templates())).code).toBe('FORBIDDEN');
  });

  it('the cards of targets: whose, the items of the achievement route, and the last months with the running one at the end', async () => {
    const l = await api.layout('ORG_ADMIN');
    const id = l.widgets.find((w) => w.widget === 'target_achievement')!.id;
    const whole = await api.data(id, { period: { preset: 'THIS_MONTH' } });
    if (whole.widget !== 'target_achievement') throw new Error(whole.widget);
    expect(whole.data).toMatchObject({ of: { kind: 'NODE' }, periodKind: 'MONTH' });
    expect(whole.data.items.map((x) => x.typeCode)).toEqual(expect.arrayContaining(['SALES', 'COVERAGE']));
    expect(whole.data.count).toBeUndefined();
    for (const x of whole.data.items) if (x.achievementPct === null) expect(x.reason).toBeTruthy();
    expect(whole.data.items.find((x) => x.typeCode === 'SALES')).toMatchObject({ achievementPct: 0, direction: 'UP', level: 'LOW' });
    // a person without a target has no line, never a 0
    const one = await api.data(id, { period: { preset: 'THIS_MONTH' }, userId: employee });
    expect(one.data).toMatchObject({ of: { kind: 'USER', id: employee }, items: [] });
    // the same card for weeks: everybody in the field has a share, so a team or several filters are a sum of people
    const t = await api.template('ORG_ADMIN');
    const weekly = await api.updateTemplate('ORG_ADMIN', {
      version: t.version,
      reason: 'Weeks',
      widgets: [...t.widgets.map(({ id, widget, config }) => (widget === 'target_achievement' ? { id, widget, config: { types: ['VISIT'], periodKind: 'WEEK' } } : { id, widget, config })), { widget: 'target_trend' as const }],
    });
    const node = (whole.data.of as { id: string }).id;
    const sum = await api.data(id, { period: { preset: 'THIS_WEEK' }, nodeId: node, userId: employee });
    expect(sum.data).toMatchObject({ of: { kind: 'PEOPLE' }, periodKind: 'WEEK' });
    const trend = await api.data(weekly.widgets.at(-1)!.id, {});
    if (trend.widget !== 'target_trend') throw new Error(trend.widget);
    expect(trend.data.points).toHaveLength(6);
    expect(trend.data.points[0]).toMatchObject({ target: null, achievementPct: null, reason: 'NO_BASE' });
    expect(trend.data.points.map((p) => p.from)).toEqual([...trend.data.points.map((p) => p.from)].sort());
  });

  describe('figures about targets on a card (P11-K82)', () => {
    const TARGET = 'target_achievement_pct';
    // the lazy seed first, then the stored values themselves
    const types = () => (mockMasterValues('ten_nova', 'target_type'), mockStudioState().tenants.ten_nova!.values.filter((v) => v.listKey === 'target_type' && !v.deleted));
    let saved: boolean[] = [];
    beforeEach(() => {
      saved = types().map((v) => v.active);
    });
    afterEach(() => {
      types().forEach((v, i) => (v.active = saved[i]!));
    });
    /** The Org Admin's kpi_row with the target figure added, saved in the organization's settings. */
    const withTarget = async () => {
      const t = await api.template('ORG_ADMIN');
      const widgets = t.widgets.map(({ id, widget, config }) => ({ id, widget, config: widget === 'kpi_row' ? { ...config, codes: [...(config.codes as string[]), TARGET] } : config }));
      return api.updateTemplate('ORG_ADMIN', { version: t.version, widgets, reason: 'Targets' });
    };
    const card = async (widget: string) => (await api.layout('ORG_ADMIN')).widgets.find((w) => w.widget === widget)!;

    it('names the target type next to data; a card without such a figure has no field', async () => {
      await withTarget();
      const first = types().find((v) => v.active)!;
      const a = await api.data((await card('kpi_row')).id, {});
      expect(a.targetType).toEqual({ code: first.code, label: first.labels.en });
      const counts = await api.data((await card('org_counts')).id, {});
      expect('targetType' in counts).toBe(false);
    });

    it('without an active type: targetType null, the figure is not in data; the settings refuse a new one but keep an old one', async () => {
      const after = await withTarget();
      types().forEach((v) => (v.active = false));
      const a = await api.data((await card('kpi_row')).id, {});
      expect(a.targetType).toBeNull();
      expect(a.widget === 'kpi_row' ? a.data.items.map((x) => x.code) : ['?']).not.toContain(TARGET);
      // the card that has it already can be saved
      const kept = await api.updateTemplate('ORG_ADMIN', { version: after.version, widgets: after.widgets.map(({ id, widget, config }) => ({ id, widget, config })), reason: 'Same' });
      expect(kept.version).toBe(after.version + 1);
      // a card that did not have it: refused on its code
      const i = kept.widgets.findIndex((w) => w.widget === 'node_comparison');
      const widgets = kept.widgets.map(({ id, widget, config }, n) => ({ id, widget, config: n === i ? { ...config, codes: [TARGET] } : config }));
      const e = await err(api.updateTemplate('ORG_ADMIN', { version: kept.version, widgets, reason: 'More' }));
      expect(e.details).toEqual([expect.objectContaining({ path: `widgets.${i}.config.codes.0`, code: 'NOT_ALLOWED', params: { code: TARGET, reason: 'NO_TARGET_TYPE' } })]);
    });
  });
});
