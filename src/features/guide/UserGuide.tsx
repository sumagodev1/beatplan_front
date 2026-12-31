/** The "?" button of the top bar: the list of guides of the open portal, and the running one. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { Check, CircleQuestionMark } from 'lucide-react';
import { t, tn } from '@/i18n';
import { platformAuth } from '@/auth';
import { useMe, usePerms, useTenant, useTerm } from '@/hooks';
import { useCanWritePlatform } from '@/features/platform/ui';
import { moduleEnabled, useOrgEntitlements } from '@/features/platform/orgEntitlements';
import { Badge, IconButton, Popover } from '@/components/ui';
import { guideAboutKey, guideTitleKey, type Guide, type GuidePortal } from './guides';
import { guidesFor, loadDone, openDialog, saveDone, screenOf } from './logic';
import { GuideRunner } from './GuideRunner';
import { useGuide } from './store';

export function UserGuide({ portal }: { portal: GuidePortal }) {
  useTerm(); // the texts use the organization's own words
  const perms = usePerms();
  const tenant = useTenant().id;
  const member = useMe()?.id ?? '';
  // The platform team signs in separately and has roles, not permissions: who may only read gets no guides.
  const platformUser = platformAuth.use((s) => s.user?.id ?? '');
  const canWrite = useCanWritePlatform();
  const isSA = portal === 'SUPER_ADMIN';
  const [tenantId, userId] = isSA ? ['platform', platformUser] : [tenant, member];
  const { guideId, menu, start, stop } = useGuide();
  const modules = useOrgEntitlements((s) => s.modules);
  const guides = useMemo(() => guidesFor(portal, isSA ? () => canWrite : perms.has, menu, (m) => moduleEnabled(modules, m)), [portal, isSA, canWrite, perms, menu, modules]);
  const running = guides.find((g) => g.id === guideId);
  const anchor = useRef<HTMLSpanElement>(null);

  // Leaving the portal, or losing the permission for the running guide, ends it.
  useEffect(() => stop, [stop, portal]);
  useEffect(() => {
    if (guideId && !running) stop();
  }, [guideId, running, stop]);

  if (!guides.length) return null;
  const end = (finished: boolean) => {
    if (finished && running) saveDone(tenantId, userId, running.id);
    stop();
    // The form may still be open: the button in the top bar lies behind it.
    (openDialog() ?? anchor.current?.querySelector('button'))?.focus({ preventScroll: true });
  };
  return (
    <span ref={anchor} className="inline-flex">
      <Popover width={360} trigger={(p) => <IconButton icon={CircleQuestionMark} label={t('guide.button')} {...p} data-testid="guide-button" />}>
        {(close) => (
          <GuideList
            portal={portal}
            guides={guides}
            done={loadDone(tenantId, userId)}
            onPick={(id) => {
              close();
              start(id);
            }}
          />
        )}
      </Popover>
      {running && <GuideRunner key={running.id} portal={portal} guide={running} onEnd={end} />}
    </span>
  );
}

function GuideList({ portal, guides, done, onPick }: { portal: GuidePortal; guides: Guide[]; done: string[]; onPick: (id: string) => void }) {
  const { pathname } = useLocation();
  const [finished] = useState(() => new Set(done));
  const screen = screenOf(portal, pathname);
  const here = guides.filter((g) => g.steps.some((s) => s.screen === screen));
  const others = guides.filter((g) => !here.includes(g));
  const section = (title: string, list: Guide[]) =>
    list.length > 0 && (
      <section>
        <h3 className="px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{title}</h3>
        <ul>
          {list.map((g) => (
            <li key={g.id}>
              <button type="button" onClick={() => onPick(g.id)} data-testid={`guide-start-${g.id}`} className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-mint">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-mint-strong text-brand-700">
                  <g.icon size={16} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-5 font-medium text-ink">{t(guideTitleKey(g.id))}</span>
                  <span className="block text-xs text-ink-3">{t(guideAboutKey(g.id))}</span>
                  <span className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-3">
                    {tn('guide.panel.steps', g.steps.length)}
                    {finished.has(g.id) && (
                      <Badge tone="green">
                        <Check size={11} aria-hidden /> {t('guide.panel.done')}
                      </Badge>
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <div className="p-2" data-testid="guide-panel">
      <div className="px-2 pt-1">
        <h2 className="text-sm font-semibold text-ink">{t('guide.panel.title')}</h2>
        <p className="mt-0.5 text-xs text-ink-3">{t('guide.panel.hint')}</p>
      </div>
      {section(t('guide.panel.here'), here)}
      {section(t(here.length ? 'guide.panel.others' : 'guide.panel.all'), others)}
    </div>
  );
}
