/**
 * Phase 6 client code review (docs/generated/PHASE6_CODE_REVIEW_CLIENTS.md):
 *  H1 — `today` is the organization's calendar day (fake clock at 23:00 UTC for an Asia/Kolkata organization);
 *  H2 — the read-only review mode of the approval drawer (role-bound field, master dropdown, stored calculated value);
 *  L9 — the renderer builds `$ctx` / `today` exactly like the server (`exprContext` → buildContextData, `todayIn`).
 */
import { backendSrcPath, requireBackendFile } from '@/test/contractSpec';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { useServerAuthz } from '@/store/serverMe';
import { orgDayOf, setOrgTimeZone, setServerTimeZone } from '@/lib/time';
import { FormRenderer, engineContextOf, errorText, type Values } from './FormRenderer';
import { buildContextData, evaluate, type FormSchema } from './engine';
import fixture06 from '@/generated/form-engine/fixtures/06-calculated.json';

const L = (en: string) => ({ en });
const LATE_UTC = new Date('2026-12-16T23:00:00.000Z'); // 04:30 on 17 Dec in India

/** The server's `todayIn` (beatplan_back src/common/dates.ts), verbatim. */
function serverTodayIn(timeZone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

beforeEach(() => {
  useServerAuthz.setState({ authz: { userId: 'u-approver', permissions: [], channels: ['WEB'], roleKeys: ['MANAGER'] } });
});
afterEach(() => {
  vi.useRealTimers();
  setServerTimeZone(null);
  setOrgTimeZone(null);
  useServerAuthz.setState({ authz: null });
});

describe('H1: today is the organization day, not the device / UTC day', () => {
  const calc = (fixture06 as { schema: FormSchema }[])[0].schema;
  const schema: FormSchema = { ...calc, fields: [...calc.fields, { key: 'lateNote', type: 'text', labels: L('Late note'), visibleIf: { '==': [{ today: [] }, '2026-12-17'] } }] };

  it('orgDayOf uses the server time zone over the workspace one', () => {
    setOrgTimeZone('America/New_York');
    expect(orgDayOf(LATE_UTC)).toBe('2026-12-16');
    setServerTimeZone('Asia/Kolkata');
    expect(orgDayOf(LATE_UTC)).toBe('2026-12-17');
    setServerTimeZone('Not/AZone');
    expect(orgDayOf(LATE_UTC)).toBe('2026-12-16');
  });

  it('a today-bound fixture evaluates on 17 Dec at 23:00 UTC for an Asia/Kolkata organization', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(LATE_UTC);
    setServerTimeZone('Asia/Kolkata');
    render(<FormRenderer schema={schema} values={{ qty: 1, rate: 10, due: '2026-12-16' }} onChange={() => undefined} />);
    // UTC would say 16 Dec: ageDays 0 and the late note hidden
    expect(screen.getByTestId('field-ageDays').textContent).toBe('1');
    expect(screen.getByTestId('field-lateNote')).toBeTruthy();
  });

  it('a caller-provided today still wins', () => {
    render(<FormRenderer schema={schema} values={{ due: '2026-12-01' }} onChange={() => undefined} context={{ today: '2026-12-15' }} />);
    expect(screen.getByTestId('field-ageDays').textContent).toBe('14');
    expect(screen.queryByTestId('field-lateNote')).toBeNull();
  });
});

