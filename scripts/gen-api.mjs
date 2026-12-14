#!/usr/bin/env node
/**
 * Generate TypeScript types from the backend OpenAPI document.
 *   npm run gen:api
 * Source: ../beatplan_back/docs/openapi.json (override with OPENAPI_SPEC=path)
 * Output: src/api/generated/schema.d.ts
 * Exits 0 with a clear message while the backend has not published the spec yet.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spec = resolve(root, process.env.OPENAPI_SPEC ?? '../beatplan_back/docs/openapi.json');
const out = resolve(root, 'src/api/generated/schema.d.ts');

if (!existsSync(spec)) {
  console.log(`[gen:api] OpenAPI spec not found at ${spec}`);
  console.log('[gen:api] Nothing to generate yet. Publish the backend spec (beatplan_back/docs/openapi.json) and re-run `npm run gen:api`.');
  process.exit(0);
}

mkdirSync(dirname(out), { recursive: true });
const bin = resolve(root, 'node_modules/.bin/openapi-typescript');
const res = spawnSync(bin, [spec, '-o', out], { stdio: 'inherit', shell: process.platform === 'win32' });
if (res.status !== 0) {
  console.error('[gen:api] openapi-typescript failed');
  process.exit(res.status ?? 1);
}
console.log(`[gen:api] Wrote ${out}`);
