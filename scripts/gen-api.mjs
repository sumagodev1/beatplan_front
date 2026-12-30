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
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
    policyFields: d.policyFields.map((f) => ({ path: f.path, section: f.section ?? f.path.split('.')[0], kind: f.kind ?? f.type, options: f.options ?? [], min: f.min ?? null, max: f.max ?? null, integer: Boolean(f.integer), unit: f.unit ?? null, default: f.default, orgOnly: Boolean(f.orgOnly), future: f.future === true, labels: f.labels })),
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

/*
 * Phase 6 shared form engine (PHASE6_CONTRACT §0): beatplan_back/packages/form-engine/src + fixtures are copied
 * verbatim to src/generated/form-engine/ (override the package folder with FORM_ENGINE=path). The web imports it only
 * through src/features/forms/engine.ts.
 */
const enginePkg = resolve(root, process.env.FORM_ENGINE ?? '../beatplan_back/packages/form-engine');
const engineCommitted = resolve(root, 'src/generated/form-engine');
const engineOut = check ? resolve(genDir, 'form-engine') : engineCommitted;
const listFiles = (dir, base = dir) =>
  existsSync(dir) ? readdirSync(dir).flatMap((n) => (statSync(resolve(dir, n)).isDirectory() ? listFiles(resolve(dir, n), base) : [resolve(dir, n).slice(base.length + 1)])) : [];
let engineDrift = false;
if (!existsSync(resolve(enginePkg, 'src'))) {
  console.log(`[gen:api] ${enginePkg}/src not found; kept the committed src/generated/form-engine`);
} else {
  rmSync(engineOut, { recursive: true, force: true });
  mkdirSync(engineOut, { recursive: true });
  for (const f of listFiles(resolve(enginePkg, 'src')).filter((f) => !/\.(test|spec)\.ts$/.test(f))) {
    mkdirSync(dirname(resolve(engineOut, f)), { recursive: true });
    cpSync(resolve(enginePkg, 'src', f), resolve(engineOut, f));
  }
  if (existsSync(resolve(enginePkg, 'fixtures'))) cpSync(resolve(enginePkg, 'fixtures'), resolve(engineOut, 'fixtures'), { recursive: true });
  console.log(`[gen:api] Copied the form engine to ${engineOut}`);
  if (check) {
    const a = listFiles(engineOut).sort();
    const b = listFiles(engineCommitted).sort();
    engineDrift = a.join('|') !== b.join('|') || a.some((f) => readFileSync(resolve(engineOut, f), 'utf8') !== readFileSync(resolve(engineCommitted, f), 'utf8'));
  }
}

/*
 * Phase 6 default masters + terminology catalogue: beatplan_back/prisma/seed-masters.ts (self-contained data module) →
 * src/api/generated/masters-seed.ts, so the in-browser mock seeds exactly the server's lists, codes and term keys.
 */
const mastersTs = resolve(root, process.env.MASTERS_SEED ?? '../beatplan_back/prisma/seed-masters.ts');
if (!existsSync(mastersTs)) {
  console.log(`[gen:api] ${mastersTs} not found; kept masters-seed.ts`);
} else {
  const ts = (await import('typescript')).default;
  // Phase 10: seed-masters.ts imports sibling seed modules (`./seed-rbac.js`), so each relative import is transpiled
  // into a temporary folder as .mjs (type-only imports are erased by the transpiler).
  const tsDir = mkdtempSync(resolve(tmpdir(), 'gen-api-ts-'));
  const done = new Set();
  const transpile = (file) => {
    if (done.has(file)) return;
    done.add(file);
    let js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    js = js.replace(/(from\s+['"])(\.{1,2}\/[^'"]+?)\.js(['"])/g, (_m, a, rel, b) => {
      const dep = resolve(dirname(file), `${rel}.ts`);
      if (!existsSync(dep)) throw new Error(`[gen:api] ${file} imports ${rel}.js but ${dep} is missing`);
      transpile(dep);
      return `${a}./${dep.split('/').pop().replace(/\.ts$/, '.mjs')}${b}`;
    });
    writeFileSync(resolve(tsDir, file.split('/').pop().replace(/\.ts$/, '.mjs')), js);
  };
  transpile(mastersTs);
  const mod = await import(resolve(tsDir, mastersTs.split('/').pop().replace(/\.ts$/, '.mjs')));
  rmSync(tsDir, { recursive: true, force: true });
  const data = { masters: mod.MASTER_DEFAULTS ?? [], terms: mod.TERM_CATALOGUE ?? [] };
  const header = `/* eslint-disable */
// GENERATED by \`npm run gen:api\` from beatplan_back/prisma/seed-masters.ts — do not edit.
export interface SeedMasterValue { code: string; sort: number; labels: { en: string; hi: string; mr: string }; color?: string; metadata?: Record<string, unknown> }
export interface SeedMasterList { key: string; labels: { en: string; hi: string; mr: string }; allowCustom?: boolean; values: SeedMasterValue[] }
export interface SeedTerm { key: string; group: string; labels: { en: string; hi: string; mr: string } }
export const MASTERS_SEED: { masters: SeedMasterList[]; terms: SeedTerm[] } = `;
  writeFileSync(resolve(genDir, 'masters-seed.ts'), `${header}${JSON.stringify(data, null, 2)};\n`);
  console.log(`[gen:api] Wrote ${resolve(genDir, 'masters-seed.ts')}`);
}

