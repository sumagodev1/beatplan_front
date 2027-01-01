/**
 * Phase 11 W3–W6: every request of the reports, the builder, saved views, exports and dashboards goes through the real
 * client to the in-browser mock, and both what the web sends and what the mock answers are held against the server's
 * docs/openapi.json (or OPENAPI_SPEC). This compares with the server's document, not with a running server.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock } from '@/features/orgcore/mock';
import { installPlanningMock } from '@/features/planning/mock';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { openApiCheck, type OpenApiDoc } from '@/test/openapiCheck';
import { installExportsMock } from './exports/mock';
import { installInsightsMock } from './mock';
import { builderApiFor } from './builder/api';
import { cardRequest } from './dashboards/boardModel';
import { dashboardsApiFor } from './dashboards/api';
import type { ReportQuery } from './builder/schemas';
import { exportsApiFor } from './exports/api';
import { reportsApiFor } from './reports/api';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Requests of reports and dashboards');

const T = 'ten_nova';
const server = createMockServer();
interface Seen {
  method: string;
  path: string;
  body: unknown;
  answer: unknown;
}
const seen: Seen[] = [];
const recording: typeof fetch = async (input, init) => {
  const res = await server.fetch(input as never, init as never);
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://x');
  const text = await res.clone().text();
  seen.push({ method: init?.method ?? 'GET', path: url.pathname.replace(/^\/api\/v1/, ''), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, answer: res.ok && text ? JSON.parse(text) : null });
  return res;
};
const client = () => createHttpClient({ baseUrl: '/api/v1', fetch: recording, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });

let me = '';
const auth = { tenantCaller: () => ({ tenantId: T, userId: me, viaToken: false }) };
beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  me = getWs(T).employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  useSession.setState({ tenantId: T, userId: me } as never);
  installRbacMock(server, auth, { persist: false });
  installPlatformMock(server, { platformCaller: () => null, adminTenant: () => T }, { persist: false });
  installHierarchyMock(server, auth, { persist: false });
  installStudioMock(server, auth, { persist: false });
  installOrgCoreMock(server, auth, { persist: false });
  installPlanningMock(server, auth, { persist: false });
  installInsightsMock(server, auth, { persist: false });
  installExportsMock(server, auth, { persist: false });
});

describe.skipIf(!available)('step 3 against the server’s document', () => {
  const doc = available ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as OpenApiDoc) : { paths: {}, components: { schemas: {} } };
  const { differences, operation, bodyOf, answerOf } = openApiCheck(doc);
  /** Runs the calls and holds each request they made against the document. */
  const compare = async (run: () => Promise<unknown>): Promise<string[]> => {
    seen.length = 0;
    await run();
    expect(seen.length).toBeGreaterThan(0);
    return seen.flatMap(({ method, path, body, answer }) => {
      const hit = operation(method, path);
      if (!hit) return [`${method} ${path}: the server has no such request`];
      const name = `${method} ${hit.path}`;
      const wants = bodyOf(hit.op);
      const gives = answerOf(hit.op);
      return [
        ...(wants ? differences(wants, body ?? {}, 'sent') : body && Object.keys(body).length ? ['sent: the server takes no body'] : []),
        ...(answer === null ? ['answer: the mock refused'] : gives ? differences(gives, answer, 'answer') : []),
      ].map((d) => `${name} ${d}`);
    });
  };
  const short = (all: string[]) => [...new Set(all.map((x) => x.replace(/\[\d+\]/g, '[]')))];
  const QUERY: ReportQuery = {
    dataset: 'customer',
    columns: [],
    filters: [{ field: 'status', op: 'isNotEmpty' }],
    groupBy: [{ field: 'status' }],
    aggregates: [{ fn: 'COUNT' }],
    rollups: [],
    sort: [],
  };

  it('standard reports: the list, a definition, a run', async () => {
    const api = reportsApiFor(client);
    expect(
      short(
        await compare(async () => {
          for (const r of (await api.list()).reports.slice(0, 6)) {
            await api.definition(r.code);
            await api.run(r.code, { filters: { period: { preset: 'THIS_WEEK' } }, page: 1, pageSize: 50 });
          }
        }),
      ),
    ).toEqual([]);
  });

  it('the builder and saved views: data, values, a question, and a view from saving to deleting', async () => {
    const api = builderApiFor(client);
    expect(
      short(
        await compare(async () => {
          for (const d of await api.datasets()) await api.dataset(d.key);
          await api.values('customer', 'status');
          await api.query({ query: QUERY, page: 1, pageSize: 50 });
          const v = await api.createView({ view: { name: 'Contract', source: 'BUILDER', query: QUERY } }, 'op-1');
          await api.view(v.id);
          await api.views();
          await api.runView(v.id, 1, 50);
          await api.updateView(v.id, { version: v.version, name: 'Contract 2' });
          const copy = await api.copyView(v.id, 'op-2', 'Contract 3');
          await api.deleteView(copy.view.id);
        }),
      ),
    ).toEqual([]);
  });

  it('exports: options, a file of a report, a view and a query, then get, list, cancel and repeat', async () => {
    const api = exportsApiFor(client);
    const views = builderApiFor(client);
    const v = await views.createView({ view: { name: 'For a file', source: 'BUILDER', query: QUERY } }, 'op-3');
    expect(
      short(
        await compare(async () => {
          await api.options();
          const code = (await reportsApiFor(client).list()).reports[0]!.code;
          await api.request({ source: { report: code }, format: 'CSV', filters: { period: { preset: 'THIS_WEEK' } } }, 'op-4');
          await api.request({ source: { view: v.id }, format: 'CSV' }, 'op-5');
          const made = await api.request({ source: { query: { ...QUERY } }, format: 'CSV' }, 'op-6');
          const id = made.job.id;
          await api.get(id);
          await api.list();
          await api.cancel(id);
          await api.repeat(id, 'op-7');
        }),
      ),
    ).toEqual([]);
  });

  it('dashboards: the list, every card of each, my own cards, and the organization’s settings', async () => {
    const api = dashboardsApiFor(client);
    expect(
      short(
        await compare(async () => {
          for (const b of await api.list()) {
            const l = await api.layout(b.key);
            for (const w of l.widgets) await api.data(w.id, cardRequest(w, { preset: 'THIS_WEEK' }, {}));
            await api.choose(b.key, { hidden: l.widgets.slice(0, 1).map((w) => w.id), order: l.widgets.map((w) => w.id), period: 'LAST_WEEK' });
          }
          const first = (await api.templates())[0]!;
          const x = await api.template(first.key);
          const changed = await api.updateTemplate(x.key, { version: x.version, reason: 'contract', active: true });
          await api.resetTemplate(x.key, { version: changed.version, reason: 'contract' });
        }),
      ),
    ).toEqual([]);
  });
});
