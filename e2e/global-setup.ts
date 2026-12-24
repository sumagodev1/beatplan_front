import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECOVERY_LOG_ENV } from './fixtures';

/** Starts this run's list of load recoveries (e2e/fixtures.ts); the workers inherit the path. */
export default function globalSetup() {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-results');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `load-recovered-${process.pid}-${Date.now()}.jsonl`);
  writeFileSync(file, '');
  process.env[RECOVERY_LOG_ENV] = file;
}
