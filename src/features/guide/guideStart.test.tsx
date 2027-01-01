/**
 * Design review at the end of Phase 11, M2: a guide begins on its own first page, wherever the person is when they start
 * it — also on a page that belongs to a later step ("Read a report" started while a report is open).
 */
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { GUIDES, type GuidePortal } from './guides';
import { GuideRunner } from './GuideRunner';
import { GUIDE_ROUTES, isAt } from './logic';
import { useGuide } from './store';

const here: { at: { pathname: string; search: string }; navigate: NavigateFunction | null } = { at: { pathname: '', search: '' }, navigate: null };
function Here() {
  const at = useLocation();
  const navigate = useNavigate();
  useLayoutEffect(() => {
    Object.assign(here, { at, navigate });
  });
  return null;
}
const addressOf = (portal: GuidePortal, screen: string) => [GUIDE_ROUTES[portal].base, ...(screen ? [screen.replace(/:\w+/g, 'x1')] : [])].join('/');
const starts = (Object.keys(GUIDES) as GuidePortal[]).flatMap((portal) =>
  GUIDES[portal].flatMap((guide) => [...new Set(guide.steps.map((s) => s.screen))].map((screen) => ({ portal, guide, from: addressOf(portal, screen), name: `${portal} ${guide.id} from ${addressOf(portal, screen)}` }))),
);
const begin = (x: Pick<(typeof starts)[number], 'portal' | 'guide' | 'from'>) => {
  useGuide.getState().start(x.guide.id);
  return render(
    <MemoryRouter initialEntries={[x.from]}>
      <Here />
      <GuideRunner portal={x.portal} guide={x.guide} onEnd={() => undefined} />
    </MemoryRouter>,
  );
};
afterEach(() => {
  cleanup();
  useGuide.getState().stop();
});

describe('a guide starts with its first step', () => {
  it.each(starts)('$name', async (x) => {
    begin(x);
    await act(async () => undefined);
    expect(useGuide.getState().index).toBe(0);
    expect(isAt(x.guide.steps[0].to!, here.at.pathname, here.at.search)).toBe(true);
  });

  it('and still goes on by itself when the page of the next step opens', async () => {
    const guide = GUIDES.ORG.find((g) => g.id === 'report')!;
    begin({ portal: 'ORG', guide, from: '/org/reports/view/RPT-01' });
    await act(async () => undefined);
    await act(async () => void here.navigate!('/org/reports/view/RPT-02'));
    expect(useGuide.getState().index).toBe(1);
    expect(here.at.pathname).toBe('/org/reports/view/RPT-02');
  });
});
