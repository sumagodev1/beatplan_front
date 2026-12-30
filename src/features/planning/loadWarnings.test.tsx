/**
 * P11-C50: a plan's load warnings in words (approver, plan history) and the refusals of a plan's own load.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { fieldMessage, platformErrorView } from '@/features/platform/errors';
import { ApiError } from '@/api/errors';
import { PlanLoadWarnings, loadWarningsOf, planWarningLines } from './LoadWarnings';
import { planLoadWarningSchema } from './schemas';

afterEach(cleanup);
const fmt = { date: (d: string | null | undefined) => `D(${d})`, num: (n: number | null | undefined) => String(n) };
const w = (x: object) => planLoadWarningSchema.parse(x);

describe('plan load warnings', () => {
  it('CAPACITY_EXCEEDED: day, visits, limit and the visits others gave, by name', () => {
    const [line] = planWarningLines(
      [
        w({
          code: 'CAPACITY_EXCEEDED',
          date: '2027-01-05',
          planned: 10,
          max: 8,
          customers: [
            { id: 'c1', name: 'Om Traders' },
            { id: 'c2', name: null },
          ],
        }),
      ],
      fmt,
    );
    expect(line).toMatch(/^On D\(2027-01-05\): 10 \S+, limit 8\. 2 of them were given by others: Om Traders, a \S+ you cannot see\.$/);
  });
  it('EXCEEDS_PARENT (P11-C75): the month, its visits and the commitment; with and without visits given by others', () => {
    const [none, given] = planWarningLines(
      [
        w({ code: 'EXCEEDS_PARENT', date: '2027-01-01', planned: 42, max: 40, customers: [] }),
        w({ code: 'EXCEEDS_PARENT', date: '2027-02-01', planned: 41, max: 40, customers: [{ id: 'c1', name: 'Om Traders' }] }),
      ],
      fmt,
    );
    expect(none).toMatch(/^In January 2027: 42 \S+ where the approved monthly commitment allows 40\. This change did not add to that month\.$/);
    expect(given).toMatch(/^In February 2027: 41 .* 1 of them was given by others: Om Traders\.$/);
  });
  it('one visit given by others is said in the singular; many names are cut', () => {
    const one = planWarningLines([w({ code: 'CAPACITY_EXCEEDED', date: '2027-01-05', planned: 9, max: 8, customers: [{ id: 'c1', name: 'A' }] })], fmt)[0];
    expect(one).toContain('1 of them was given by others: A.');
    const many = planWarningLines(
      [w({ code: 'DUPLICATE_VISIT', date: '2027-01-06', planned: null, max: null, customers: ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((n) => ({ id: n, name: n })) })],
      fmt,
    )[0];
    expect(many).toBe('On D(2027-01-06): planned more than once: A, B, C, D, E and 2 more.');
  });
  it('an unknown code gets a general sentence, with or without a day', () => {
    expect(planWarningLines([w({ code: 'NEW_RULE', date: '2027-01-07' }), w({ code: 'OTHER' })], fmt)).toEqual([
      'On D(2027-01-07): one more point needs checking (code NEW_RULE).',
      'One more point needs checking (code OTHER).',
    ]);
  });
  it('record.data.warnings is read when readable, else nothing', () => {
    expect(loadWarningsOf({ warnings: [{ code: 'DUPLICATE_VISIT', date: '2027-01-06', planned: null, max: null, customers: [] }] })).toHaveLength(1);
    expect(loadWarningsOf({ kind: 'WEEK' })).toEqual([]);
    expect(loadWarningsOf(null)).toEqual([]);
    expect(loadWarningsOf({ warnings: 'x' })).toEqual([]);
  });
  it('the callout lists every warning; none → nothing', () => {
    const { container } = render(<PlanLoadWarnings warnings={[]} />);
    expect(container).toBeEmptyDOMElement();
    render(<PlanLoadWarnings warnings={[w({ code: 'CAPACITY_EXCEEDED', date: '2027-01-05', planned: 10, max: 8, customers: [{ id: 'c1', name: 'Om' }] }), w({ code: 'X' })]} />);
    expect(within(screen.getByTestId('plan-load-warnings')).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Work given by others')).toBeInTheDocument();
  });
  it('refusals of the own load name the customer and the day', () => {
    expect(fieldMessage('DUPLICATE_VISIT', { date: '2027-01-06', customerId: 'c1', customerName: 'Om Traders', policy: 'p' }, 'items')).toMatch(/^Om Traders is planned twice on .*2027.*\.$/);
    expect(fieldMessage('DUPLICATE_VISIT', { date: '2027-01-06', customerId: 'c1', customerName: null }, 'items')).toMatch(/^A \S+ is planned twice on /);
    expect(fieldMessage('CAPACITY_EXCEEDED', { date: '2027-01-06', planned: 22, max: 20 }, 'items')).toMatch(/^22 \S+ on .+, more than the limit of 20\.$/);
    const v = platformErrorView(new ApiError({ status: 409, code: 'CONFLICT', message: 'x', details: { reason: 'ITEM_HAS_VISIT', itemIds: ['i1'] } }));
    expect(v.message).toMatch(/already exists for this item/);
  });
});
