/** Phase 11 W5: the pure rules of the builder. */
import { describe, expect, it } from 'vitest';
import { emptyQuery, filterReady, newFilter, operatorsOf, problemsOf, queryOfView, removeTotal, requestOf, sortKeysOf, tidy, withOperator } from './model';
import { datasetSchema, type BuilderDataset, type ReportQuery } from './schemas';
import { searchOfStandardView } from './standardView';

const fl = (key: string, type: string, operators: string[], more: Record<string, unknown> = {}) => ({
  key,
  label: key.toUpperCase(),
  type,
  operators,
  groupable: true,
  aggregates: type === 'number' || type === 'meters' ? ['SUM', 'AVG', 'COUNT_DISTINCT'] : ['COUNT_DISTINCT'],
  aggregatable: true,
  sortable: true,
  sensitivity: 'NONE',
  permission: null,
  dateField: false,
  custom: false,
  ...more,
});
const D: BuilderDataset = datasetSchema.parse({
  key: 'visit',
  label: 'Visits',
  kind: 'CORE',
  fields: [
    fl('name', 'text', ['eq', 'contains', 'in', 'SOMETHING_NEW']),
    fl('minutes', 'number', ['eq', 'gt', 'between']),
    fl('distance', 'meters', ['gt']),
    fl('state', 'status', ['in', 'eq'], { values: [{ code: 'DONE', label: 'Done' }] }),
    fl('secret', 'text', ['eq'], { sortable: false }),
  ],
  dateFields: [],
  defaultDateField: null,
  defaultPeriod: null,
  relations: [{ key: 'orders', label: 'Orders', dataset: 'order', fields: [fl('amount', 'number', ['gt'])] }],
  ageing: false,
});
const q = (x: Partial<ReportQuery>): ReportQuery => ({ ...emptyQuery('visit'), ...x });

describe('what a field can be asked', () => {
  it('offers only operators this web can fill in, and starts with a usual one', () => {
    expect(operatorsOf(D.fields[0]!)).toEqual(['eq', 'contains', 'in']);
    expect(newFilter(D.fields[0]!)).toEqual({ field: 'name', op: 'contains' });
    expect(newFilter(D.fields[3]!)).toEqual({ field: 'state', op: 'in' });
    expect(newFilter(D.fields[1]!)).toEqual({ field: 'minutes', op: 'eq' });
  });
  it('keeps a value only while it still fits the comparison', () => {
    expect(withOperator({ field: 'minutes', op: 'eq', value: 5 }, 'gt')).toEqual({ field: 'minutes', op: 'gt', value: 5 });
    expect(withOperator({ field: 'minutes', op: 'eq', value: 5 }, 'between')).toEqual({ field: 'minutes', op: 'between' });
  });
  it('knows when a value is missing, not a number, or withheld', () => {
    const [name, minutes] = D.fields;
    expect(filterReady(minutes, { field: 'minutes', op: 'gt', value: '12.5' })).toBe(true);
    expect(filterReady(minutes, { field: 'minutes', op: 'gt', value: 'many' })).toBe(false);
    expect(filterReady(minutes, { field: 'minutes', op: 'between', value: ['1', ''] })).toBe(false);
    expect(filterReady(name, { field: 'name', op: 'isEmpty' })).toBe(true);
    expect(filterReady(name, { field: 'name', op: 'eq', value: { restricted: true } as never })).toBe(false);
    expect(filterReady(name, { field: 'name', op: 'lastDays', value: 367 })).toBe(false);
  });
});

