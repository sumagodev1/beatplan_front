/** Super Admin → Security: own platform sessions with revoke (PHASE2_CONTRACT §2, S04-057). */
import { ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/components/ui';
import { PlatformSessionsPanel } from '@/features/security/SessionsPanels';
import { t } from '@/i18n';

export default function SecurityPage() {
  return (
    <>
      <PageHeader title={t('saSecurity.title')} icon={ShieldCheck} description={t('saSecurity.description')} />
      <PlatformSessionsPanel />
    </>
  );
}
