import { useMemo } from 'react';
import { MapPin } from 'lucide-react';
import { useMe, useScope } from '@/hooks';
import { PageHeader } from '@/components/ui';
import { LiveTrackingView } from '@/features/ops/LiveTrackingView';

export default function TeamLocationPage() {
  const { employeeIds } = useScope();
  const me = useMe();
  const team = useMemo(() => new Set([...employeeIds].filter((id) => id !== me.id)), [employeeIds, me.id]);
  return (
    <>
      <PageHeader icon={MapPin} title="Team location" description="Live position of your team, location history and geofence alerts — limited to the people in your reporting subtree." />
      <LiveTrackingView employeeIds={team} />
    </>
  );
}
