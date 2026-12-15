import { useSearchParams } from 'react-router';
import { BookA, Building2, CalendarDays, CreditCard, Globe2, MapPin, Settings2, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useMe, usePerms, useTenant, useWorkspace, useWriteBlock } from '@/hooks';
import { PageHeader, Tabs } from '@/components/ui';
import { t } from '@/i18n';
import { saveBlock } from '@/features/org-admin/settings/common';
import { LocalizationTab, ProfileTab } from '@/features/org-admin/settings/ProfileTabs';
import { TerminologyTab } from '@/features/org-admin/settings/TerminologyTab';
import { PoliciesTab } from '@/features/org-admin/settings/PoliciesTab';
import { EffectivePolicyTabApi, OrgPoliciesTab } from '@/features/rbac/PolicyScreens';
import { CalendarTab } from '@/features/org-admin/settings/CalendarTab';
import { OfficesTab } from '@/features/org-admin/settings/OfficesTab';
import { PlanTab } from '@/features/org-admin/settings/PlanTab';

const TAB_KEYS = ['profile', 'localization', 'terminology', 'policies', 'effective', 'calendar', 'offices', 'plan'] as const;
type TabKey = (typeof TAB_KEYS)[number];

export default function SettingsPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const me = useMe();
  const perms = usePerms();
  const writeBlock = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as TabKey | null;
  const tab: TabKey = raw && TAB_KEYS.includes(raw) ? raw : 'profile';
  const setTab = (t: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    next.delete('user');
    setParams(next, { replace: true });
  };

  const profileBlock = saveBlock('org.profile.manage', perms.has('org.profile.manage'), writeBlock);
  const termBlock = saveBlock('org.terminology.manage', perms.has('org.terminology.manage'), writeBlock);
  const policyBlock = saveBlock('org.policy.manage', perms.has('org.policy.manage'), writeBlock);
  const calBlock = saveBlock('org.calendar.manage', perms.has('org.calendar.manage'), writeBlock);
  // Remount drafts when the tenant changes so a draft never leaks across workspaces.
  const k = ws.tenantId;

  return (
    <>
      <PageHeader
        title="Organization settings"
        icon={Settings2}
        description="Company profile, regional defaults, vocabulary, policy defaults, work calendar and office geofences — all within the limits of your Sumago plan."
      />
      <Tabs<TabKey>
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'profile', label: 'Profile', icon: Building2 },
          { key: 'localization', label: 'Localization', icon: Globe2 },
          { key: 'terminology', label: 'Terminology', icon: BookA },
          { key: 'policies', label: 'Policies', icon: SlidersHorizontal },
          { key: 'effective', label: 'Effective policy', icon: ShieldCheck },
          { key: 'calendar', label: 'Calendar', icon: CalendarDays, count: ws.shifts.length },
          { key: 'offices', label: 'Offices', icon: MapPin, count: ws.officeLocations.length },
          { key: 'plan', label: 'Plan & limits', icon: CreditCard },
        ]}
      />
      {tab === 'profile' && <ProfileTab key={k} ws={ws} tenant={tenant} block={profileBlock} />}
      {tab === 'localization' && <LocalizationTab key={k} ws={ws} block={profileBlock} />}
      {tab === 'terminology' && <TerminologyTab key={k} ws={ws} tenant={tenant} block={termBlock} />}
      {tab === 'policies' && (
        <>
          <OrgPoliciesTab />
          <h2 className="mt-6 mb-3 text-[15px] font-semibold">{t('rbac.policy.localTitle')}</h2>
          <PoliciesTab key={k} ws={ws} block={policyBlock} sections={['beat', 'customer']} intro={false} />
        </>
      )}
      {tab === 'effective' && (
        <EffectivePolicyTabApi
          userId={params.get('user')}
          onUser={(id) => {
            const next = new URLSearchParams(params);
            next.set('user', id);
            setParams(next, { replace: true });
          }}
        />
      )}
      {tab === 'calendar' && <CalendarTab key={k} ws={ws} block={calBlock} policyBlock={policyBlock} />}
      {tab === 'offices' && <OfficesTab key={k} ws={ws} block={profileBlock} />}
      {tab === 'plan' && <PlanTab ws={ws} tenant={tenant} actorName={me.fullName} />}
    </>
  );
}
