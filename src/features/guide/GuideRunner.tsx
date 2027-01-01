/**
 * One running guide: dims the page around the highlighted part and explains it on a card. The page stays fully usable
 * (nothing is blocked), so a person can type, correct a mistake or leave at any step.
 */
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { X } from 'lucide-react';
import { t, type Vars } from '@/i18n';
import { Button } from '@/components/ui';
import { guideTitleKey, stepBodyKey, stepTitleKey, type Guide, type GuidePortal } from './guides';
import { boxOf, canGoBack, findTargets, followTo, isAt, movesOn, placeCard, screenOf, unionBox, usableControls, type Box } from './logic';
import { useGuide } from './store';

/** How long a part may take to appear before the card says that it is not there. */
const MISSING_AFTER_MS = 2500;
const PAD = 6;

const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (a !== null && b !== null && (['top', 'left', 'width', 'height'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.5));

/** Follows the step's elements on the screen: scrolling, a form that opens, a list that loads. */
function useHighlight(selectors: readonly string[], stepId: string) {
  const [state, setState] = useState<{ stepId: string; box: Box | null; missing: boolean }>({ stepId, box: null, missing: false });
  useEffect(() => {
    if (!selectors.length) return;
    let frame = 0;
    let shown: HTMLElement | null = null;
    let lost = performance.now();
    const tick = () => {
      const els = findTargets(selectors);
      if (els.length) {
        lost = performance.now();
        if (shown !== els[0]) {
          shown = els[0];
          const tall = shown.getBoundingClientRect().height > window.innerHeight * 0.6;
          shown.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest' });
        }
      }
      const box = unionBox(els.map(boxOf));
      const missing = !box && performance.now() - lost > MISSING_AFTER_MS;
      setState((s) => (s.stepId === stepId && s.missing === missing && sameBox(s.box, box) ? s : { stepId, box, missing }));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [selectors, stepId]);
  return state.stepId === stepId ? state : { box: null, missing: false };
}

export function GuideRunner({ portal, guide, onEnd }: { portal: GuidePortal; guide: Guide; onEnd: (finished: boolean) => void }) {
  const { index, go } = useGuide();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const step = guide.steps[Math.min(index, guide.steps.length - 1)];
  const next = guide.steps[index + 1];
  const { box, missing: notFound } = useHighlight(step.targets, step.key);
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const titleId = useId();
  const keysId = useId();

  // The step's own page. Only when the step starts: afterwards the person is free to look elsewhere.
  const openPage = useEffectEvent(() => {
    if (step.to && !isAt(step.to, pathname, search)) void navigate(step.to);
  });
  useEffect(() => openPage(), [step.key]);

  const screen = screenOf(portal, pathname);
  // A closing step without a part of its own still belongs to a screen that may not have opened.
  const missing = notFound || (!step.targets.length && screen !== step.screen);
  const [seen, setSeen] = useState<string | null>(null);
  if (screen === step.screen && seen !== step.key) setSeen(step.key);
  const saved = movesOn(step, next, screen, seen === step.key);
  useEffect(() => {
    if (saved) go(index + 1);
  }, [saved, go, index]);

  // A form with steps of its own, or a list row that opens: the guide goes where the page goes.
  useEffect(() => {
    if (!step.follow) return;
    let shown = false;
    let frame = 0;
    // Looked for on every frame until it is there: a row may be opened the moment its list appears.
    const look = () => {
      shown = findTargets(step.targets).length > 0;
      if (!shown) frame = requestAnimationFrame(look);
    };
    look();
    const timer = setInterval(() => {
      if (shown && !findTargets(step.targets).length) {
        const to = followTo(guide.steps, index, (s) => findTargets(s.targets).length > 0);
        if (to !== null) go(to);
      }
    }, 150);
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
    };
  }, [step, guide.steps, index, go]);

  // The highlighted button was pressed. The page's own handler runs first, then the guide goes on.
  const onPress = useEffectEvent((e: MouseEvent) => {
    if (step.press && next && findTargets(step.targets).some((el) => el.contains(e.target as Node))) setTimeout(() => go(index + 1), 0);
  });
  useEffect(() => {
    const listener = (e: MouseEvent) => onPress(e);
    document.addEventListener('click', listener, true);
    return () => document.removeEventListener('click', listener, true);
  }, []);

  useEffect(() => card.current?.focus({ preventScroll: true }), []);

  // Runs before the page's own key handling: an open dialog keeps Tab and Escape for itself otherwise.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const node = card.current;
    if (!node) return;
    const inside = node.contains(document.activeElement);
    if (e.key === 'F6') {
      e.preventDefault();
      if (!inside) return node.focus({ preventScroll: true });
      const el = findTargets(step.targets)[0];
      const field = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]';
      (el?.matches(field) ? el : el?.querySelector<HTMLElement>(field))?.focus();
    } else if (inside && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onEnd(false);
    } else if (inside && e.key === 'Tab') {
      const items = [...node.querySelectorAll<HTMLElement>('button:not([disabled])')];
      const edge = e.shiftKey ? items[0] : items.at(-1);
      if (document.activeElement !== edge) e.stopPropagation();
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);

  const place = useEffectEvent((keep: boolean) => {
    const node = card.current;
    if (!node) return;
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    const p = placeCard(box, size, { width: window.innerWidth, height: window.innerHeight }, usableControls(node), keep ? pos : null);
    setPos((old) => (old && old.top === p.top && old.left === p.left ? old : p));
  });
  useLayoutEffect(() => place(false), [box, missing, step.key]);
  // A list that opens, or a form that grows, may come to lie under the card.
  useEffect(() => {
    const timer = setInterval(() => place(true), 300);
    return () => clearInterval(timer);
  }, []);

  const vars: Vars = Object.fromEntries(Object.entries(step.labels ?? {}).map(([k, key]) => [k, t(key)]));
  // Inside a form with its own Next and Back only those move on; the card would run ahead of the form.
  const inForm = (other: number) => Boolean(step.follow && box && guide.steps[other]?.follow);
  const forward = () => {
    if (!next) return onEnd(true);
    // The click listener above moves the guide on, exactly as when the person presses the button.
    if (step.press) findTargets(step.targets)[0]?.click();
    else go(index + 1);
  };
  return createPortal(
    <>
      {box && (
        <div
          aria-hidden
          data-testid="guide-highlight"
          className="pointer-events-none fixed z-[90] rounded-xl ring-2 ring-white outline-3 outline-brand-600"
          style={{ top: box.top - PAD, left: box.left - PAD, width: box.width + 2 * PAD, height: box.height + 2 * PAD, boxShadow: '0 0 0 200vmax rgb(15 23 42 / 0.45)' }}
        />
      )}
      <div
        ref={card}
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={keysId}
        tabIndex={-1}
        data-testid="guide-card"
        data-step={step.key}
        className="fixed z-[95] w-[min(340px,calc(100vw-24px))] rounded-2xl border border-line bg-surface p-4 shadow-pop outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
        style={pos ?? { bottom: 12, right: 12 }}
      >
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs text-ink-3">{t(guideTitleKey(guide.id))}</p>
          <button type="button" onClick={() => onEnd(false)} aria-label={t('guide.card.close')} className="-mt-1 -mr-1 rounded-full p-1.5 text-ink-4 hover:bg-mint hover:text-ink" data-testid="guide-close">
            <X size={16} aria-hidden />
          </button>
        </div>
        <div aria-live="polite">
          <h2 id={titleId} className="text-[15px] leading-6 font-semibold text-ink">
            {t(stepTitleKey(guide.id, step.key))}
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-ink-2">{t(stepBodyKey(guide.id, step.key), vars)}</p>
          {missing && (
            <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900" data-testid="guide-missing">
              {t('guide.card.missing')}
            </div>
          )}
        </div>
        <p id={keysId} className="sr-only">
          {t('guide.card.keys')}
        </p>
        {missing && index > 0 && (
          <Button size="xs" variant="subtle" className="mt-2" onClick={() => go(0)} data-testid="guide-restart">
            {t('guide.card.restart')}
          </Button>
        )}
        <div className="mt-3 flex items-center gap-2">
          <span className="mr-auto text-xs text-ink-3 tabular" data-testid="guide-progress">
            {t('guide.card.progress', { n: index + 1, total: guide.steps.length })}
          </span>
          {canGoBack(step, guide.steps[index - 1]) && !inForm(index - 1) && (
            <Button size="sm" variant="ghost" onClick={() => go(index - 1)} data-testid="guide-back">
              {t('guide.card.back')}
            </Button>
          )}
          {!inForm(index + 1) && (
            <Button size="sm" variant="primary" onClick={forward} disabled={step.press && !box} data-testid="guide-next">
              {t(!next ? 'guide.card.finish' : step.press ? 'guide.card.press' : 'guide.card.next')}
            </Button>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}
