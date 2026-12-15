/**
 * Code review H6: the committed generated client code (schema.d.ts, rbac-seed.ts) must match a fresh generation from
 * the backend's published contract (docs/openapi.json, docs/authz-seed.json). Skipped when the backend checkout is not
 * next to this repository on a developer machine; in CI (`CI=true`) a missing backend spec fails (review M12).
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { requireSpecInCi } from '@/test/contractSpec';

const root = resolve(__dirname, '../../..');
const backend = resolve(root, '../beatplan_back/docs/openapi.json');

requireSpecInCi(existsSync(backend), backend, 'generated API code');
describe.skipIf(!existsSync(backend))('generated API code', () => {
  it('matches the backend contract (run `npm run gen:api` when this fails)', () => {
    const res = spawnSync(process.execPath, [resolve(root, 'scripts/gen-api.mjs'), '--check'], { encoding: 'utf8' });
    expect(res.stderr).not.toContain('DRIFT');
    expect(res.status).toBe(0);
  }, 60_000);
});
