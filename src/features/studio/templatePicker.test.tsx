/** P9-S3: the notify side effect picks from the organization's templates (GET /admin/notifications/templates). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { t } from '@/i18n';
import { grant, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';

const templates = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  return { ...real, notifyAdminApi: { ...real.notifyAdminApi, templates: () => templates() } };
});

const { SideEffectEditor } = await import('./sideEffects');
const tpl = (templateKey: string, channel: string) => ({
  templateKey,
  eventCode: templateKey,
  channel,
  locale: 'en',
  subject: '',
  body: 'x',
  source: 'PLATFORM',
  variables: [],
  pushVariables: [],
  version: null,
});

beforeEach(() => {
  stubBrowser();
  resetApis();
  templates.mockReset();
});

describe('notify template picker', () => {
  it('lists each template key of the organization once, plus the saved one', async () => {
    grant('notify.template.manage');
    templates.mockResolvedValue([tpl('visit.missed', 'EMAIL'), tpl('visit.missed', 'PUSH'), tpl('leave.decided', 'IN_APP')]);
    renderScreen(<SideEffectEditor index={0} type="notify" config={{ to: 'OWNER', template: 'custom.saved' }} onChange={() => undefined} onRemove={() => undefined} />);
    await waitFor(() => expect(screen.getByTestId('wb-effect-0-template').querySelectorAll('option[value="visit.missed"]')).toHaveLength(1));
    const values = [...screen.getByTestId('wb-effect-0-template').querySelectorAll('option')].map((o) => o.getAttribute('value')).filter(Boolean);
    expect(values).toEqual(['leave.decided', 'visit.missed', 'custom.saved']);
  });
  it('without template access the saved key stays and a hint says why', async () => {
    grant('studio.workflow.manage');
    renderScreen(<SideEffectEditor index={0} type="notify" config={{ to: 'OWNER', template: 'custom.saved' }} onChange={() => undefined} onRemove={() => undefined} />);
    expect(await screen.findByText(t('se.templateNoAccess'))).toBeInTheDocument();
    expect(templates).not.toHaveBeenCalled();
    const values = [...screen.getByTestId('wb-effect-0-template').querySelectorAll('option')].map((o) => o.getAttribute('value')).filter(Boolean);
    expect(values).toEqual(['custom.saved']);
  });
});
