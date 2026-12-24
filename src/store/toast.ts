import { create } from 'zustand';
import { uid } from '@/lib/utils';
import { isAlreadySaved, isResultUnknown, isStillSaving } from '@/api/errors';
import { t } from '@/i18n';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastState {
  items: ToastItem[];
  push: (t: Omit<ToastItem, 'id'>) => void;
  dismiss: (id: string) => void;
}

export const useToasts = create<ToastState>((set) => ({
  items: [],
  push: (t) => {
    // The same note twice at once (an answer replayed both by its key and by its operation id) is shown once.
    if (useToasts.getState().items.some((i) => i.tone === t.tone && i.title === t.title && i.description === t.description)) return;
    const id = uid('tst');
    set((s) => ({ items: [...s.items.slice(-3), { ...t, id }] }));
    setTimeout(() => set((s) => ({ items: s.items.filter((i) => i.id !== id) })), t.tone === 'error' ? 6000 : 4000);
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
}));

export const toast = {
  success: (title: string, description?: string) => useToasts.getState().push({ tone: 'success', title, description }),
  error: (title: string, description?: string) => useToasts.getState().push({ tone: 'error', title, description }),
  info: (title: string, description?: string) => useToasts.getState().push({ tone: 'info', title, description }),
  warning: (title: string, description?: string) => useToasts.getState().push({ tone: 'warning', title, description }),
  /**
   * A failed action (second review of eeab479): 409 ALREADY_SAVED is no error — the app already says "Already saved" as a
   * success and loads the lists again, so nothing more is shown; "still being saved" and an unknown result are warnings
   * in their own words; anything else is the caller's error toast.
   */
  failed: (error: unknown, title: string, description?: string) => {
    if (isAlreadySaved(error)) return;
    const push = useToasts.getState().push;
    if (isStillSaving(error)) return push({ tone: 'warning', title: t('err.CONFLICT.STILL_SAVING.title'), description: t('err.CONFLICT.STILL_SAVING') });
    if (isResultUnknown(error)) return push({ tone: 'warning', title: t('err.RESULT_UNKNOWN.title'), description: t('err.RESULT_UNKNOWN') });
    push({ tone: 'error', title, description });
  },
};

/* ---------------- confirm dialog ---------------- */
export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  /** If set, the user must type a reason; resolves with it. */
  requireReason?: string;
  /** Help text under the reason field (e.g. who sees the reason). */
  reasonHint?: string;
}

interface ConfirmState {
  open: ConfirmOptions | null;
  resolve: ((v: string | false) => void) | null;
  ask: (o: ConfirmOptions) => Promise<string | false>;
  close: (v: string | false) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  open: null,
  resolve: null,
  ask: (o) =>
    new Promise((resolve) => {
      set({ open: o, resolve });
    }),
  close: (v) => {
    get().resolve?.(v);
    set({ open: null, resolve: null });
  },
}));

/** Promise-based confirm. Resolves true/false, or the typed reason when requireReason is set. */
export async function confirm(o: ConfirmOptions): Promise<boolean> {
  const v = await useConfirmStore.getState().ask(o);
  return v !== false;
}

export async function confirmWithReason(o: ConfirmOptions & { requireReason: string }): Promise<string | null> {
  const v = await useConfirmStore.getState().ask(o);
  return v === false ? null : v;
}
