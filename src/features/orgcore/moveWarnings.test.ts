/**
 * P11-C48 A3: the hand-over warnings in words — CAPACITY_EXCEEDED and DUPLICATE_VISIT one per day, many days in one
 * line, and a code this web does not know yet as a general sentence (never dropped, never the bare code).
 */
import { describe, expect, it } from 'vitest';
import { hasMessage } from '@/i18n';
import { moveWarning, moveWarningLines } from './LifecycleWizards';
import { MOVE_WARNINGS } from './schemas';

const cap = (date: string, planned: number) => ({ code: 'CAPACITY_EXCEEDED', params: { group: 'visits', toUserId: 'u2', date, planned, max: 8 } });
const dup = (date: string, count: number) => ({ code: 'DUPLICATE_VISIT', params: { group: 'visits', toUserId: 'u2', date, count, customerIds: ['c1'] } });
const names = (id: string) => (id === 'u2' ? 'Ravi' : undefined);

describe('hand-over warnings', () => {
  it('every known code has words', () => {
    for (const c of MOVE_WARNINGS) expect(hasMessage(`p7.life.warn.${c}`), c).toBe(true);
  });
  it('a few days: one line each, with the name, the date and the limit', () => {
    const lines = moveWarningLines([cap('2027-01-05', 10), dup('2027-01-05', 1), dup('2027-01-06', 2)], names);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Ravi would have 10 visits on .+, the limit is 8\.$/);
    expect(lines[1]).toMatch(/^Ravi would visit 1 \S+ twice on /);
    expect(lines[2]).toMatch(/^Ravi would visit 2 \S+ twice on /);
    expect(lines.join(' ')).not.toMatch(/\{|\}/);
  });
  it('many days: one summary line per kind, first and last day, the highest day', () => {
    const lines = moveWarningLines(
      [cap('2027-01-08', 9), cap('2027-01-05', 12), cap('2027-01-06', 9), cap('2027-01-07', 10), ...['04', '05', '06', '07', '08'].map((d) => dup(`2027-01-${d}`, 2))],
      names,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Ravi would have more visits than the limit on 4 days, from .+ to .+ \(up to 12 on one day, the limit is 8\)\.$/);
    expect(lines[1]).toMatch(/twice on 5 days, .+\(10 double visits in all\)\.$/);
  });
  it('a person whose name is not known (yet) is "the new person"', () => {
    expect(moveWarningLines([cap('2027-01-05', 10)], () => undefined)[0]).toMatch(/^The new person would have 10 visits/);
  });
  it('an unknown future code is said in general words, with the other warnings kept', () => {
    const lines = moveWarningLines(
      [
        { code: 'SOMETHING_NEW', params: { x: 1 } },
        { code: 'SAME_REPORTING_NODE', params: {} },
      ],
      names,
    );
    expect(lines).toEqual(['One more point needs checking before this change (code SOMETHING_NEW).', 'The person already reports there; only the other changes apply.']);
    expect(moveWarning({ code: 'SOMETHING_NEW', params: {} })).not.toBe('SOMETHING_NEW');
  });
  it('after the change the same warnings are said in the present (review of 83b947a S9)', () => {
    expect(moveWarningLines([cap('2027-01-05', 10), dup('2027-01-06', 1)], names, true)).toEqual([
      expect.stringMatching(/^Ravi has 10 visits on .+, the limit is 8\.$/),
      expect.stringMatching(/^Ravi visits 1 \S+ twice on /),
    ]);
    const lines = moveWarningLines(
      ['04', '05', '06', '07'].map((d) => cap(`2027-02-${d}`, 9)),
      names,
      true,
    );
    expect(lines).toEqual([expect.stringMatching(/^Ravi has more visits than the limit on 4 days, from /)]);
    expect(lines.join(' ')).not.toMatch(/would/);
  });
});