/*
 * Phase 11 §13.B3a: the KPI measure catalogue (beatplan_back src/insights/kpi/catalogue.ts) and the seeded KPI
 * definitions (src/planning/planning-defaults.ts KPI_CATALOGUE) → src/api/generated/kpi-seed.ts, so the mock offers the
 * server's measures and default KPIs (override the source folder with BACKEND_SRC=path). Kept when the backend has no
 * measure catalogue yet.
 */
const backendSrc = resolve(root, process.env.BACKEND_SRC ?? '../beatplan_back/src');
const catalogueTs = resolve(backendSrc, 'insights/kpi/catalogue.ts');
const defaultsTs = resolve(backendSrc, 'planning/planning-defaults.ts');
if (!existsSync(catalogueTs) || !existsSync(defaultsTs)) {
  console.log(`[gen:api] ${catalogueTs} not found; kept kpi-seed.ts`);
} else {
  const ts = (await import('typescript')).default;
  const tsDir = mkdtempSync(resolve(tmpdir(), 'gen-api-kpi-'));
  // each module goes to its own file named by its path below src, so equal file names never clash
  const nameOf = (file) => `${file.slice(backendSrc.length + 1).replace(/\//g, '__').replace(/\.ts$/, '')}.mjs`;
  const done = new Set();
  const transpile = (file) => {
    if (done.has(file)) return;
    done.add(file);
    let js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false } }).outputText;
    js = js.replace(/(from\s+['"])(\.{1,2}\/[^'"]+?)\.js(['"])/g, (_m, a, rel, b) => {
      const dep = resolve(dirname(file), `${rel}.ts`);
      if (!existsSync(dep)) throw new Error(`[gen:api] ${file} imports ${rel}.js but ${dep} is missing`);
      transpile(dep);
      return `${a}./${nameOf(dep)}${b}`;
    });
    writeFileSync(resolve(tsDir, nameOf(file)), js);
  };
  transpile(catalogueTs);
  transpile(defaultsTs);
  const cat = await import(resolve(tsDir, nameOf(catalogueTs)));
  const defs = await import(resolve(tsDir, nameOf(defaultsTs)));
  rmSync(tsDir, { recursive: true, force: true });
  const data = {
    measures: cat.MEASURES,
    limits: { maxParts: cat.MAX_PARTS, weight: cat.WEIGHT_LIMIT, maxScale: cat.MAX_SCALE },
    plannedSources: cat.PLANNED_SOURCES,
    kpis: defs.KPI_CATALOGUE.map((k) => ({ code: k.code, labels: k.labels, unit: k.unit, aggregation: k.aggregation, definition: defs.kpiDefinitionOf(k), formula: k.formula, direction: k.direction, thresholds: k.thresholds ?? null, active: k.active !== false })),
  };
  const header = `/* eslint-disable */
// GENERATED by \`npm run gen:api\` from beatplan_back src/insights/kpi/catalogue.ts and src/planning/planning-defaults.ts — do not edit.
import type { KpiSeedData } from '@/features/insights/kpiSeedTypes';

export const KPI_SEED: KpiSeedData = `;
  writeFileSync(resolve(genDir, 'kpi-seed.ts'), `${header}${JSON.stringify(data, null, 2)};\n`);
  console.log(`[gen:api] Wrote ${resolve(genDir, 'kpi-seed.ts')}`);
}

/*
 * Phase 11 §2.10a: the server's answers for KPI-FIX (beatplan_back docs/generated/kpi-fix.json, written by B4a's
 * `npm run kpi-fixture`) → src/api/generated/kpi-fix.json; only mocks and tests import it. Override the source with
 * KPI_FIXTURE=path. Kept when the backend has no fixture file yet.
 */
const kpiFixture = resolve(root, process.env.KPI_FIXTURE ?? '../beatplan_back/docs/generated/kpi-fix.json');
if (!existsSync(kpiFixture)) {
  console.log(`[gen:api] ${kpiFixture} not found; kept kpi-fix.json`);
} else {
  // parsed and written again, so the copy is the same bytes whatever the source's line endings
  writeFileSync(resolve(genDir, 'kpi-fix.json'), `${JSON.stringify(JSON.parse(readFileSync(kpiFixture, 'utf8')), null, 2)}\n`);
  console.log(`[gen:api] Wrote ${resolve(genDir, 'kpi-fix.json')}`);
}

if (check) {
  if (engineDrift) {
    console.error('[gen:api] DRIFT: src/generated/form-engine differs from beatplan_back/packages/form-engine — run `npm run gen:api` and commit.');
    process.exit(1);
  }
  const drift = ['schema.d.ts', 'rbac-seed.ts', 'masters-seed.ts', 'kpi-seed.ts', 'kpi-fix.json'].filter((f) => {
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
