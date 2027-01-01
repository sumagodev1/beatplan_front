/** Design review at the end of Phase 11: a code of the server or a permission key is never a word on a screen. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '@/i18n/en';
import { t, type MessageKey } from '@/i18n';
import { SEED_TEMPLATES } from '@/features/rbac/seed';

describe('codes as words', () => {
  it.each(SEED_TEMPLATES.map((x) => x.key))('role template %s has a name', (key) => {
    expect(Object.hasOwn(en, `rbac.template.${key}`)).toBe(true);
    expect(t(`rbac.template.${key}` as MessageKey)).toBe(SEED_TEMPLATES.find((x) => x.key === key)!.labels.en);
  });
  it('a dashboard that is not open says which permission is missing by its name, not its key', () => {
    for (const key of ['insights.dashboard.orgDeniedHint', 'insights.dashboard.teamDeniedHint'] as const) expect(t(key)).not.toMatch(/\w+\.\w+\.\w+/);
  });
  it('a report never has its code as its title', () => {
    const page = readFileSync('src/features/insights/reports/ReportPage.tsx', 'utf8');
    expect(page).not.toMatch(/title=\{(?:[^}]*\?\? )?code\}|title \?\? code/);
  });
});
