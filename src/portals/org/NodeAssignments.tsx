/**
 * Organization → Node assignments (PHASE5_CONTRACT §3/§8): unplaced people (no primary reporting position) to place,
 * and any person's positions and assignment history with transfer / end, on the API.
 */
import { useState } from 'react';
import { UserCog } from 'lucide-react';
import { t } from '@/i18n';
import { Card, Field, PageHeader } from '@/components/ui';
import { DeniedState } from '@/features/rbac/ui';
import { UserPicker, type PickedUser } from '@/features/rbac/UserPicker';
import { useHierarchyPerms } from '@/features/hierarchy/hooks';
import { UnplacedPanel } from '@/features/hierarchy/panels';
import { PositionInTree } from '@/features/hierarchy/PositionInTree';

export default function NodeAssignmentsPage() {
  const perms = useHierarchyPerms();
  const [person, setPerson] = useState<PickedUser | null>(null);
  if (!perms.view) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'hierarchy.node.view' } }} />;
  return (
    <>
      <PageHeader icon={UserCog} title={t('h.asgPage.title')} description={t('h.asgPage.subtitle')} />
      <div className="space-y-4">
        <UnplacedPanel />
        <Card>
          <Field label={t('h.asgPage.person')} htmlFor="asg-page-user" hint={t('h.asgPage.personHint')} className="max-w-md">
            <UserPicker id="asg-page-user" value={person} onChange={setPerson} />
          </Field>
        </Card>
        {person && <PositionInTree key={person.id} userId={person.id} userName={person.name} />}
      </div>
    </>
  );
}
