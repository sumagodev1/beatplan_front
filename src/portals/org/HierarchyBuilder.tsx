/**
 * Organization → Hierarchy builder (J.2 #15, BUILD_GUIDE I.3, PHASE5_CONTRACT §8) on the API: both trees, lazy
 * outline + chart, node drawer, levels, quotas, unplaced people, history and "view as of".
 */
import { Network } from 'lucide-react';
import { t } from '@/i18n';
import { HierarchyWorkspace } from '@/features/hierarchy/HierarchyWorkspace';

export default function HierarchyBuilderPage() {
  return <HierarchyWorkspace icon={Network} title={t('h.title')} description={t('h.subtitle')} />;
}