describe('the question', () => {
  it('says what is missing at the server’s paths', () => {
    expect(problemsOf(q({}), D)).toEqual({ columns: 'insights.builder.need.columns' });
    const p = problemsOf(q({ filters: [{ field: 'name', op: 'eq' }], aggregates: [{ fn: 'SUM' }], rollups: [{ relation: 'orders', fn: 'SUM', filters: [{ field: 'amount', op: 'gt' }] }] }), D);
    expect(Object.keys(p).sort()).toEqual(['aggregates.0.field', 'filters.0.value', 'rollups.0.field', 'rollups.0.filters.0.value']);
  });
  it('orders rows by any sortable field and groups only by what is shown', () => {
    expect(sortKeysOf(q({ columns: [{ field: 'minutes' }] }), D)).toEqual(['minutes', 'name', 'distance', 'state']);
    expect(sortKeysOf(q({ groupBy: [{ field: 'state' }], aggregates: [{ fn: 'COUNT' }], rollups: [{ relation: 'orders', fn: 'COUNT' }] }), D)).toEqual(['state', 'aggregate:0', 'rollup:0']);
  });
  it('after a change, order and chart name only what is still there', () => {
    const was = q({
      groupBy: [{ field: 'state' }],
      aggregates: [{ fn: 'COUNT' }],
      sort: [
        { by: 'state', dir: 'ASC' },
        { by: 'aggregate:1', dir: 'DESC' },
      ],
      chart: { kind: 'BAR', x: 'gone', y: ['aggregate:1'] },
    });
    const now = tidy(was, D);
    expect(now.sort).toEqual([{ by: 'state', dir: 'ASC' }]);
    expect(now.chart).toEqual({ kind: 'BAR', x: 'state', y: ['aggregate:0'] });
    // a limited distance is never drawn, and without a group there is no chart
    expect(tidy({ ...was, aggregates: [{ fn: 'SUM', field: 'distance' }] }, D).chart).toBeUndefined();
    expect(tidy({ ...was, groupBy: [] }, D).chart).toBeUndefined();
  });
  it('taking a total away moves the names of the later ones', () => {
    const was = q({
      groupBy: [{ field: 'state' }],
      aggregates: [{ fn: 'COUNT' }, { fn: 'SUM', field: 'minutes' }, { fn: 'AVG', field: 'minutes' }],
      sort: [
        { by: 'aggregate:1', dir: 'ASC' },
        { by: 'aggregate:2', dir: 'DESC' },
      ],
      chart: { kind: 'BAR', x: 'state', y: ['aggregate:0', 'aggregate:2'] },
    });
    const now = removeTotal(was, 'aggregates', 1);
    expect(now.aggregates).toEqual([{ fn: 'COUNT' }, { fn: 'AVG', field: 'minutes' }]);
    expect(now.sort).toEqual([{ by: 'aggregate:1', dir: 'DESC' }]);
    expect(now.chart?.y).toEqual(['aggregate:0', 'aggregate:1']);
  });
  it('sends numbers as numbers and no empty names; a stored question without lists can be edited', () => {
    expect(requestOf(q({ columns: [{ field: 'name', label: '  ' }], filters: [{ field: 'minutes', op: 'between', value: ['1', '20'] }] }), D)).toEqual({
      ...emptyQuery('visit'),
      columns: [{ field: 'name' }],
      filters: [{ field: 'minutes', op: 'between', value: [1, 20] }],
    });
    expect(queryOfView({ dataset: 'visit', columns: [{ field: 'name' }] })).toEqual(q({ columns: [{ field: 'name' }] }));
    expect(queryOfView({ filters: {} })).toBeNull();
  });
});

it('a saved view of a standard report as the address of its page', () => {
  const s = new URLSearchParams(
    searchOfStandardView({ filters: { period: { preset: 'LAST_WEEK' }, userId: 'u1', includeInactive: true, status: ['P', 'A'], min: 5 }, columns: ['day', 'person'], sort: { key: 'day', dir: 'DESC' } }, 'v1'),
  );
  expect(Object.fromEntries(s)).toEqual({ period: 'LAST_WEEK', inactive: '1', userId: 'u1', 'f.status': 'P,A', 'f.min': '5', cols: 'day,person', sort: 'day:DESC', view: 'v1' });
});
