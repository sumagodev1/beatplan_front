import { useMemo } from 'react';
import { MapPin } from 'lucide-react';
import { useScope, useTerm } from '@/hooks';
import { PageHeader } from '@/components/ui';
import { LiveTrackingView } from '@/features/ops/LiveTrackingView';

export default function TrackingPage() {
  const { employeeIds } = useScope();
  const term = useTerm();
  const ids = useMemo(() => new Set(employeeIds), [employeeIds]);
  return (
    <>
      <PageHeader
        icon={MapPin}
        title="Live tracking"
        description={`Where your field ${term.employees.toLowerCase()} are right now, how fresh each location is, their day timeline and geofence alerts. Tracking runs only between check-in and check-out.`}
      />
      <LiveTrackingView employeeIds={ids} />
    </>
  );
}
