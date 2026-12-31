import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { byCode, openCode, placeOf } from './codes';

describe('codes of the server that can grow', () => {
  const row = z.object({ kind: openCode(['A', 'B']) });

  it('takes a known and an unknown code, but nothing that is no code', () => {
    expect(row.parse({ kind: 'A' }).kind).toBe('A');
    expect(row.parse({ kind: 'LATER' }).kind).toBe('LATER');
    for (const kind of ['', null, undefined, 1, {}]) expect(row.safeParse({ kind }).success).toBe(false);
  });

  it('a table answers the fallback for an unknown code, also for names every object has', () => {
    const tone = { A: 'green' };
    expect(byCode(tone, 'A', 'neutral')).toBe('green');
    expect(byCode(tone, 'LATER', 'neutral')).toBe('neutral');
    expect(byCode(tone, 'constructor', 'neutral')).toBe('neutral');
  });

  it('an unknown code is sorted after the known ones', () => {
    expect(['LATER', 'B', 'A'].sort((x, y) => placeOf(['A', 'B'], x) - placeOf(['A', 'B'], y))).toEqual(['A', 'B', 'LATER']);
  });
});
