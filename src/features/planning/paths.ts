/**
 * Where the Phase 8 screens live in each web portal (server navigation seed, PHASE8_CONTRACT §11.0): the Organization
 * portal (`org-beat`, `org-targets`, `org-exceptions`, `org-issues`, `org-week-closure`) and the Manager portal
 * (`mgr-plan-builder`, `mgr-daily-publish`, `mgr-targets`, `mgr-exceptions`, `mgr-replanning`, `mgr-issues`,
 * `mgr-week-closure`). The same screens serve both; links stay inside the portal the user is in.
 */
import { useLocation } from 'react-router';

export interface P8Paths {
  plans: string;
  plan: (id: string) => string;
  daily: string;
  closure: string;
  targets: string;
  exceptions: string;
  replanning: string;
  replanEvent: (id: string) => string;
  issues: string;
  issue: (id: string) => string;
}

export const ORG_P8: P8Paths = {
  plans: '/org/beat-plans',
  plan: (id) => `/org/beat-plans/${id}`,
  daily: '/org/beat-plans/daily',
  closure: '/org/week-closure',
  targets: '/org/targets',
  exceptions: '/org/exceptions',
  replanning: '/org/exceptions/replanning',
  replanEvent: (id) => `/org/exceptions/replanning/${id}`,
  issues: '/org/issues',
  issue: (id) => `/org/issues/${id}`,
};

export const MGR_P8: P8Paths = {
  plans: '/mgr/plan-builder',
  plan: (id) => `/mgr/plan-builder/${id}`,
  daily: '/mgr/daily-plans',
  closure: '/mgr/week-closure',
  targets: '/mgr/targets',
  exceptions: '/mgr/exceptions',
  replanning: '/mgr/replanning',
  replanEvent: (id) => `/mgr/replanning/${id}`,
  issues: '/mgr/issues',
  issue: (id) => `/mgr/issues/${id}`,
};

/** Employee portal (§11.0 `me-beat`, `me-targets`): my plans (read-only) and my targets. */
export const ME_P8: P8Paths = {
  plans: '/me/beat-plan',
  plan: (id) => `/me/beat-plan/${id}`,
  daily: '/me/beat-plan',
  closure: '/me/beat-plan',
  targets: '/me/targets',
  exceptions: '/me/beat-plan',
  replanning: '/me/beat-plan',
  replanEvent: () => '/me/beat-plan',
  issues: '/me/beat-plan',
  issue: () => '/me/beat-plan',
};

export function useP8Paths(): P8Paths {
  const { pathname } = useLocation();
  return pathname.startsWith('/mgr') ? MGR_P8 : pathname.startsWith('/me') ? ME_P8 : ORG_P8;
}
