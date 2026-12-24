/** Small shared helpers of the plan screens (kept out of component files for fast refresh). */
import { tenantAuth } from '@/auth';
import { useSession } from '@/store/session';
import type { PlanRow } from './schemas';

/** Who / what a plan is for: the node of a monthly plan, else the owner. */
export const planSubject = (r: Pick<PlanRow, 'kind' | 'nodeName' | 'ownerName'>) => (r.kind === 'MONTH' ? (r.nodeName ?? '—') : (r.ownerName ?? '—'));
/**
 * The signed-in user id (to hide decisions on one's own plan / request, and for "my plans / my targets"; the server
 * refuses the rest anyway); the sample-data persona's id in mock mode without a session.
 */
export const useMyId = () => {
  const signedIn = tenantAuth.use((s) => s.user?.user.id ?? null);
  const persona = useSession((s) => s.userId);
  return signedIn ?? (persona || null);
};