describe('H2: review mode shows what the requester submitted', () => {
  const schema: FormSchema = {
    schemaVersion: 1,
    fields: [
      { key: 'category', type: 'dropdown', labels: L('Category'), options: 'master:asset_cat' },
      { key: 'salesNote', type: 'text', labels: L('Sales note'), visibleIf: { in: ['SALES', { var: '$ctx.roles' }] } },
      { key: 'emptyForMe', type: 'text', labels: L('Empty hidden'), visibleIf: { in: ['SALES', { var: '$ctx.roles' }] } },
      { key: 'qty', type: 'number', labels: L('Qty') },
      { key: 'total', type: 'calculated', labels: L('Total'), expression: { '*': [{ var: 'qty' }, 100] } },
      { key: 'atState', type: 'text', labels: L('State bound'), visibleIf: { '==': [{ var: '$ctx.state' }, 'SUBMITTED'] } },
    ],
  };
  const stored: Values = { category: 'VEHICLE', salesNote: 'Discount agreed', qty: 2, total: 150, atState: 'x' };
  const loadOptions = vi.fn(async (src: string) => (src === 'master:asset_cat' ? [{ value: 'IT', label: 'IT' }, { value: 'VEHICLE', label: 'Vehicle' }] : []));

  it('the approver (MANAGER) sees the SALES-only value, the master label, the stored total and the state-bound field', async () => {
    render(<FormRenderer schema={schema} values={stored} onChange={() => undefined} reviewMode loadOptions={loadOptions} context={{ data: { entityKey: 'asset', recordId: 'r1', state: 'SUBMITTED' } }} />);
    // role-bound: hidden for a MANAGER when filling, but the stored value is shown with the hint
    expect(screen.getByTestId('field-salesNote')).toBeTruthy();
    expect(screen.getByText(/Hidden for you when filling/)).toBeTruthy();
    // a hidden field without a value stays hidden
    expect(screen.queryByTestId('field-emptyForMe')).toBeNull();
    // master dropdown: the label once the options load — never "Loading…"
    expect(screen.queryByText('Loading…')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('field-category').textContent).toBe('Vehicle'));
    expect(loadOptions).toHaveBeenCalledWith('master:asset_cat');
    // stored calculated value, not recomputed (2 × 100 = 200)
    expect(screen.getByTestId('field-total').textContent).toBe('150');
    // $ctx.state comes from the record
    expect(screen.getByTestId('field-atState')).toBeTruthy();
    // read-only, no errors
    expect((screen.getByTestId('field-qty') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('outside review mode the same values follow the filler’s own $ctx', () => {
    render(<FormRenderer schema={schema} values={stored} onChange={() => undefined} disabled />);
    expect(screen.queryByTestId('field-salesNote')).toBeNull();
    expect(screen.queryByTestId('field-atState')).toBeNull();
    expect(screen.getByTestId('field-total').textContent).toBe('200');
  });
});

describe('L9: the web context equals the server context', () => {
  const authz = { userId: 'u-1', roleKeys: ['MANAGER', 'FIELD_EMPLOYEE', 'MANAGER'] };

  it('$ctx = buildContextData(caller roles, WEB, record parts) and today = todayIn(org time zone)', () => {
    setServerTimeZone('Asia/Kolkata');
    const ctx = engineContextOf(authz, { data: { entityKey: 'asset', recordId: 'r1', state: 'SUBMITTED' } }, LATE_UTC);
    const server = buildContextData({ userId: 'u-1', roles: ['MANAGER', 'FIELD_EMPLOYEE', 'MANAGER'], channel: 'WEB', state: 'SUBMITTED', entityKey: 'asset', recordId: 'r1' });
    expect(ctx.data).toEqual(server);
    expect(ctx.today).toBe(serverTodayIn('Asia/Kolkata', LATE_UTC));
    expect(ctx.today).toBe('2026-12-17');
    // same evaluation as the server would make with its context
    const s: FormSchema = { schemaVersion: 1, fields: [{ key: 'a', type: 'text', visibleIf: { and: [{ in: ['MANAGER', { var: '$ctx.roles' }] }, { '==': [{ today: [] }, '2026-12-17'] }] } }] };
    expect(evaluate(s, {}, ctx).visible.a).toBe(evaluate(s, {}, { today: serverTodayIn('Asia/Kolkata', LATE_UTC), data: server as unknown as Record<string, unknown> }).visible.a);
  });

  it('no signed-in person → the documented empty shape', () => {
    expect(engineContextOf(null, undefined, LATE_UTC).data).toEqual(buildContextData({ channel: 'WEB' }));
  });

  const DATES = resolve(backendSrcPath(resolve(__dirname, '../../../../beatplan_back/src')), 'common/dates.ts');
  requireBackendFile(existsSync(DATES), DATES, 'server date context');
  it.skipIf(!existsSync(DATES))('the server still computes today with Intl en-CA in the tenant time zone', () => {
    expect(readFileSync(DATES, 'utf8')).toContain("new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)");
  });
});

describe('L6: unknown error codes read as text', () => {
  it('falls back to a generic message instead of the raw code', () => {
    expect(errorText({ path: 'a', code: 'NOT_ELIGIBLE' as never })).toBe('This value is not valid');
  });
});
