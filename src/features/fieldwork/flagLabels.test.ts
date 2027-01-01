/**
 * Language review (Phase 10): every review flag the server writes reads as words, never as a code. The known lists
 * live in `ui.tsx`; the test also scans the backend checkout next to this repository (BACKEND_SRC overrides its `src`
 * folder) for flags it writes and fails on one the web does not list. An unknown flag reads "Marked for review".
 */
import { backendSrcPath, requireBackendFile } from '@/test/contractSpec';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasMessage, setTermVars, t } from '@/i18n';
import { buildTerminology, DEFAULT_TERMINOLOGY } from '@/lib/terminology';
import { ATTENDANCE_FLAGS, codeWord, SERVER_FLAGS, VISIT_FLAGS } from './ui';

/** Upper-case literals on a backend line about flags that are not flags: day source, approval outcomes, the
 * FLAG / BLOCK policy actions and the FLAGGED status. */
const NOT_FLAGS = new Set(['CORRECTION', 'REJECTED', 'RETURNED', 'FLAG', 'BLOCK', 'FLAGGED']);
/** Single places (file, value) where another code stands on a line about flags. Everywhere else the value still counts. */
const NOT_A_FLAG_AT = [
  // the category of a visit's state, beside the flag UNPLANNED_REJECTED (P11-C78)
  { file: 'insights/facts/day-visits.ts', value: 'OPEN' },
  // the approval state of an unplanned visit in the visits report
  { file: 'insights/reports/datasets/visits.ts', value: 'PENDING' },
];

function filesOf(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    // the generated Prisma client holds the whole schema in one line
    if (n === 'generated') return [];
    return statSync(p).isDirectory() ? filesOf(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

describe('review flags read as words', () => {
  it('every flag the web knows has a label; filters offer only labelled flags', () => {
    expect(SERVER_FLAGS.filter((f) => !hasMessage(`p9.flag.${f}`))).toEqual([]);
    for (const f of [...VISIT_FLAGS, ...ATTENDANCE_FLAGS]) expect(SERVER_FLAGS).toContain(f);
  });
  it('the reviewed wording, with the organization terms', () => {
    setTermVars(buildTerminology({ customer: 'Outlet', task: 'Job', tasks: 'Jobs' }));
    try {
      expect(codeWord('flag', 'BEFORE_FIELD_WORK')).toBe('Before field work started');
      expect(codeWord('flag', 'NO_ATTENDANCE')).toBe('No attendance that day');
      expect(codeWord('flag', 'SELFIE_MISSING')).toBe('Selfie missing');
      expect(codeWord('flag', 'NO_DEVICE_TIME')).toBe('Phone time not sent');
      expect(codeWord('flag', 'AUTO_CHECKOUT_CAPPED')).toBe('Auto check-out (time limited)');
      expect(codeWord('flag', 'FOLLOW_UP_DATE_ADJUSTED')).toBe('Follow-up date adjusted');
      expect(codeWord('flag', 'NO_CUSTOMER_LOCATION')).toBe('Outlet has no saved location');
      expect(codeWord('flag', 'TASKS_OVERDUE')).toBe('Overdue jobs');
      expect(t('p8.source.TASK')).toBe('From job');
    } finally {
      setTermVars(DEFAULT_TERMINOLOGY);
    }
  });
  it('a flag this build does not know reads "Marked for review"', () => {
    expect(codeWord('flag', 'SOMETHING_NEW')).toBe('Marked for review');
  });
  const src = backendSrcPath(resolve(__dirname, '../../../../beatplan_back/src'));
  requireBackendFile(existsSync(src), src, 'backend flags');
  it.skipIf(!existsSync(src))('every flag the backend writes is known to the web', () => {
    const found = new Set<string>();
    for (const file of filesOf(src)) {
      const here = relative(src, file).split(sep).join('/');
      const other = (value: string) => NOT_FLAGS.has(value) || NOT_A_FLAG_AT.some((x) => x.file === here && x.value === value);
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!/flags?\b/i.test(line) || /^\s*(\*|\/\/)/.test(line)) continue;
        for (const m of line.matchAll(/'([A-Z][A-Z_]{3,})'/g)) if (!other(m[1])) found.add(m[1]);
      }
    }
    expect(found.size).toBeGreaterThan(20);
    expect([...found].filter((f) => !SERVER_FLAGS.includes(f)).sort()).toEqual([]);
  });
});
