import { useParams, useNavigate } from 'react-router';
import { FileQuestion } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui';
import { useScope } from '@/hooks';
import { ReportRunner } from '@/features/insights/ReportRunner';
import { reportById } from '@/features/insights/presets';

export default function ReportViewPage() {
  const { reportCode } = useParams();
  const navigate = useNavigate();
  const scope = useScope();
  const report = reportById(reportCode);
  if (!report) {
    return (
      <EmptyState
        icon={FileQuestion}
        title={`Report ${reportCode ?? ''} not found`}
        description="The standard catalogue contains RPT-01 to RPT-21 (core) and RPT-30 to RPT-41 (industry)."
        action={<Button onClick={() => navigate('/org/reports')}>Back to reports</Button>}
      />
    );
  }
  return (
    <ReportRunner
      key={report.id}
      report={report}
      portal="ORG"
      scopeIds={scope.scope === 'ORG' ? null : scope.employeeIds}
      breadcrumbs={[{ label: 'Reports & analytics', to: '/org/reports' }, { label: report.category }, { label: report.id }]}
    />
  );
}
