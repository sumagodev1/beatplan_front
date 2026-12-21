/**
 * UI review H1: Phase 7 messages name business nouns only through the tenant terminology placeholders. With the
 * FMCG sample terms ("Outlet(s)", "Route(s)", "Area(s)", "Rep(s)") no Phase 7 message may still say customer, beat,
 * territory or employee.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { en, type MessageKey } from './en';
import { setTermVars, t } from './index';
import { buildTerminology, DEFAULT_TERMINOLOGY } from '@/lib/terminology';

const FMCG = buildTerminology({ customer: 'Outlet', customers: 'Outlets', beat: 'Route', beats: 'Routes', territory: 'Area', territories: 'Areas', employee: 'Rep', employees: 'Reps' });
/** Keys that name the technical concept on purpose (e.g. the terminology editor's own labels). */
const ALLOWED = new Set<string>([]);

describe('Phase 7 messages follow the tenant terminology', () => {
  afterAll(() => setTermVars(DEFAULT_TERMINOLOGY));
  it('no p7.* / p9.* message says customer / beat / territory / employee under FMCG terms', () => {
    setTermVars(FMCG);
    const bad = (Object.keys(en) as MessageKey[])
      .filter((k) => (k.startsWith('p7.') || k.startsWith('p9.')) && !ALLOWED.has(k))
      .map((k) => [k, t(k)] as const)
      .filter(([, v]) => /\b(customers?|beats?|territor(y|ies)|employees?)\b/i.test(v));
    expect(bad).toEqual([]);
  });
});
