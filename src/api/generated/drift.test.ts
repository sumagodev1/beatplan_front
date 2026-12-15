/**
 * Code review H6: the committed generated client code (schema.d.ts, rbac-seed.ts) must match a fresh generation from
 * the backend's published contract (docs/openapi.json, docs/authz-seed.json). Skipped when the backend checkout is not
 * next to this repository (e.g. a frontend-only CI job, which runs `npm run gen:api:check` after checking it out).
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const backend = resolve(root, '../beatplan_back/docs/openapi.json');

describe.skipIf(!existsSync(backend))('generated API code', () => {
  it('matches the backend contract (run `npm run gen:api` when this fails)', () => {
    const res = spawnSync(process.execPath, [resolve(root, 'scripts/gen-api.mjs'), '--check'], { encoding: 'utf8' });
    expect(res.stderr).not.toContain('DRIFT');
    expect(res.status).toBe(0);
  }, 60_000);
});
