/** OA-18 Calendars, shifts and holidays as their own page (navigation `org-calendars`, PHASE7_CONTRACT §11.1). */
import { CalendarDays } from 'lucide-react';
import { t } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { CalendarsTab } from './SettingsTabs';

export default function CalendarsPage() {
  return (
    <>
      <PageHeader icon={CalendarDays} title={t('p7.nav.calendars')} description={t('p7.cal.subtitle')} breadcrumbs={[{ label: t('p7.nav.settings'), to: '/org/settings' }, { label: t('p7.nav.calendars') }]} />
      <CalendarsTab />
    </>
  );
}
