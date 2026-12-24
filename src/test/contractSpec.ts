/**
 * Review M12: a missing backend spec skips the contract tests on a developer machine (backend not checked out) but
 * FAILS them in CI (`CI=true`), so a broken checkout can never turn the contract checks green by skipping.
 */
import { describe, expect, it } from 'vitest';

export const inCi = () => process.env.CI === 'true' || process.env.CI === '1';

export function requireSpecInCi(available: boolean, path: string, suite: string): void {
  if (!available && !inCi()) console.warn(`[contract] SKIPPED: ${path} not found (backend checkout missing)`);
  describe(`${suite}: backend spec`, () => {
    it.runIf(inCi())('is present in CI', () => {
      expect(available, `${path} is missing — the contract tests cannot run`).toBe(true);
    });
  });
}

/**
 * The backend OpenAPI document the contract tests read: `OPENAPI_SPEC` when set (e.g. a copy of the backend's last
 * committed docs/openapi.json while its working tree holds unfinished work — the same override `npm run gen:api` uses),
 * else ../beatplan_back/docs/openapi.json next to this repository.
 */
export const contractSpecPath = (fallback: string): string => process.env.OPENAPI_SPEC || fallback;
