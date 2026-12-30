import { useEffect } from 'react';
import { create } from 'zustand';
import type { NavGroup } from '@/app/nav';

/** The running guide. Kept in memory only: a reload ends it. */
interface GuideState {
  guideId: string | null;
  index: number;
  /** The addresses in the side menu, so a guide is offered exactly when its screen is. */
  menu: ReadonlySet<string>;
  start: (guideId: string) => void;
  go: (index: number) => void;
  stop: () => void;
}

export const useGuide = create<GuideState>((set) => ({
  guideId: null,
  index: 0,
  menu: new Set(),
  start: (guideId) => set({ guideId, index: 0 }),
  go: (index) => set({ index }),
  stop: () => set({ guideId: null, index: 0 }),
}));

/** Called by the side menu with what it shows (null while it loads: the last menu stays). */
export function useGuideMenu(nav: NavGroup[] | null) {
  useEffect(() => {
    if (nav) useGuide.setState({ menu: new Set(nav.flatMap((g) => g.items.map((i) => i.to))) });
  }, [nav]);
}
