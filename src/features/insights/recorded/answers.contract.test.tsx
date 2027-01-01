/**
 * What the real server answered (`answers.json`, recorded from beatplan_back c884a66) against this web: every report,
 * run and card is read by the schemas and drawn; every card type the server has is among them or named below. How it was
 * recorded: a copy of the server wrote each answer of its own integration tests (phase11-reports*, phase11-dashboards)
 * to a file, and one run per kind of question was taken from it, whole, with at most eight rows.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as hooks from '@/hooks';
import { formatList, t, type MessageKey } from '@/i18n';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { widgetDataSchema } from '../dashboards/api';
import { DashboardView } from '../dashboards/DashboardView';
import { WIDGETS } from '../dashboards/types';
import { ReportPage } from '../reports/ReportPage';
import { cellText } from '../reports/cells';
import { columnKind, reportDefinitionSchema, reportResultSchema } from '../reports/schemas';
import recorded from './answers.json';
import type { RecordedAnswers } from '.';

const R = recorded as unknown as RecordedAnswers;
/** Card types no test of the server asks for yet. */
const NOT_RECORDED = ['replanning_actions', 'target_achievement', 'target_trend'];
const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../../beatplan_back/docs/openapi.json'));
requireSpecInCi(existsSync(OPENAPI), OPENAPI, 'Recorded answers');

beforeEach(() => void vi.spyOn(hooks, 'usePerms').mockImplementation(() => ({ has: () => true, any: () => true, all: () => true, scope: () => 'ORG', scopeOf: () => 'ORG' }) as never));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const runs = R.reports.flatMap((r) => r.runs.map((x) => ({ name: `${r.definition.code}: ${x.from} ${JSON.stringify(x.ask?.filters ?? {}).slice(0, 60)}${x.ask?.groupKey ? ' rows behind a row' : ''}`, r, x })));
describe('reports', () => {
  it('RPT-08 to RPT-18 and RPT-21 to RPT-24, with rows behind a row, charts, places and people with a target', () => {
    expect(R.reports.map((r) => r.definition.code)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24].map((n) => `RPT-${String(n).padStart(2, '0')}`));
    expect(runs.some((x) => x.x.ask?.groupKey)).toBe(true);
    expect(new Set(runs.map((x) => (x.x.answer.chart as { kind: string } | null)?.kind))).toEqual(new Set(['BAR', 'LINE', 'SHARE', undefined]));
    const types = new Set(R.reports.flatMap((r) => (r.definition.columns as { type: string }[]).map((c) => c.type)));
    expect([...types]).toEqual(expect.arrayContaining(['NODE', 'SUBJECT']));
  });

  const reasons = R.reasons.map((x) => ({ name: `${x.what}: ${x.code}, ${x.from}`, r: R.reports.find((r) => r.definition.code === x.code)!, x, what: x.what }));
  it('one answer for each reason of an empty value that these reports give, and one with columns left out', () => {
    expect(reasons.map((x) => x.what)).toEqual(['hiddenFields', 'SCOPE', 'PARTIAL', 'NOT_OPEN', 'BUILDING']);
  });

  it.each([...runs.map((x) => ({ ...x, what: '' })), ...reasons])('$name', async ({ r, x, what }) => {
    const def = reportDefinitionSchema.parse(r.definition);
    const answer = reportResultSchema.parse(x.answer);
    const f = { date: (v: string) => v, dateTime: (v: string) => v, currency: 'INR' };
    for (const row of [...answer.rows, answer.totals])
      for (const c of answer.columns) {
        expect(columnKind(c.type), `type of ${c.key}`).toBe(c.type);
        const v = row.cells[c.key];
        if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
        const text = cellText(v, c, f);
        expect(text, `${c.key} ${JSON.stringify(v)}`).toBeTruthy();
        if (c.type === 'COUNT') expect(text, c.key).not.toMatch(/\.00$/);
      }
    const group = x.ask?.groupKey ? `?group=${encodeURIComponent(x.ask.groupKey)}` : '';
    render(
      <MemoryRouter initialEntries={[`/org/reports/view/${def.code}${group}`]}>
        <ReportPage code={def.code} backTo="/org/reports" backLabel="R" api={{ definition: async () => def, run: async () => answer } as never} viewsApi={{} as never} fetchOptions={(async () => ({ available: true, items: [], page: 1, hasMore: false })) as never} />
      </MemoryRouter>,
    );
    const table = await screen.findByTestId('report-table');
    expect(table.querySelectorAll('tbody tr').length).toBeGreaterThanOrEqual(answer.rows.length);
    if (what === 'hiddenFields') {
      expect(answer.hiddenFields!.length).toBeGreaterThan(0);
      expect(document.body).toHaveTextContent(t('insights.reports.hiddenFields', { list: formatList(answer.hiddenFields!) }));
    } else if (what) {
      const cells = table.querySelectorAll(`[data-reason=${what}]`);
      expect(cells.length).toBeGreaterThan(0);
      for (const c of cells) expect(c).toHaveTextContent(t(`insights.reports.reason.${what}` as MessageKey));
    }
  });
});

describe('dashboard cards', () => {
  it.skipIf(!existsSync(OPENAPI))('every card type of the server is recorded or named here, and known to this web', () => {
    const doc = JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: { DashboardWidget: { properties: { widget: { enum: string[] } } } } } };
    const server = doc.components.schemas.DashboardWidget.properties.widget.enum;
    const have = R.cards.map((c) => c.answer.widget);
    expect(server.filter((w) => !have.includes(w)).sort()).toEqual(NOT_RECORDED.filter((w) => server.includes(w)));
    expect(server.filter((w) => !(WIDGETS as readonly string[]).includes(w))).toEqual([]);
  });

  it.each(R.cards.map((c) => ({ widget: c.answer.widget, c })))('$widget: read and drawn', async ({ widget, c }) => {
    const answer = widgetDataSchema.parse(c.answer);
    const data = answer.data as { items?: { code: string }[]; columns?: { code: string }[] };
    const codes = (data.items ?? data.columns ?? []).map((x) => x.code).filter(Boolean);
    const w = { id: answer.id, widget, title: `Card ${widget}`, size: 'L', config: { codes, code: codes[0], length: 5 }, usesPeriod: true, usesFilters: [] };
    const asked = vi.fn(async () => answer);
    const api = { list: async () => [{ key: 'B', title: 'B', surface: 'WEB' }], layout: async () => ({ key: 'B', title: 'B', version: 1, period: { preset: 'THIS_MONTH' }, filters: [], widgets: [w] }), choose: vi.fn(), data: asked };
    render(
      <MemoryRouter>
        <DashboardView portal="org" api={api as never} fetchOptions={(async () => ({ available: true, items: [], page: 1, hasMore: false })) as never} />
      </MemoryRouter>,
    );
    const el = await screen.findByTestId(`card-${answer.id}`);
    if (widget === 'live_map') return; // opens on a click only
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await vi.waitFor(() => expect(el.querySelector('[aria-busy=true], .animate-pulse')).toBeNull());
    expect(el).not.toHaveTextContent(t('insights.dash.unknownCard'));
    expect(el).not.toHaveTextContent(/undefined|NaN|\[object/);
    expect(el.textContent!.replace(`Card ${widget}`, '').length).toBeGreaterThan(3);
  });
});
