/** Organization → Departments & designations (OA-08, P7-S4): the department, designation and grade master lists. */
import { t } from '@/i18n';
import { MastersWorkspace } from '@/features/studio/Masters';

const LISTS = ['department', 'designation', 'grade'] as const;

export default function DepartmentsPage() {
  return <MastersWorkspace only={LISTS} title={t('p7.depts.title')} description={t('p7.depts.subtitle')} />;
}
