import { useSearchParams } from 'react-router';
import { Bell, Inbox, Moon, Radio, Smartphone, Workflow } from 'lucide-react';
import { PageHeader, Tabs } from '@/components/ui';
import { usePerms } from '@/hooks';
import { NotificationCenter } from '@/features/comms/NotificationCenter';
import { EventsTemplatesTab } from '@/features/comms/EventsTemplates';
import { ChannelsTab, PushSettingsTab, QuietHoursTab } from '@/features/comms/DeliveryTabs';

type TabKey = 'center' | 'events' | 'channels' | 'push' | 'quiet';
const KEYS: TabKey[] = ['center', 'events', 'channels', 'push', 'quiet'];

export default function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const perms = usePerms();
  const canConfig = perms.any('notify.template.manage', 'notify.channel.manage');
  const raw = params.get('tab') as TabKey | null;
  const tab: TabKey = raw && KEYS.includes(raw) && (raw === 'center' || canConfig) ? raw : 'center';
  const setTab = (k: TabKey) => {
    const n = new URLSearchParams(params);
    n.set('tab', k);
    n.delete('id');
    setParams(n, { replace: true });
  };
  return (
    <>
      <PageHeader
        title="Notifications & alerts"
        description="Event-driven alerts over in-app, push, email, SMS and WhatsApp — tenant-overridable channels, multi-language templates and quiet hours."
        icon={Bell}
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'center', label: 'Notification center', icon: Inbox },
          { key: 'events', label: 'Events & templates', icon: Workflow, hidden: !canConfig },
          { key: 'channels', label: 'Channels', icon: Radio, hidden: !canConfig },
          { key: 'push', label: 'Push settings', icon: Smartphone, hidden: !canConfig },
          { key: 'quiet', label: 'Quiet hours', icon: Moon, hidden: !canConfig },
        ]}
      />
      {tab === 'center' && <NotificationCenter />}
      {tab === 'events' && <EventsTemplatesTab />}
      {tab === 'channels' && <ChannelsTab />}
      {tab === 'push' && <PushSettingsTab />}
      {tab === 'quiet' && <QuietHoursTab />}
    </>
  );
}
