/**
 * Review M12 + merge question 2026-12-29: the suites that read the backend (its OpenAPI document, its source) never
 * pass by skipping. A missing backend file FAILS them — on a developer machine and in CI alike — unless the run opts
 * out explicitly with `CONTRACT_OPTIONAL=1` (then they skip with a loud warning). In a worktree with no beatplan_back
 * beside it, point the suites at a backend copy: `OPENAPI_SPEC` (docs/openapi.json) and `BACKEND_SRC` (src/) — the same
 * overrides `npm run gen:api` uses.
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

export const inCi = () => process.env.CI === 'true' || process.env.CI === '1';
/** The explicit opt-out: only then may a backend-reading suite skip. */
export const contractOptional = () => process.env.CONTRACT_OPTIONAL === '1';

/** A test that fails when the backend file is missing (skipped only with CONTRACT_OPTIONAL=1, and said loudly). */
export function requireBackendFile(available: boolean, path: string, suite: string): void {
  if (!available && contractOptional()) console.warn(`[contract] SKIPPED (CONTRACT_OPTIONAL=1): ${suite} — ${path} not found`);
  describe(`${suite}: backend file`, () => {
    it.skipIf(contractOptional())('is present (set OPENAPI_SPEC / BACKEND_SRC, or CONTRACT_OPTIONAL=1 to skip)', () => {
      expect(available, `${path} is missing — the ${suite} checks cannot run`).toBe(true);
    });
  });
}
/** Kept for the existing suites: the same loud rule. */
export const requireSpecInCi = requireBackendFile;

/**
 * The backend OpenAPI document the contract tests read: `OPENAPI_SPEC` when set (e.g. a copy of the backend's last
 * committed docs/openapi.json while its working tree holds unfinished work — the same override `npm run gen:api` uses),
 * else ../beatplan_back/docs/openapi.json next to this repository.
 */
export const contractSpecPath = (fallback: string): string => process.env.OPENAPI_SPEC || fallback;
/** The backend's src/ folder: `BACKEND_SRC` when set, else the neighbour checkout. */
export const backendSrcPath = (fallback: string): string => process.env.BACKEND_SRC || fallback;
/** Whether a backend file is there (for `describe.skipIf`, next to `requireBackendFile`). */
export const present = (path: string) => existsSync(path);
