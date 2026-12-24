import { useSearchParams } from 'react-router';
import { BookA, Building2, CalendarDays, CreditCard, Globe2, MapPin, Settings2, ShieldCheck, SlidersHorizontal, Timer, ToggleRight } from 'lucide-react';
import { PageHeader, Tabs } from '@/components/ui';
import { t } from '@/i18n';
import { apiConfig } from '@/api';
import { sampleOnly } from '@/lib/sampleOnly';
import { EffectivePolicyTabApi, OrgPoliciesTab } from '@/features/rbac/PolicyScreens';
import { CalendarsTab, LocalisationTab, OrgProfileTab, PlanningTab } from '@/features/orgcore/SettingsTabs';
import { ModulesPanel } from '@/features/orgcore/Modules';

/** Sample-data tabs (mock mode only; never loaded in live mode). */
const SampleSettingsTab = sampleOnly(() => import('./SettingsSample'));

const TAB_KEYS = ['profile', 'localization', 'planning', 'calendar', 'terminology', 'policies', 'effective', 'offices', 'modules'] as const;
/** Live mode: only the tabs that work on the API (the others still read browser sample data). */
const LIVE_TABS: readonly string[] = ['profile', 'localization', 'planning', 'calendar', 'policies', 'effective', 'modules'];
type TabKey = (typeof TAB_KEYS)[number];

export default function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as TabKey | null;
  const live = apiConfig.mode === 'live';
  const allowed = (k: string) => !live || LIVE_TABS.includes(k);
  const tab: TabKey = raw && TAB_KEYS.includes(raw) && allowed(raw) ? raw : 'profile';
  const setTab = (k: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', k);
    next.delete('user');
    setParams(next, { replace: true });
  };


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
          { key: 'planning', label: t('p7.plan.tab'), icon: Timer },
          { key: 'calendar', label: t('org.settings.tab.calendar'), icon: CalendarDays },
          { key: 'terminology', label: t('org.settings.tab.terminology'), icon: BookA },
          { key: 'policies', label: t('org.settings.tab.policies'), icon: SlidersHorizontal },
          { key: 'effective', label: t('rbac.effective.title'), icon: ShieldCheck },
          { key: 'offices', label: t('org.settings.tab.offices'), icon: MapPin },
          { key: 'modules', label: t('p7.mod.tab'), icon: ToggleRight },
        ] as { key: TabKey; label: string; icon: typeof CreditCard }[]).filter((i) => allowed(i.key))}
      />
      {/* Live: the organization profile is on the API (PHASE7_CONTRACT §11.4); mock mode keeps the sample-data form. */}
      {tab === 'profile' && (live ? <OrgProfileTab /> : <SampleSettingsTab tab="profile" />)}
      {/* Phase 7: localisation, planning horizon / numbering and calendars are on the API (PHASE7_CONTRACT §1, §11.1). */}
      {tab === 'localization' && <LocalisationTab />}
      {tab === 'planning' && <PlanningTab />}
      {tab === 'calendar' && <CalendarsTab />}
      {tab === 'terminology' && <SampleSettingsTab tab="terminology" />}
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
      {tab === 'offices' && <SampleSettingsTab tab="offices" />}
      {/* §11.9.2 the real module switches (the browser-sample plan tab is gone; the plan itself is under Subscription & usage). */}
      {tab === 'modules' && <ModulesPanel />}
    </>
  );
}
