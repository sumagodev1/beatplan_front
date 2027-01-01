/**
 * Phase 11 §9 (W5): the report routes of the Org Admin (`/org/reports`, `/org/reports/view/:reportCode`) and the Manager
 * (`/mgr/reports`, `/mgr/reports/view/:reportCode`), and the saved views (`…/reports/saved/:viewId`). The server decides which reports and rows each one sees.
 */
import { useParams } from 'react-router';
import { t } from '@/i18n';
import { ReportPage } from './ReportPage';
import { ReportsCatalogue } from './ReportsCatalogue';
import { SavedViewPage } from '../builder/SavedViewPage';

const linkOf = (base: string) => (code: string) => `${base}/view/${encodeURIComponent(code)}`;
const viewLinkOf = (base: string) => (id: string) => `${base}/saved/${encodeURIComponent(id)}`;

export function OrgReportsPage() {
  return <ReportsCatalogue title={t('insights.reports.title')} description={t('insights.reports.description')} linkTo={linkOf('/org/reports')} viewLinkTo={viewLinkOf('/org/reports')} builderPath="/org/reports/builder" />;
}

export function OrgReportViewPage() {
  const { reportCode = '' } = useParams();
  return <ReportPage code={reportCode} backTo="/org/reports" backLabel={t('insights.reports.title')} exportsPath="/org/reports/exports" />;
}

export function TeamReportsPage() {
  return <ReportsCatalogue title={t('insights.reports.teamTitle')} description={t('insights.reports.description')} linkTo={linkOf('/mgr/reports')} viewLinkTo={viewLinkOf('/mgr/reports')} />;
}

export function TeamReportViewPage() {
  const { reportCode = '' } = useParams();
  return <ReportPage code={reportCode} backTo="/mgr/reports" backLabel={t('insights.reports.teamTitle')} exportsPath="/mgr/reports/exports" />;
}

export function OrgSavedViewPage() {
  const { viewId = '' } = useParams();
  return <SavedViewPage key={viewId} id={viewId} base="/org/reports" builder exportsPath="/org/reports/exports" />;
}

export function TeamSavedViewPage() {
  const { viewId = '' } = useParams();
  return <SavedViewPage key={viewId} id={viewId} base="/mgr/reports" builder={false} exportsPath="/mgr/reports/exports" />;
}
