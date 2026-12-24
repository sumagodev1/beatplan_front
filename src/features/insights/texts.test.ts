/** Phase 11 §9: every insights text lives in en.p11.ts with the prefix `insights.`, and nowhere else. */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { en } from '@/i18n/en';
import { enP11 } from '@/i18n/en.p11';

const I18N = resolve(__dirname, '../../i18n');

describe('insights texts', () => {
  it('are defined only in en.p11.ts', () => {
    for (const f of readdirSync(I18N).filter((n) => /^en\..+\.ts$/.test(n) && n !== 'en.p11.ts')) {
      expect(readFileSync(join(I18N, f), 'utf8'), f).not.toMatch(/['"]insights\./);
    }
    expect(Object.keys(en).filter((k) => k.startsWith('insights.')).sort()).toEqual(Object.keys(enP11).filter((k) => k.startsWith('insights.')).sort());
  });

  it('have the §10 keys with their placeholders', () => {
    const want: Record<string, string[]> = { base: ['part', 'total'], asOf: ['time'], changedAfterClosure: ['value'], movedOn: ['count'], restated: ['date'], filterIgnored: ['filter'], previous: ['value'], ranking: ['kpi'] };
    for (const k of ['myFigures', 'teamFigures', 'calendar', 'today', 'week', 'month', 'noBase', 'building', 'hiddenPeople', 'retention', 'layers', 'emptyDay', 'emptyPeriod', 'offlineTeam', 'openReports', ...Object.keys(want)]) {
      const text = (enP11 as Record<string, string>)[`insights.${k}`];
      expect(text, k).toBeTruthy();
      for (const v of want[k] ?? []) expect(text, k).toContain(`{${v}}`);
    }
  });
});
