/**
 * Retired Phase 4 plan screens (code review M7): `/mgr/beat-plans[?id=]` opens the live plan builder, so links from
 * tasks, approvals, reports and the dashboard keep working.
 */
import { Navigate, useSearchParams } from 'react-router';
import { MGR_P8 } from './paths';

export default function ManagerPlansRedirect() {
  const [params] = useSearchParams();
  const id = params.get('id');
  return <Navigate to={id ? MGR_P8.plan(id) : MGR_P8.plans} replace />;
}

/** `/me/beat-plan?id=` (older links) → `/me/beat-plan/:id`. */
export function lookupMyPlanPath(search: string): string | null {
  const id = new URLSearchParams(search).get('id');
  return id ? `/me/beat-plan/${encodeURIComponent(id)}` : null;
}
