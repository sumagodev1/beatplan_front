import { useSearchParams } from 'react-router';
import { BookOpen, History, KeyRound, Plug, Webhook } from 'lucide-react';
import { PageHeader, Tabs } from '@/components/ui';
import { usePerms } from '@/hooks';
import { WebhooksTab, WEBHOOK_PERM } from '@/features/comms/Webhooks';
import { ApiKeysTab, APIKEY_PERM } from '@/features/comms/ApiKeys';
import { DevReferenceTab, IntegrationHistoryTab } from '@/features/comms/HistoryDocs';

type TabKey = 'webhooks' | 'keys' | 'history' | 'docs';

export default function IntegrationsPage() {
  const [params, setParams] = useSearchParams();
  const perms = usePerms();
  const canWh = perms.has(WEBHOOK_PERM);
  const canKeys = perms.has(APIKEY_PERM);
  const allowed: TabKey[] = [...(canWh ? (['webhooks'] as const) : []), ...(canKeys ? (['keys'] as const) : []), 'history', 'docs'];
  const raw = params.get('tab') as TabKey | null;
  const tab: TabKey = raw && allowed.includes(raw) ? raw : allowed[0];
  const setTab = (k: TabKey) => {
    const n = new URLSearchParams(params);
    n.set('tab', k);
    n.delete('id');
    setParams(n, { replace: true });
  };
  return (
    <>
      <PageHeader
        title="Webhooks & API"
        description="Connect ERP, payroll, BI and partner systems — signed webhooks for domain events and scoped API keys for the tenant REST API."
        icon={Plug}
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'webhooks', label: 'Webhooks', icon: Webhook, hidden: !canWh },
          { key: 'keys', label: 'API keys', icon: KeyRound, hidden: !canKeys },
          { key: 'history', label: 'Event history', icon: History },
          { key: 'docs', label: 'Developer reference', icon: BookOpen },
        ]}
      />
      {tab === 'webhooks' && <WebhooksTab />}
      {tab === 'keys' && <ApiKeysTab />}
      {tab === 'history' && <IntegrationHistoryTab />}
      {tab === 'docs' && <DevReferenceTab />}
    </>
  );
}
