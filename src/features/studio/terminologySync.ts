/**
 * Loads the signed-in organization's terminology for `useTerm` (PHASE6_CONTRACT §11.9.2, P6-B6): `GET /me/terminology`
 * when a tenant portal opens, again when the window gets focus, every 60 s while the page is visible (also picking up a
 * language change) and right after the terminology editor saves. The answer replaces the terms only when the
 * organization's `configVersion` (or the language / organization) moved, so screens re-render only on a real change.
 * A moved `configVersion` also invalidates the studio caches (definitions, option lists — code review M3).
 */
import { useEffect } from 'react';
import { getLocale } from '@/i18n';
import { useServerTerms } from '@/store/serverTerms';
import { terminologyApi } from './api';
import { invalidateStudio } from './hooks';

export const TERMS_POLL_MS = 60_000;
const MIN_GAP_MS = 5_000;
const lang = (): 'en' | 'hi' | 'mr' => (['hi', 'mr'].includes(getLocale()) ? (getLocale() as 'hi' | 'mr') : 'en');

let inFlight: Promise<void> | null = null;
let last = 0;

/** Fetches the terms; keeps the current ones when the organization, language and config version are unchanged. */
export function refreshTerminology(tenantId: string, force = false): Promise<void> {
  if (!tenantId) return Promise.resolve();
  if (inFlight) return inFlight;
  if (!force && Date.now() - last < MIN_GAP_MS) return Promise.resolve();
  last = Date.now();
  inFlight = terminologyApi
    .mine(lang())
    .then((r) => {
      const cur = useServerTerms.getState().data;
      if (cur && cur.tenantId === tenantId && cur.language === r.language && cur.configVersion === r.configVersion && cur.version === r.version) return;
      useServerTerms.setState({ data: { tenantId, language: r.language, version: r.version, configVersion: r.configVersion, terms: r.terms } });
      // Code review M3: another admin published an entity / form / workflow or edited masters — drop the cached
      // definitions and option lists so open screens reload them (not on the first load of this organization).
      if (cur && cur.tenantId === tenantId && cur.configVersion !== r.configVersion) invalidateStudio();
    })
    .catch(() => undefined) // the workspace terminology stays in use
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Forget the loaded terms (sign-out). */
export function clearTerminology() {
  useServerTerms.setState({ data: null });
}

/** Shell hook: keeps the terms of `tenantId` fresh while a tenant portal is open (`enabled`). */
export function useTerminologySync(tenantId: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !tenantId) return;
    void refreshTerminology(tenantId, true);
    const onFocus = () => void refreshTerminology(tenantId);
    const onVisible = () => document.visibilityState === 'visible' && void refreshTerminology(tenantId);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void refreshTerminology(tenantId, true), TERMS_POLL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [tenantId, enabled]);
}
