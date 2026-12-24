/**
 * The first weekly plan of a new organization: an empty plan says why the owner's beats filled nothing (impact
 * `beatGaps`) with a link to fix it, and cannot be submitted (server: 409 CONFLICT, reason PLAN_EMPTY).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { t } from '@/i18n';
import { ApiError } from '@/api/errors';
import { platformErrorView } from '@/features/platform/errors';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { api, emptyImpact, emptyPlan, grant, renderScreen, resetApis, stubBrowser } from './screenStates.helpers';
import { planImpactSchema } from './schemas';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

const { default: PlanBuilderPage } = await import('./PlanBuilder');
const show = (base = '/org/beat-plans') => renderScreen(<PlanBuilderPage />, { path: `${base}/:planId`, at: `${base}/plan-1` });
const NO_DAYS = { code: 'NO_DAYS', beatId: 'b1', beatName: 'Beat 1' };

beforeEach(() => {
  stubBrowser();
  resetApis();
  useSession.setState({ userId: 'u-admin' });
  grant('plan.record.view', 'plan.record.edit', 'plan.record.create', 'plan.record.submit');
  api.plansGet.mockResolvedValue({ ...emptyPlan(), editable: true, actions: [{ action: 'submit', to: 'SUBMITTED', labels: { en: 'Submit' }, reasonRequired: false }] });
});
afterEach(() => {
  invalidateStudio();
  useSession.setState({ userId: '' });
});

it('an empty plan names the beat without preferred days and links to it', async () => {
  api.plansImpact.mockResolvedValue({ ...emptyImpact(), beatGaps: [NO_DAYS] });
  show();
  const list = await screen.findByTestId('p8-beat-gaps');
  expect(list).toHaveTextContent(t('p8.gap.NO_DAYS', { name: 'Beat 1' }));
  expect(within(list).getByRole('link')).toHaveAttribute('href', '/org/beats/b1');
});

it('no beat assigned → the beat list; the manager portal has no beat screen, so no link', async () => {
  api.plansImpact.mockResolvedValue({ ...emptyImpact(), beatGaps: [{ code: 'NO_BEATS', beatId: null, beatName: null }] });
  const { unmount } = show();
  expect(within(await screen.findByTestId('p8-beat-gaps')).getByRole('link')).toHaveAttribute('href', '/org/beats');
  unmount();
  show('/mgr/plan-builder');
  expect(within(await screen.findByTestId('p8-beat-gaps')).queryByRole('link')).toBeNull();
});

it('nothing to explain → no callout', async () => {
  show();
  await screen.findByTestId('p8-builder-save');
  expect(screen.queryByTestId('p8-beat-gaps')).toBeNull();
});

it('submit of an empty weekly plan is explained and cannot be confirmed', async () => {
  show();
  fireEvent.click(await screen.findByTestId('p8-builder-submit'));
  expect(await screen.findByTestId('p8-submit-empty')).toHaveTextContent(t('err.CONFLICT.PLAN_EMPTY'));
  await screen.findByTestId('p8-impact');
  // the dialog's button explains instead of sending (ReasonDialog)
  fireEvent.click(screen.getByTestId('reason-confirm'));
  expect(await screen.findByTestId('dialog-missing')).toBeInTheDocument();
  expect(screen.queryByTestId('action-error')).toBeNull();
});

it('the server refusal has its own words; an older server without beatGaps still parses', () => {
  const e = new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'PLAN_EMPTY' } });
  expect(platformErrorView(e).message).toBe(t('err.CONFLICT.PLAN_EMPTY'));
  const { beatGaps: _omit, ...old } = emptyImpact();
  expect(planImpactSchema.parse(old).beatGaps).toEqual([]);
});

it('more reasons than sent → the rest as a number; a beat the reader may not see → no name, no link', async () => {
  api.plansImpact.mockResolvedValue({ ...emptyImpact(), beatGaps: [NO_DAYS], beatGapsTotal: 23 });
  const { unmount } = show();
  expect(await screen.findByTestId('p8-beat-gaps-more')).toHaveTextContent(t('p8.gap.more', { n: 22 }));
  unmount();
  api.plansImpact.mockResolvedValue({ ...emptyImpact(), beatGaps: [{ code: 'NO_DAYS', beatId: null, beatName: null }], beatGapsTotal: 1 });
  show();
  const list = await screen.findByTestId('p8-beat-gaps');
  expect(list).toHaveTextContent(t('p8.gap.NO_DAYS.unnamed'));
  expect(within(list).queryByRole('link')).toBeNull();
  expect(screen.queryByTestId('p8-beat-gaps-more')).toBeNull();
});
