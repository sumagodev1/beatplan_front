import { existsSync, readFileSync, rmSync } from 'node:fs';
import { RECOVERY_LOG_ENV } from './fixtures';

/**
 * Prints how many times the load recovery of e2e/fixtures.ts stepped in during this run — always, also when none
 * did, whatever reporter is used — so a recovery is never silent.
 */
export default function globalTeardown() {
  const file = process.env[RECOVERY_LOG_ENV];
  if (!file || !existsSync(file)) return;
  const rows = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { test: string; description: string });
  rmSync(file, { force: true });
  const tests = new Set(rows.map((r) => r.test));
  console.log(`\nload-recovered: ${rows.length} annotation(s) in ${tests.size} test(s)`);
  for (const r of rows) console.log(`  ${r.test}: ${r.description}`);
}
