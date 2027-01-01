/** Phase 11 §3.3 (P11-B217): the cards `target_achievement` and `target_trend` in every state the server can send. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import { insightsApi } from '../api';
import { invalidateStudio } from '@/features/studio/hooks';
import { widgetDataSchema } from './api';
import { DashboardCard } from './cards';
import { drawnPct } from './targetCards';
import type { DashboardWidget, WidgetTargetAchievement, WidgetTargetTrend } from './types';

vi.mock('@/lib/time', async (orig) => ({ ...(await orig<typeof import('@/lib/time')>()), orgDayOf: () => '2027-01-10' }));

const ID = '11111111-1111-4111-8111-111111111111';
const type = (code: string, unit = 'COUNT', x: object = {}) => ({ code, labels: { en: `${code} name` }, unit, aggregation: 'SUM', kpiKey: null, ...x });
type Item = WidgetTargetAchievement['items'][number];
const item = (code: string, x: Partial<Item> = {}, about: object = {}): Item =>
  ({ typeCode: code, type: type(code, 'COUNT', about), target: 120, planned: 110, actual: 60, gap: 60, achievementPct: 50, ...x }) as Item;
const achievement = (items: Item[], x: Partial<WidgetTargetAchievement> = {}): WidgetTargetAchievement => ({ of: { kind: 'NODE', id: ID, name: 'North' }, periodKind: 'MONTH', from: '2027-01-01', to: '2027-01-31', closed: false, items, ...x });
type Point = WidgetTargetTrend['points'][number];
const NONE: Partial<Point> = { target: null, actual: null, gap: null, achievementPct: null, reason: 'NO_BASE' };
const point = (from: string, to: string, x: Partial<Point> = {}): Point => ({ from, to, target: 100, actual: 80, gap: 20, achievementPct: 80, ...x });
const trend = (points: Point[], x: Partial<WidgetTargetTrend> = {}): WidgetTargetTrend => ({ of: { kind: 'NODE', id: ID, name: 'North' }, type: type('VISIT') as never, points, ...x });

const widget = (w: string, x: object = {}): DashboardWidget => ({ id: ID, widget: w, title: `Title ${w}`, size: 'L', config: {}, usesPeriod: w === 'target_achievement', usesFilters: ['nodeId', 'userId'], ...x }) as DashboardWidget;
function show(w: string, data: unknown, over: { filters?: object; portal?: 'org' | 'mgr' | 'me'; widget?: object; answer?: () => Promise<unknown> } = {}) {
  // through the check of arriving answers, as in the app
  const answer = vi.fn(over.answer ?? (async () => widgetDataSchema.parse({ id: ID, widget: w, generatedAt: '2027-01-10T06:00:00.000Z', filterIgnored: [], data })));
  render(
    <MemoryRouter>
      <DashboardCard w={widget(w, over.widget)} period={{ preset: 'THIS_MONTH' }} oneDay={false} filters={over.filters ?? {}} portal={over.portal ?? 'org'} api={{ data: answer } as never} />
    </MemoryRouter>,
  );
  return answer;
}
const LIMITS = { good: 90, warn: 60 };
beforeEach(() => {
  invalidateStudio();
  vi.spyOn(insightsApi, 'kpis').mockResolvedValue([
    { code: 'target_achievement_pct', direction: 'UP', thresholds: LIMITS },
    { code: 'expense', direction: 'DOWN', thresholds: null },
  ] as never);
});
afterEach(cleanup);

describe('target_achievement', () => {
  it('one line for each type with period, whose, target, actual, gap, planned and achievement', async () => {
    const ask = show('target_achievement', achievement([item('VISIT'), item('SALES', { actual: 120, gap: 0, achievementPct: 100 })]));
    const row = await screen.findByTestId('target-VISIT');
    expect(screen.getByTestId('target-card-head')).toHaveTextContent('January 2027 · North');
    expect(within(row).getByRole('heading')).toHaveTextContent('VISIT name');
    expect([...row.querySelectorAll('dt')].map((x) => `${x.textContent} ${x.nextElementSibling!.textContent}`)).toEqual(['Target 120', 'Actual 60', 'Gap 60', 'Planned 110']);
    expect(row).toHaveTextContent('Achievement: 50%');
    expect(screen.getByRole('link', { name: 'Open: Title target_achievement' })).toHaveAttribute('href', '/org/targets');
    expect(ask).toHaveBeenCalledWith(ID, { period: { preset: 'THIS_MONTH' } });
  });

  it('a missed target never reads as reached, and its bar is never full', async () => {
    show('target_achievement', achievement([item('VISIT', { target: 120, actual: 119.996, gap: 0.01, achievementPct: 99.99 })]));
    const row = await screen.findByTestId('target-VISIT');
    expect(row).toHaveTextContent('Actual119.99');
    expect(row).toHaveTextContent('99.99%');
    expect(row).not.toHaveTextContent('100%');
    expect(screen.getByTestId('target-bar').firstElementChild).toHaveStyle({ width: '98%' });
  });

  it('colours follow the limits of the KPI settings; lower is better counts from the other side', async () => {
    show('target_achievement', achievement([item('VISIT', { achievementPct: 90 }), item('COST', { actual: 150, gap: -30, achievementPct: 125 }, { kpiKey: 'expense' })]));
    await waitFor(() => expect(within(screen.getByTestId('target-VISIT')).getByText('90%').closest('[data-tone]')).toHaveAttribute('data-tone', 'green'));
    // 125 of 100 allowed: not green although the limit is 110, within amber (140), once the limits of the organization are there
    await waitFor(() => expect(within(screen.getByTestId('target-COST')).getByText('125%').closest('[data-tone]')).toHaveAttribute('data-tone', 'amber'));
  });

  it('the judgement of the server counts where it sends one: a maximum that is exceeded is never green, without limits no colour', async () => {
    const judged = (code: string, pct: number, x: object) => item(code, { achievementPct: pct, ...x } as Partial<Item>);
    show('target_achievement', achievement([judged('A', 95, { direction: 'DOWN', level: 'GOOD' }), judged('B', 105, { direction: 'DOWN', level: 'WARN' }), judged('C', 150, { direction: 'DOWN', level: 'LOW' }), judged('D', 50, { direction: 'UP' })]));
    await screen.findByTestId('target-A');
    const tone = (code: string) => screen.getByTestId(`target-${code}`).querySelector('[data-tone]')!.getAttribute('data-tone');
    expect(['A', 'B', 'C', 'D'].map(tone)).toEqual(['green', 'amber', 'red', 'neutral']);
    expect(screen.getByTestId('target-B')).toHaveTextContent('less is better');
    expect(screen.getByTestId('target-D')).not.toHaveTextContent('less is better');
  });

  it.each([
    ['NO_BASE', 'Nothing to count yet'],
    ['BUILDING', 'This figure is still being prepared'],
    ['RETENTION', 'Location figures this old are no longer kept'],
    ['PARTIAL', 'some people in this target can’t be seen by you'],
    ['NOT_OPEN', 'You can’t see the figures of this target'],
    ['SCOPE', 'Only people you can’t see here had a value'],
    ['LATER', 'not available here'],
  ])('a missing value says why: %s', async (reason, text) => {
    show('target_achievement', achievement([item('VISIT', { actual: null, gap: null, achievementPct: null, reason: reason as never })]));
    const row = await screen.findByTestId('target-VISIT');
    expect(row).toHaveTextContent(text);
    expect(row).not.toHaveTextContent('0%');
    expect(within(row).queryByTestId('target-bar')).toBeNull();
  });

  it('hidden people, a closed week, a week without a kept figure, and planned that is not known are said', async () => {
    show('target_achievement', achievement([item('VISIT', { hiddenPeople: true, closedValueAvailable: false, planned: null, plannedReason: 'NO_BASE' })], { periodKind: 'WEEK', from: '2027-01-04', to: '2027-01-10', closed: true }));
    const row = await screen.findByTestId('target-VISIT');
    expect(screen.getByTestId('target-card-head')).toHaveTextContent('Closed: targets and results are kept');
    expect(row).toHaveTextContent('Without people you can’t see here');
    expect(row).toHaveTextContent('no closed figure was kept');
    expect(row).toHaveTextContent('Planned is set for whole months');
  });

  it('a sum says how many people are in it; percentages are not added up, with the right reason', async () => {
    const none = { target: null, planned: null, actual: null, gap: null, achievementPct: null, reason: 'NO_BASE' as const };
    show('target_achievement', achievement([item('SALES'), item('COVERAGE', none, { aggregation: 'AVG', unit: 'PERCENT' })], { of: { kind: 'PEOPLE' }, count: 7 }), { filters: { nodeId: 'n' } });
    expect(await screen.findByTestId('target-card-head')).toHaveTextContent('Sum of 7 people with a target');
    expect(screen.getByTestId('target-COVERAGE')).toHaveTextContent('can’t be added up');
    expect(screen.getByTestId('target-COVERAGE')).not.toHaveTextContent('Nothing to count');
  });

  it('no target: says so for the period; the whole organization also hears where lower targets are', async () => {
    show('target_achievement', achievement([]));
    expect(await screen.findByTestId('target-card-empty')).toHaveTextContent(/No target for this period.*choose one in the filters/);
    cleanup();
    show('target_achievement', achievement([], { of: { kind: 'USER', id: ID, name: 'Asha' } }), { filters: { userId: ID } });
    expect(await screen.findByTestId('target-card-empty')).not.toHaveTextContent('filters');
  });

  it('own targets are called that and lead to my targets in the employee portal', async () => {
    show('target_achievement', achievement([item('VISIT')], { of: { kind: 'ME', id: ID, name: 'Asha' } }), { portal: 'me' });
    expect(await screen.findByTestId('target-card-head')).toHaveTextContent('Your own targets');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/me/targets');
  });
});

describe('target_trend', () => {
  const months = [point('2026-10-01', '2026-10-31', NONE), point('2026-11-01', '2026-11-30', { reason: 'PARTIAL', gap: null, achievementPct: null }), point('2026-12-01', '2026-12-31', { target: 120, actual: 119.996, gap: 0.01, achievementPct: 99.99 }), point('2027-01-01', '2027-01-31')];
  it('bars with a table for the screen reader; the running month is “so far”; months without a value say why', async () => {
    show('target_trend', trend(months));
    const table = await screen.findByTestId('target-trend-table');
    expect(within(table).getByText('VISIT name by month')).toBeTruthy();
    expect(within(table).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['October 2026', '—', '—', '—', '— No target in this month'],
      ['November 2026', '100', '80', '—', '— No achievement here, because some people in this target can’t be seen by you'],
      ['December 2026', '120', '119.99', '0.01', '99.99%'],
      ['January 2027 so far', '100', '80', '20', '80%'],
    ]);
    // the chart answers to the arrow keys, so it has a name and is not hidden
    expect(screen.getByRole('group', { name: 'VISIT name by month' })).toBe(screen.getByTestId('target-trend-chart'));
    expect(screen.getByTestId('target-trend-latest')).toHaveTextContent('January 2027 so far: 80 of 100');
    expect(screen.getByTestId('target-trend-missing')).toHaveTextContent('October 2026: No target in this month');
  });
  it('the table view shows the same to everybody', async () => {
    show('target_trend', trend(months));
    fireEvent.click(await screen.findByRole('button', { name: /table/i }));
    expect(screen.queryByTestId('target-trend-table')).toBeNull();
    expect(screen.getByRole('table')).toHaveTextContent('99.99%');
    expect(screen.getByTestId('target-card-head')).toHaveTextContent('VISIT name · North');
    expect(screen.getByRole('link', { name: 'Open: Title target_trend' })).toHaveAttribute('href', '/org/targets');
  });
  it('the bar of a month just missed stays clearly below the line, just over an allowed maximum clearly above it; 0 % has a mark', () => {
    const at = (achievementPct: number | null, direction: 'UP' | 'DOWN' = 'UP') => drawnPct({ ...point('2027-01-01', '2027-01-31'), achievementPct, direction }, false);
    expect([at(99.99), at(100), at(100.01), at(50), at(0), at(null)]).toEqual([98, 100, 100.01, 50, 0, null]);
    expect([at(99.99, 'DOWN'), at(100, 'DOWN'), at(100.01, 'DOWN'), at(140, 'DOWN')]).toEqual([98, 100, 102, 140]);
    // an answer without a judgement: the KPI settings say which way is better
    expect(drawnPct({ ...point('2027-01-01', '2027-01-31'), achievementPct: 100.01 }, true)).toBe(102);
  });
  it('hidden people are said once, and at the month', async () => {
    show('target_trend', trend([point('2026-12-01', '2026-12-31', { hiddenPeople: true }), point('2027-01-01', '2027-01-31')]));
    expect(await screen.findByTestId('target-trend-table')).toHaveTextContent('80 · Without people you can’t see here');
  });
  it('no type of target, no target in any month, and a mean of several people: words, no empty chart', async () => {
    show('target_trend', trend([], { type: null }));
    expect(await screen.findByText(/no type of target in use yet/)).toBeTruthy();
    cleanup();
    show('target_trend', trend([point('2026-12-01', '2026-12-31', NONE), point('2027-01-01', '2027-01-31', NONE)]));
    expect(await screen.findByTestId('target-card-empty')).toHaveTextContent('No target in the last 2 months');
    expect(screen.queryByTestId('target-trend-chart')).toBeNull();
    cleanup();
    show('target_trend', trend([point('2027-01-01', '2027-01-31', NONE)], { of: { kind: 'PEOPLE' }, type: type('COVERAGE', 'PERCENT', { aggregation: 'AVG' }) as never }));
    expect(await screen.findByText(/can’t be added up/)).toBeTruthy();
  });
});

describe.each(['target_achievement', 'target_trend'])('%s: states of the answer', (w) => {
  const fail = (code: string, status: number, details?: unknown) => ({ answer: () => Promise.reject(new ApiError({ code, status, message: 'x', details })) });
  it('loading keeps the title', () => {
    show(w, null, { answer: () => new Promise(() => undefined) });
    expect(screen.getByText(`Title ${w}`)).toBeTruthy();
    expect(screen.getByTestId('insight-loading')).toHaveAttribute('aria-busy', 'true');
  });
  it.each([
    ['no permission', 'FORBIDDEN', 403, undefined, 'insight-denied', /do not have access/],
    ['module off', 'MODULE_NOT_ENABLED', 403, undefined, 'insight-module-off', /./],
    ['nothing for this choice', 'NOT_FOUND', 404, undefined, 'insight-not-for-choice', /./],
    ['too many of mine at once (429)', 'RATE_LIMITED', 429, { reason: 'TOO_MANY_RUNNING' }, 'insight-error', /Try again in a moment/],
    ['the server is busy (503)', 'INTERNAL_ERROR', 503, { reason: 'SERVER_BUSY' }, 'insight-error', /busy/i],
    ['a fault (500)', 'INTERNAL_ERROR', 500, undefined, 'insight-error', /./],
  ])('%s', async (_n, code, status, details, testId, text) => {
    show(w, null, fail(code, status, details));
    expect(await screen.findByTestId(testId)).toHaveTextContent(text);
    expect(screen.getByText(`Title ${w}`)).toBeTruthy();
  });
  it('Retry asks again', async () => {
    const data = w === 'target_trend' ? trend([point('2027-01-01', '2027-01-31')]) : achievement([item('VISIT')]);
    let n = 0;
    const ask = show(w, null, { answer: () => (n++ ? Promise.resolve({ id: ID, widget: w, generatedAt: '', filterIgnored: [], data }) : Promise.reject(new ApiError({ code: 'INTERNAL_ERROR', status: 503, message: 'x', details: { reason: 'SERVER_BUSY' } }))) });
    fireEvent.click(within(await screen.findByTestId('insight-error')).getByRole('button'));
    expect(await screen.findByTestId('target-card-head')).toBeTruthy();
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
