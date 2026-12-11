import { Construction } from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/ui';

/** Placeholder used while a screen is being built. */
export function PageStub({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState icon={Construction} title="Screen under construction" description="This screen is part of the plan and is being implemented." />
    </>
  );
}
