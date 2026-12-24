#!/usr/bin/env node
/**
 * Phase 11 release check (PHASE11_CONTRACT §9, v2.1): nothing goes to `main` while an insights route still shows
 * `NotAvailableYet` or is not `live` (it would show "This area is being connected" against the real server). Run by
 * module Z before the merge; not part of `npm test`, because it is red on purpose during the phase.
 *
 *   npm run check:release
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.SCREENS_FILE ?? resolve(root, 'src/app/screens.ts');
const src = readFileSync(file, 'utf8');

/** The insights routes of §9 per portal (paths relative to the portal base). */
export const INSIGHTS_ROUTES = {
  ORG_ROUTES: ['', 'reports', 'reports/view/:reportCode', 'reports/builder', 'reports/exports', 'calendar', 'map', 'settings/dashboards', 'settings/kpis'],
  MANAGER_ROUTES: ['', 'performance', 'reports', 'calendar', 'map'],
  EMPLOYEE_ROUTES: ['', 'calendar'],
};

const problems = [];
for (const [list, paths] of Object.entries(INSIGHTS_ROUTES)) {
  const start = src.indexOf(`export const ${list}`);
  if (start < 0) {
    problems.push(`${list} not found in ${file}`);
    continue;
  }
  const end = src.indexOf('\n];', start);
  const lines = src.slice(start, end).split('\n');
  for (const line of lines) {
    const m = /\{\s*path:\s*'([^']*)'/.exec(line);
    if (!m) continue;
    if (line.includes('NotAvailableYet')) problems.push(`${list} '${m[1]}' still shows NotAvailableYet`);
    if (paths.includes(m[1]) && !/\blive:\s*true\b/.test(line)) problems.push(`${list} '${m[1]}' is an insights route that is not live`);
  }
  for (const p of paths) if (!lines.some((l) => l.includes(`path: '${p}'`))) problems.push(`${list} '${p}' has no route`);
}

if (problems.length) {
  console.error(`[check:release] ${problems.length} insights route(s) not ready for main:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('[check:release] every insights route is built and live');
