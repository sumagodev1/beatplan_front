/**
 * P11-B210: a target that is missed never looks reached, whatever shortens the figure (phone: src/core/insights/tile.ts).
 * Every place that writes an achievement: tile, ranking, breakdown, trend, the words for screen readers.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { formatBase, formatFullValue, formatTile, formatValue } from './kpiFormat';
import { KpiTile } from './KpiTile';
import { PeopleBreakdown } from './widgets/PeopleBreakdown';
import { Ranking } from './widgets/Ranking';
import { VisitTrend } from './widgets/VisitTrend';
import type { KpiBreakdown, KpiValue, KpiValues } from './types';

const kv = (value: string | null, over: Partial<KpiValue> = {}): KpiValue => ({ code: 'target_achievement_pct', label: 'Target achievement %', unit: 'PERCENT', direction: 'UP', value, definitionVersion: 1, ...over });

describe('the figure alone', () => {
  it('below 100 it is never "100.0%"', () => {
    expect(['99.94', '99.95', '99.96', '99.99', '100.00'].map((v) => formatTile(v, 'PERCENT'))).toEqual(['99.9%', '99.9%', '99.9%', '99.9%', '100.0%']);
  });
  it('lower is better: above 100 it is never "100.0%" either', () => {
    expect(['100.01', '100.04', '100.05', '120.00'].map((v) => formatTile(v, 'PERCENT'))).toEqual(['100.01%', '100.04%', '100.1%', '120.0%']);
  });
  it('other figures are shortened as before', () => {
    expect(formatTile('99.96', 'DISTANCE')).toBe('100.0 km');
    expect(formatTile('199.96', 'PERCENT')).toBe('200.0%');
  });
});

describe('the base', () => {
  it('parts that differ are never written alike', () => {
    expect(formatBase('119.96', '120.00')).toBe('119.96 of 120');
    expect(formatBase('120.04', '120.00')).toBe('120.04 of 120');
    expect(formatBase('119996.00', '120000.00')).toBe('1,19,996 of 1,20,000');
    expect(formatBase('120.00', '120.00')).toBe('120 of 120');
    expect(formatBase('119.94', '120.00')).toBe('119.9 of 120');
  });
});

describe('the figure with its base', () => {
  const missed = { numerator: '119.96', denominator: '120.00' };
  it('close to the target: both decimals', () => {
    expect(formatValue(kv('99.97', missed))).toBe('99.97%');
    expect(formatValue(kv('100.03', { numerator: '120.04', denominator: '120.00' }))).toBe('100.03%');
  });
  it('a closed week whose percentage was kept as 100.00 although the target was missed', () => {
    const old = kv('100.00', { numerator: '4999999.99', denominator: '5000000.00' });
    expect(formatValue(old)).toBe('99.99%');
    expect(formatFullValue(old)).toBe('99.99%');
  });
  it('a gap that is there is never 0', () => {
    expect(formatValue(kv('0.04', { ...missed, unit: 'COUNT' }))).toBe('0.04');
    expect(formatValue(kv('0.04', { ...missed, unit: 'DISTANCE' }))).toBe('0.04 km');
    expect(formatValue(kv('0.40', { ...missed, unit: 'DURATION' }))).toBe('less than 1 min');
    // lower is better: the actual is over the target
    expect(formatValue(kv('-0.04', { numerator: '120.04', denominator: '120.00', unit: 'COUNT' }))).toBe('-0.04');
  });
  it('reached, and figures without a base, stay as they were', () => {
    expect(formatValue(kv('100.00', { numerator: '120.00', denominator: '120.00' }))).toBe('100.0%');
    expect(formatValue(kv('63.15'))).toBe('63.2%');
    expect(formatValue(kv('0.04', { unit: 'COUNT' }))).toBe('0');
    expect(formatValue(kv(null))).toBe('—');
  });
});

describe('on the screen', () => {
  const head = { subject: { kind: 'ORG' }, period: { from: '2027-01-04', to: '2027-01-05', kind: 'RANGE' as const, running: false, closed: false }, currency: 'INR', generatedAt: '2027-01-11T04:30:00.000Z', asOf: '2027-01-11T04:30:00.000Z', omitted: [] };
  const list: KpiBreakdown = {
    ...head,
    columns: [{ code: 'target_achievement_pct', label: 'Target achievement %', unit: 'PERCENT', direction: 'UP' }],
    rows: [{ key: { kind: 'USER', id: 'u1', code: 'E1', name: 'Asha' }, values: [kv('99.97', { numerator: '119.96', denominator: '120.00' })] }],
    totals: [kv('99.96')],
    pagination: { page: 1, pageSize: 10, total: 1 },
  };
  const LOOKS_REACHED = /100(\.0)?%|120 of 120/;

  it('tile: the value, its base, the figure before and the one after the closure', () => {
    render(<KpiTile value={kv('99.97', { numerator: '119.96', denominator: '120.00', previous: '99.98', changePoints: '-0.01', changedSinceClosure: true, current: '99.99' })} />);
    const tile = screen.getByTestId('kpi-tile-target_achievement_pct');
    expect(tile).toHaveTextContent('119.96 of 120');
    expect(tile).not.toHaveTextContent(LOOKS_REACHED);
  });

  it('ranking and breakdown, also the total', async () => {
    render(<Ranking testId="rank" title="Best" code="target_achievement_pct" length={5} period={{ preset: 'LAST_WEEK' }} fetchBreakdown={async () => list} />);
    expect(await screen.findByTestId('rank-value-0')).toHaveTextContent('99.97%119.96 of 120');
    render(<PeopleBreakdown testId="bd" title="People" codes={['target_achievement_pct']} period={{ preset: 'LAST_WEEK' }} fetchBreakdown={async () => list} />);
    const table = await within(await screen.findByTestId('bd')).findByRole('table');
    expect(table).toHaveTextContent('99.97%');
    expect(table).toHaveTextContent('99.9%');
    expect(table).not.toHaveTextContent(LOOKS_REACHED);
  });

  it('trend: the text beside the chart', async () => {
    const trend: KpiValues = { ...head, items: [kv('99.96', { trend: [{ from: '2027-01-04', to: '2027-01-04', value: '99.96' }, { from: '2027-01-05', to: '2027-01-05', value: '100.00' }] })] };
    render(<VisitTrend testId="tr" title="Targets" codes={['target_achievement_pct']} period={{ from: '2027-01-04', to: '2027-01-05' }} oneDay={false} fetchValues={async () => trend} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Table view' }));
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('99.9%');
    expect(rows[2]).toHaveTextContent('100.0%');
  });
});
