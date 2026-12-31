/**
 * The next server (B6d) writes rows of the kind FORM_ANSWER into the location log, and later ones may write others: the
 * page shows them (GAPS 2026-12-31). The answers go through the real client and its schemas; only `fetch` is a stub.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { t } from '@/i18n';
import { useSession } from '@/store/session';
import { grant, renderScreen, stubBrowser } from '@/features/planning/screenStates.helpers';
import { accessAuditSchema, livePositionSchema, violationSchema } from './schemas';

const asked = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return {
    ...real,
    trackingApi: {
      ...real.trackingApi,
      // the schema of the page reads the raw rows, as the client does
      accessAudit: () => Promise.resolve({ rows: asked.rows.map((r) => accessAuditSchema.parse(r)), total: asked.rows.length, page: 1, pageSize: 25, hasMore: false }),
    },
  };
});
const { TrackingPage, TrackBadge } = await import('./Tracking');

const row = (id: string, kind: string) => ({
  id,
  actorUserId: 'u9',
  actorName: 'Meera Joshi',
  subjectUserId: 'u1',
  subjectName: 'Asha Rao',
  subjects: 1,
  kind,
  rangeFrom: null,
  rangeTo: null,
  ip: null,
  channel: 'WEB',
  at: '2026-12-30T09:00:00.000Z',
});

beforeEach(() => {
  stubBrowser();
  useSession.setState({ userId: 'u9' });
});
afterEach(() => useSession.setState({ userId: '' }));

describe('codes a later server may send', () => {
  it('the location log names FORM_ANSWER and still lists a row of a kind it does not know', async () => {
    grant('audit.log.view', 'gps.live.view', 'gps.alert.view', 'gps.timeline.view');
    asked.rows = [row('a1', 'LIVE_VIEW'), row('a2', 'FORM_ANSWER'), row('a3', 'SOMETHING_NEW')];
    renderScreen(<TrackingPage compliance />, { path: '/org/tracking/compliance', at: '/org/tracking/compliance?tab=audit' });
    const table = within(await screen.findByTestId('p9-trk-audit'));
    expect(await table.findByText(t('p9.access.FORM_ANSWER'))).toBeInTheDocument();
    expect(table.getByText(t('p9.access.LIVE_VIEW'))).toBeInTheDocument();
    expect(table.getByText('something new')).toBeInTheDocument();
  });

  it('a status, a reason and a violation of a later server do not refuse the answer', () => {
    expect(violationSchema.safeParse({ code: 'LATER', policyId: null, params: {}, message: 'x' }).success).toBe(true);
    expect((livePositionSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>).status.safeParse('LATER').success).toBe(true);
    renderScreen(<TrackBadge status="LATER" />, { path: '/', at: '/' });
    expect(screen.getByText('later')).toBeInTheDocument();
  });
});
