/**
 * Phase 11 W2: every route the insights mock answers must exist on the server with its method (backend
 * docs/openapi.json, or OPENAPI_SPEC). A mock route the server doesn't have would make a screen work in the demo and
 * fail against the server (e.g. a filter list under the wrong path), so it fails here.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MockServer } from '@/api';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { installInsightsMock } from './mock';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Insights mock routes');

/** The routes a mock registers, read by a recorder in place of the server. */
function routesOf(install: (server: MockServer) => void): string[] {
  const out: string[] = [];
  const recorder = {
    on(method: string, path: string) {
      out.push(`${method} ${path}`);
      return recorder;
    },
  };
  install(recorder as unknown as MockServer);
  return out;
}

/** `/a/{id}/b` of OpenAPI and `/a/:id/b` of the mock as one shape. */
/** B9 (calendar and map, shapes from the B9 builder 2026-12-29): announced, not in docs/openapi.json yet. */
const SERVER_PENDING = ['GET /insights/calendar', 'GET /insights/calendar/day', 'GET /insights/map'];
const shape = (path: string) => path.replace(/\{[^}]+\}/g, ':').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ':');

describe.skipIf(!available)('insights mock routes exist on the server', () => {
  const doc = available ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { paths: Record<string, Record<string, unknown>> }) : { paths: {} };
  const server = new Set(Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${shape(p.replace(/^\/api\/v1/, ''))}`)));
  const routes = routesOf((s) => installInsightsMock(s, { tenantCaller: () => ({ tenantId: 't', userId: 'u', viaToken: false }) }, { persist: false }));

  it('registers the figures routes', () => {
    expect(routes).toEqual(expect.arrayContaining(['POST /kpis/values', 'POST /kpis/breakdown', 'GET /insights/filter-options']));
  });

  it('has no route the server lacks, except the ones a server builder has announced and not published yet', () => {
    const missing = routes.filter((r) => {
      const [method, path] = r.split(' ');
      return !server.has(`${method} ${shape(path)}`);
    });
    expect(missing.filter((r) => !SERVER_PENDING.includes(r))).toEqual([]);
  });

  it('a route the server has published leaves the pending list', () => {
    expect(SERVER_PENDING.filter((r) => server.has(`${r.split(' ')[0]} ${shape(r.split(' ')[1])}`))).toEqual([]);
  });
});
