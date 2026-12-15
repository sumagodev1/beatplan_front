/**
 * Audit P4-S10: the web follows an authorization change made by someone else (another admin edits this person's
 * roles, a role's permissions or a module). `/auth/me` is read again
 *   - when the window gets focus,
 *   - every 60 s while the page is visible,
 *   - after any 403 FORBIDDEN / CHANNEL_NOT_ALLOWED answer (the caller's permissions may just have changed),
 * at most once every few seconds. Menus, guards and buttons follow `authzVersion` (src/store/serverMe).
 */
export const AUTHZ_POLL_MS = 60_000;
const MIN_GAP_MS = 5_000;
const REFRESH_CODES = ['FORBIDDEN', 'CHANNEL_NOT_ALLOWED'];

export function createAuthzWatch(reloadMe: () => Promise<unknown>, now: () => number = Date.now) {
  let last = 0;
  let inFlight: Promise<unknown> | null = null;
  const refresh = (force = false) => {
    if (inFlight) return inFlight;
    if (!force && now() - last < MIN_GAP_MS) return Promise.resolve();
    last = now();
    inFlight = reloadMe().finally(() => (inFlight = null));
    return inFlight;
  };

  /** fetch wrapper: a 403 FORBIDDEN / CHANNEL_NOT_ALLOWED (not from /auth/me itself) triggers a refresh. */
  const wrapFetch =
    (inner: typeof fetch = (...a) => globalThis.fetch(...a)): typeof fetch =>
    async (input, init) => {
      const res = await inner(input, init);
      if (res.status === 403) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!/\/auth\/me(\?|$)/.test(url)) {
          res
            .clone()
            .json()
            .then((b: { error?: { code?: string } }) => {
              if (REFRESH_CODES.includes(b?.error?.code ?? '')) void refresh();
            })
            .catch(() => undefined);
        }
      }
      return res;
    };

  /** Focus + visible-interval refresh while a tenant portal is open; returns the cleanup. */
  const start = (win: Window = window, doc: Document = document) => {
    const onFocus = () => void refresh();
    const onVisible = () => doc.visibilityState === 'visible' && void refresh();
    win.addEventListener('focus', onFocus);
    doc.addEventListener('visibilitychange', onVisible);
    const timer = win.setInterval(() => doc.visibilityState === 'visible' && void refresh(true), AUTHZ_POLL_MS);
    return () => {
      win.removeEventListener('focus', onFocus);
      doc.removeEventListener('visibilitychange', onVisible);
      win.clearInterval(timer);
    };
  };

  return { refresh, wrapFetch, start };
}
