import { useSearchParams } from 'react-router';
import { BookA, Building2, CalendarDays, CreditCard, Globe2, MapPin, Settings2, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useMe, usePerms, useTenant, useWorkspace, useWriteBlock } from '@/hooks';
import { PageHeader, Tabs } from '@/components/ui';
import { t } from '@/i18n';
import { apiConfig } from '@/api';
import { saveBlock } from '@/features/org-admin/settings/common';
import { LocalizationTab, ProfileTab } from '@/features/org-admin/settings/ProfileTabs';
import { TerminologyTab } from '@/features/org-admin/settings/TerminologyTab';
import { EffectivePolicyTabApi, OrgPoliciesTab } from '@/features/rbac/PolicyScreens';
import { CalendarTab } from '@/features/org-admin/settings/CalendarTab';
import { OfficesTab } from '@/features/org-admin/settings/OfficesTab';
import { PlanTab } from '@/features/org-admin/settings/PlanTab';

const TAB_KEYS = ['profile', 'localization', 'terminology', 'policies', 'effective', 'calendar', 'offices', 'plan'] as const;
/** Live mode: only the tabs that work on the API (the others still read browser sample data). */
const LIVE_TABS: readonly string[] = ['policies', 'effective'];
type TabKey = (typeof TAB_KEYS)[number];

export default function SettingsPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const me = useMe();
  const perms = usePerms();
  const writeBlock = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as TabKey | null;
  const live = apiConfig.mode === 'live';
  const allowed = (k: string) => !live || LIVE_TABS.includes(k);
  const tab: TabKey = raw && TAB_KEYS.includes(raw) && allowed(raw) ? raw : live ? 'policies' : 'profile';
  const setTab = (k: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', k);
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
        title={t('org.settings.title')}
        icon={Settings2}
        description={live ? t('live.settings.hint') : t('org.settings.description')}
      />
      <Tabs<TabKey>
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={([
          { key: 'profile', label: t('org.settings.tab.profile'), icon: Building2 },
          { key: 'localization', label: t('org.settings.tab.localization'), icon: Globe2 },
          { key: 'terminology', label: t('org.settings.tab.terminology'), icon: BookA },
          { key: 'policies', label: t('org.settings.tab.policies'), icon: SlidersHorizontal },
          { key: 'effective', label: t('rbac.effective.title'), icon: ShieldCheck },
          { key: 'calendar', label: t('org.settings.tab.calendar'), icon: CalendarDays, count: ws.shifts.length },
          { key: 'offices', label: t('org.settings.tab.offices'), icon: MapPin, count: ws.officeLocations.length },
          { key: 'plan', label: t('org.settings.tab.plan'), icon: CreditCard },
        ] as { key: TabKey; label: string; icon: typeof CreditCard; count?: number }[]).filter((i) => allowed(i.key))}
      />
      {tab === 'profile' && <ProfileTab key={k} ws={ws} tenant={tenant} block={profileBlock} />}
      {tab === 'localization' && <LocalizationTab key={k} ws={ws} block={profileBlock} />}
      {tab === 'terminology' && <TerminologyTab key={k} ws={ws} tenant={tenant} block={termBlock} />}
      {/* Phase 4: all seven policy sections (incl. beat plans and customer onboarding) are on the API. */}
      {tab === 'policies' && <OrgPoliciesTab />}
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
