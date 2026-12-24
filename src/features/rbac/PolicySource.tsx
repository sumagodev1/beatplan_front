/** Where an effective policy value comes from (PHASE4_CONTRACT §6 `sources`). */
import { t } from '@/i18n';
import { Badge } from '@/components/ui';
import type { Tone } from '@/types';
import { sourceRoleKey } from './policy';

export function policySourceLabel(source: string, roleNames?: Map<string, string>): string {
  const role = sourceRoleKey(source);
  if (role) return t('rbac.source.role', { name: roleNames?.get(role) ?? role });
  if (source === 'USER') return t('rbac.source.user');
  if (source === 'ORG') return t('rbac.source.org');
  return t('rbac.source.default');
}

const TONE: Record<string, Tone> = { DEFAULT: 'neutral', ORG: 'blue', USER: 'amber' };

export function PolicySourceBadge({ source, roleNames }: { source: string; roleNames?: Map<string, string> }) {
  return (
    <Badge tone={sourceRoleKey(source) ? 'violet' : (TONE[source] ?? 'neutral')}>
      <span data-testid="policy-source" data-source={source}>
        {policySourceLabel(source, roleNames)}
      </span>
    </Badge>
  );
}
