/** Small shared helpers of the plan screens (kept out of component files for fast refresh). */
import { tenantAuth } from '@/auth';
import type { PlanRow } from './schemas';

/** Who / what a plan is for: the node of a monthly plan, else the owner. */
export const planSubject = (r: Pick<PlanRow, 'kind' | 'nodeName' | 'ownerName'>) => (r.kind === 'MONTH' ? (r.nodeName ?? '—') : (r.ownerName ?? '—'));
/** The signed-in user id (to hide decisions on one's own plan / request; the server refuses them anyway). */
export const useMyId = () => tenantAuth.use((s) => s.user?.user.id ?? null);
