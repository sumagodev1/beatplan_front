/**
 * The organization settings tabs that still work on the browser's sample data only (mock mode): the sample company
 * profile, terminology and office locations. Loaded through sampleOnly() from Settings.tsx, so live mode never loads
 * this module or the sample store (the live tabs are on the API: organization profile, localisation, planning,
 * calendars, policies, effective policy, modules; terminology is edited in Studio).
 */
import { usePerms, useTenant, useWorkspace, useWriteBlock } from '@/hooks';
import { saveBlock } from '@/features/org-admin/settings/common';
import { TerminologyTab } from '@/features/org-admin/settings/TerminologyTab';
import { ProfileTab } from '@/features/org-admin/settings/ProfileTabs';
import { OfficesTab } from '@/features/org-admin/settings/OfficesTab';

export default function SampleSettingsTab({ tab }: { tab: 'profile' | 'terminology' | 'offices' }) {
  const ws = useWorkspace();
  const tenant = useTenant();
  const perms = usePerms();
  const writeBlock = useWriteBlock();
  const profileBlock = saveBlock('org.profile.manage', perms.has('org.profile.manage'), writeBlock);
  const termBlock = saveBlock('org.terminology.manage', perms.has('org.terminology.manage'), writeBlock);
  // Remount drafts when the tenant changes so a draft never leaks across workspaces.
  const k = ws.tenantId;
  if (tab === 'profile') return <ProfileTab key={k} ws={ws} tenant={tenant} block={profileBlock} />;
  if (tab === 'terminology') return <TerminologyTab key={k} ws={ws} tenant={tenant} block={termBlock} />;
  return <OfficesTab key={k} ws={ws} block={profileBlock} />;
}
