import { useParams } from 'react-router';
import { useTerm } from '@/hooks';
import { BeatPlanWorkspace } from '@/features/field/BeatPlanWorkspace';

export default function BeatPlanEditorPage() {
  const { planId = '' } = useParams();
  const term = useTerm();
  return <BeatPlanWorkspace planId={planId} mode="ORG" basePath={(id) => `/org/beat-plans/${id}`} breadcrumbs={[{ label: term.beatPlans, to: '/org/beat-plans' }, { label: 'Plan' }]} />;
}
