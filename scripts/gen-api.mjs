#!/usr/bin/env node
/**
 * Generate TypeScript types from the backend OpenAPI document.
 *   npm run gen:api
 * Source: ../beatplan_back/docs/openapi.json (override with OPENAPI_SPEC=path)
 * Output: src/api/generated/schema.d.ts
 * Also writes src/api/generated/rbac-seed.ts from ../beatplan_back/docs/authz-seed.json (override with AUTHZ_SEED=path) —
 * the backend's platform authorization data (permission catalogue, gates, surfaces, role templates, navigation items,
 * policy field definitions, role status transitions) so the app and the in-browser mock use the server's data.
 * Exits 0 with a clear message while the backend has not published the spec yet.
 *
 *   node scripts/gen-api.mjs --check   (npm run gen:api:check; also run by the unit tests)
 * Generates into a temporary folder and fails when the committed files differ (drift between the backend contract and
 * the committed client code: run `npm run gen:api` and commit).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spec = resolve(root, process.env.OPENAPI_SPEC ?? '../beatplan_back/docs/openapi.json');
const check = process.argv.includes('--check');
const committedDir = resolve(root, 'src/api/generated');
const genDir = check ? mkdtempSync(resolve(tmpdir(), 'gen-api-')) : committedDir;
const out = resolve(genDir, 'schema.d.ts');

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

/*
 * Phase 4 platform authorization seed: beatplan_back/docs/authz-seed.json (published by the backend's `npm run openapi`
 * next to openapi.json; shape in PHASE4_CONTRACT §11) → src/api/generated/rbac-seed.ts. Gated navigation items get
 * their gate's any-of set as `permissionKeys` (like GET /me/navigation answers).
 */
const seedJson = resolve(root, process.env.AUTHZ_SEED ?? '../beatplan_back/docs/authz-seed.json');
const seedOut = resolve(genDir, 'rbac-seed.ts');
if (!existsSync(seedJson)) {
  console.log(`[gen:api] ${seedJson} not found; kept ${seedOut}`);
} else {
  const d = JSON.parse(readFileSync(seedJson, 'utf8'));
  const gates = d.gates ?? {};
  const unknownGate = (d.navigation ?? []).find((n) => n.gateKey && !gates[n.gateKey]);
  if (unknownGate) {
    console.error(`[gen:api] navigation item ${unknownGate.surface}:${unknownGate.key} names unknown gate ${unknownGate.gateKey}`);
    process.exit(1);
  }
  const out = {
    version: d.version ?? 1,
    catalogueVersion: d.catalogueVersion ?? d.version ?? 1,
    groups: d.groups.map((g) => ({ key: g.key, labels: g.labels, sortOrder: g.sortOrder })),
    permissions: (d.catalogue ?? d.permissions).map((p, i) => ({ key: p.key, groupKey: p.groupKey, moduleKey: p.moduleKey ?? null, labels: p.labels, channel: p.channel, sensitive: Boolean(p.sensitive), sortOrder: p.sortOrder ?? (i + 1) * 10 })),
    templates: [...(d.roleTemplates ?? d.templates)]
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.key.localeCompare(b.key))
      .map((t) => ({ key: t.key, labels: t.labels, descriptionLabels: t.descriptionLabels ?? {}, dataScope: t.dataScope, scopeMaxDepth: t.scopeMaxDepth ?? null, permissionKeys: t.permissionKeys, platformOnly: Boolean(t.platformOnly) })),
    systemRoleTemplateKeys: (d.systemRoles ?? []).map((r) => r.key ?? r.templateKey),
    gates,
    surfaces: [...(d.surfaces ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)).map((s) => ({ key: s.key, accessPermissionKey: s.accessPermissionKey, maxItems: s.maxItems ?? null, overflowSurface: s.overflowSurface ?? null })),
    navigation: d.navigation.map((n) => ({ key: n.key, surface: n.surface, parentKey: n.parentKey ?? null, labels: n.labels, icon: n.icon ?? null, route: n.route ?? null, order: n.order, permissionKeys: n.gateKey ? [...gates[n.gateKey]] : (n.permissionKeys ?? []), gateKey: n.gateKey ?? null, moduleKey: n.moduleKey ?? null })),
    policyFields: d.policyFields.map((f) => ({ path: f.path, section: f.section ?? f.path.split('.')[0], kind: f.kind ?? f.type, options: f.options ?? [], min: f.min ?? null, max: f.max ?? null, integer: Boolean(f.integer), unit: f.unit ?? null, default: f.default, orgOnly: Boolean(f.orgOnly), labels: f.labels })),
    demoRoles: (d.demoRoles ?? []).map((r) => ({ key: r.key, name: r.name, dataScope: r.dataScope, scopeMaxDepth: r.scopeMaxDepth ?? null, permissionKeys: r.permissionKeys, calculatedChannel: r.calculatedChannel })),
    roleStatusTransitions: (d.roleStatusTransitions ?? []).map((x) => ({ from: x.from, to: x.to, action: x.action, labels: x.labels ?? { en: x.action } })),
  };
  const header = `/* eslint-disable */
// GENERATED by \`npm run gen:api\` from beatplan_back/docs/authz-seed.json — do not edit.
import type { ServerSeed } from '@/features/rbac/seedTypes';

export const SERVER_SEED: ServerSeed = `;
  writeFileSync(seedOut, `${header}${JSON.stringify(out, null, 2)};\n`);
  console.log(`[gen:api] Wrote ${seedOut}`);
}

if (check) {
  const drift = ['schema.d.ts', 'rbac-seed.ts'].filter((f) => {
    const fresh = resolve(genDir, f);
    if (!existsSync(fresh)) return false;
    return readFileSync(fresh, 'utf8') !== readFileSync(resolve(committedDir, f), 'utf8');
  });
  if (drift.length) {
    console.error(`[gen:api] DRIFT: ${drift.join(', ')} differ from the backend contract — run \`npm run gen:api\` and commit.`);
    process.exit(1);
  }
  console.log('[gen:api] generated code matches the backend contract');
}
