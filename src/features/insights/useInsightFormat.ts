/**
 * Phase 11 W1: dates of the insights building blocks in the organization's date format, time format and time zone
 * (OrgSettings, or `/auth/me` formats for everybody else), and its week start (ISO weekday, 1 = Monday).
 */
import { tenantAuth } from '@/auth';
import { useOrgFormat } from '@/features/orgcore/ui';

export function useInsightFormat() {
  const f = useOrgFormat();
  const weekStart = tenantAuth.use((x) => x.user?.tenant.formats?.weekStart ?? 1);
  return { date: f.date, dateTime: f.dateTime, currency: f.currency, weekStart };
}
