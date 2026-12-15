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
