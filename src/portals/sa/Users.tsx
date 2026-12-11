import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Ban, Check, ExternalLink, Mail, MoreHorizontal, RotateCcw, ShieldCheck, ShieldOff, UserCog, UserPlus, Users } from 'lucide-react';
import type { PlatformRole, PlatformUser, Workspace } from '@/types';
import { cn, uid } from '@/lib/utils';
import { fmtDate, nowISO, relativeTime } from '@/lib/time';
import { fmtNumber } from '@/lib/format';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { switchTenant } from '@/hooks';
import { confirm, toast } from '@/store/toast';
import { Avatar, Badge, Button, Callout, Card, CardHeader, DataTable, Dialog, Field, IconButton, Input, Menu, PageHeader, Panel, SearchInput, Select, SimulatedBadge, StatCard, StatusBadge, Tabs, type Column } from '@/components/ui';

const ROLES: { role: PlatformRole; description: string }[] = [
  { role: 'Platform Owner', description: 'Full control including platform team and system settings.' },
  { role: 'Platform Admin', description: 'Tenants, lifecycle, quotas, plans, blueprints, banners and app versions.' },
  { role: 'Support Engineer', description: 'Time-boxed, read-only support sessions into tenants.' },
  { role: 'Billing Manager', description: 'Subscriptions, invoices and payments.' },
  { role: 'Blueprint Designer', description: 'Industry Blueprint Studio only.' },
  { role: 'Read-only Auditor', description: 'Read access to audit logs and settings; no changes.' },
];

/** Reference matrix of what each platform role may do in this portal. */
const CAPS: { label: string; roles: PlatformRole[] }[] = [
  { label: 'Tenants & lifecycle', roles: ['Platform Owner', 'Platform Admin'] },
  { label: 'Quotas & limits', roles: ['Platform Owner', 'Platform Admin'] },
  { label: 'Subscriptions & invoices', roles: ['Platform Owner', 'Platform Admin', 'Billing Manager'] },
  { label: 'Blueprint Studio', roles: ['Platform Owner', 'Platform Admin', 'Blueprint Designer'] },
  { label: 'Support sessions', roles: ['Platform Owner', 'Platform Admin', 'Support Engineer'] },
  { label: 'Banners & app versions', roles: ['Platform Owner', 'Platform Admin'] },
  { label: 'System settings', roles: ['Platform Owner'] },
  { label: 'Platform team', roles: ['Platform Owner'] },
  { label: 'Audit logs (read)', roles: ['Platform Owner', 'Platform Admin', 'Read-only Auditor', 'Billing Manager', 'Support Engineer', 'Blueprint Designer'] },
];

type TabKey = 'team' | 'directory';

export default function UsersPage() {
  const [sp, setSp] = useSearchParams();
  const tab: TabKey = sp.get('tab') === 'directory' ? 'directory' : 'team';
  const users = usePlatform((s) => s.platformUsers);
  return (
    <>
      <PageHeader title="Global user management" icon={Users} description="The Sumago platform team, and a cross-tenant directory of organization users for support and compliance." />
      <Tabs<TabKey>
        className="mb-4"
        value={tab}
        onChange={(k) =>
          setSp(
            (p) => {
              p.set('tab', k);
              return p;
            },
            { replace: true },
          )
        }
        items={[
          { key: 'team', label: 'Platform team', count: users.length, icon: ShieldCheck },
          { key: 'directory', label: 'Tenant user directory', icon: Users },
        ]}
      />
      {tab === 'team' ? <TeamTab /> : <DirectoryTab />}
    </>
  );
}

/* ------------------------------ Platform team ------------------------------ */
function TeamTab() {
  const users = usePlatform((s) => s.platformUsers);
  const mfaRequired = usePlatform((s) => s.settings.security.platformMfaRequired);
  const me = useSession((s) => s.platformUserId);
  const [q, setQ] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleFor, setRoleFor] = useState<PlatformUser | null>(null);

  const owners = users.filter((u) => u.role === 'Platform Owner' && u.status === 'ACTIVE');
  const active = users.filter((u) => u.status === 'ACTIVE');
  const noMfa = active.filter((u) => !u.mfa);
  const rows = users.filter((u) => !q || `${u.name} ${u.email} ${u.role}`.toLowerCase().includes(q.toLowerCase()));

  const setStatus = async (u: PlatformUser, status: PlatformUser['status']) => {
    if (status === 'DISABLED') {
      if (u.id === me) return toast.error('You cannot disable your own account.');
      if (u.role === 'Platform Owner' && owners.length <= 1) return toast.error('At least one active Platform Owner is required.');
      if (!(await confirm({ title: `Disable ${u.name}?`, message: 'Their sessions are revoked and they can no longer sign in to the platform portal.', confirmLabel: 'Disable', tone: 'danger' }))) return;
    }
    mutatePlatform(
      (d) => void (d.platformUsers.find((x) => x.id === u.id)!.status = status),
      { module: 'Platform users', action: status === 'DISABLED' ? 'platform.user.disabled' : 'platform.user.enabled', target: u.name, before: { status: u.status }, after: { status } },
    ) && toast.success(`${u.name} ${status === 'DISABLED' ? 'disabled' : 'enabled'}`);
  };

  const toggleMfa = async (u: PlatformUser) => {
    if (u.mfa && mfaRequired) return toast.error('MFA is mandatory for platform users (System settings → Security). Reset enrolment instead.');
    mutatePlatform((d) => void (d.platformUsers.find((x) => x.id === u.id)!.mfa = !u.mfa), { module: 'Platform users', action: u.mfa ? 'platform.user.mfa_disabled' : 'platform.user.mfa_enforced', target: u.name, before: { mfa: u.mfa }, after: { mfa: !u.mfa } }) &&
      toast.success(u.mfa ? `MFA turned off for ${u.name}` : `MFA enforced for ${u.name} — enrolment prompt on next sign-in (simulated)`);
  };

  const resetMfa = (u: PlatformUser) =>
    mutatePlatform(() => {}, { module: 'Platform users', action: 'platform.user.mfa_reset', target: u.name, reason: 'Authenticator re-enrolment requested' }) && toast.info(`MFA enrolment reset for ${u.name} (simulated)`);

  const resend = (u: PlatformUser) => mutatePlatform(() => {}, { module: 'Platform users', action: 'platform.user.invite_resent', target: u.email }) && toast.success(`Invitation re-sent to ${u.email} (simulated)`);

  const columns: Column<PlatformUser>[] = [
    {
      key: 'name',
      header: 'Member',
      sortValue: (u) => u.name,
      cell: (u) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar name={u.name} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">
              {u.name} {u.id === me && <span className="text-xs font-normal text-ink-3">(you)</span>}
            </div>
            <div className="truncate text-xs text-ink-3">{u.email}</div>
          </div>
        </div>
      ),
    },
    { key: 'role', header: 'Role', sortValue: (u) => u.role, cell: (u) => <span className="whitespace-nowrap">{u.role}</span>, hideBelow: 'sm' },
    { key: 'status', header: 'Status', cell: (u) => <StatusBadge status={u.status} /> },
    {
      key: 'mfa',
      header: 'MFA',
      sortValue: (u) => (u.mfa ? 1 : 0),
      cell: (u) =>
        u.mfa ? (
          <Badge tone="green" icon={<ShieldCheck size={11} />}>
            Enrolled
          </Badge>
        ) : (
          <Badge tone={mfaRequired ? 'red' : 'amber'} icon={<ShieldOff size={11} />}>
            {mfaRequired ? 'Missing' : 'Off'}
          </Badge>
        ),
      hideBelow: 'md',
    },
    { key: 'lastLoginAt', header: 'Last sign-in', sortValue: (u) => u.lastLoginAt ?? '', cell: (u) => <span className="whitespace-nowrap text-ink-2">{u.lastLoginAt ? relativeTime(u.lastLoginAt) : '—'}</span>, hideBelow: 'md' },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (u) => (
        <Menu
          trigger={(p) => <IconButton icon={MoreHorizontal} label={`Actions for ${u.name}`} size="sm" {...p} />}
          items={[
            { label: 'Change role…', icon: UserCog, onClick: () => setRoleFor(u), disabled: u.status === 'DISABLED' },
            { label: u.mfa ? 'Turn off MFA' : 'Enforce MFA', icon: u.mfa ? ShieldOff : ShieldCheck, onClick: () => toggleMfa(u), hint: u.mfa && mfaRequired ? 'Mandatory' : undefined },
            { label: 'Reset MFA enrolment', icon: RotateCcw, onClick: () => resetMfa(u), disabled: !u.mfa },
            ...(u.status === 'INVITED' ? [{ label: 'Resend invitation', icon: Mail, onClick: () => resend(u) }] : []),
            u.status === 'DISABLED'
              ? { label: 'Enable', icon: Check, onClick: () => setStatus(u, 'ACTIVE'), divider: true }
              : { label: 'Disable', icon: Ban, danger: true, divider: true, disabled: u.id === me, hint: u.id === me ? 'You' : undefined, onClick: () => setStatus(u, 'DISABLED') },
          ]}
        />
      ),
    },
  ];

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Team members" value={users.length} />
        <StatCard label="Active" value={active.length} />
        <StatCard label="Pending invites" value={users.filter((u) => u.status === 'INVITED').length} />
        <StatCard label="MFA coverage" value={`${active.length ? Math.round(((active.length - noMfa.length) / active.length) * 100) : 0}%`} hint={mfaRequired ? 'Required by policy' : 'Optional by policy'} />
      </div>
      {mfaRequired && noMfa.length > 0 && (
        <Callout tone="warning" className="mb-4" title="MFA policy not met">
          {noMfa.map((u) => u.name).join(', ')} {noMfa.length === 1 ? 'has' : 'have'} not enrolled. They are prompted to enrol at next sign-in.
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel
          title="Platform team"
          actions={
            <div className="flex flex-wrap gap-2">
              <SearchInput value={q} onChange={setQ} placeholder="Search team" className="w-full sm:w-52" />
              <Button variant="primary" size="sm" icon={UserPlus} onClick={() => setInviteOpen(true)}>
                Invite
              </Button>
            </div>
          }
        >
          <DataTable rows={rows} columns={columns} rowKey={(u) => u.id} initialSort={{ key: 'name', dir: 'asc' }} rowClassName={(u) => (u.status === 'DISABLED' ? 'opacity-60' : undefined)} />
        </Panel>
        <Card className="self-start">
          <CardHeader title="Role capabilities" description="Reference for platform roles." />
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-ink-3">
                  <th className="py-1 pr-2 font-medium">Area</th>
                  {ROLES.map((r) => (
                    <th key={r.role} className="px-0.5 py-1 text-center font-medium" title={r.role}>
                      {r.role
                        .split(' ')
                        .map((w) => w[0])
                        .join('')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {CAPS.map((c) => (
                  <tr key={c.label}>
                    <td className="py-1.5 pr-2 text-ink-2">{c.label}</td>
                    {ROLES.map((r) => (
                      <td key={r.role} className="px-0.5 text-center">
                        {c.roles.includes(r.role) ? <Check size={13} className="inline text-emerald-600" /> : <span className="text-ink-4">·</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-3 space-y-0.5 text-[11px] text-ink-3">
            {ROLES.map((r) => (
              <li key={r.role}>
                <b className="font-medium text-ink-2">
                  {r.role
                    .split(' ')
                    .map((w) => w[0])
                    .join('')}
                </b>{' '}
                {r.role}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <InviteDialog open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <RoleDialog user={roleFor} onClose={() => setRoleFor(null)} ownersActive={owners.length} />
    </>
  );
}

function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const users = usePlatform((s) => s.platformUsers);
  const mfaRequired = usePlatform((s) => s.settings.security.platformMfaRequired);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PlatformRole>('Support Engineer');
  const [touched, setTouched] = useState(false);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const taken = users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  const errs = { name: name.trim().length < 2 ? 'Enter a name' : null, email: !emailOk ? 'Enter a valid email' : taken ? 'Already a team member' : null };
  const close = () => {
    setName('');
    setEmail('');
    setTouched(false);
    onClose();
  };
  const submit = () => {
    setTouched(true);
    if (errs.name || errs.email) return;
    const u: PlatformUser = { id: uid('pu'), name: name.trim(), email: email.trim().toLowerCase(), role, status: 'INVITED', mfa: mfaRequired, createdAt: nowISO() };
    mutatePlatform((d) => void d.platformUsers.push(u), { module: 'Platform users', action: 'platform.user.invited', target: u.email, after: { role, mfa: u.mfa } }) && (toast.success(`Invitation sent to ${u.email} (simulated)`), close());
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Invite platform team member"
      icon={UserPlus}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit}>
            Send invite
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Full name" required error={touched ? errs.name : null}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Work email" required error={touched ? errs.email : null}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@sumago.example" />
        </Field>
        <Field label="Role" hint={ROLES.find((r) => r.role === role)?.description}>
          <Select value={role} onChange={(v) => setRole(v as PlatformRole)} options={ROLES.map((r) => r.role)} />
        </Field>
        <p className="flex items-center gap-2 text-xs text-ink-3">
          <SimulatedBadge /> No email is sent. {mfaRequired ? 'MFA enrolment will be required at first sign-in.' : ''}
        </p>
      </div>
    </Dialog>
  );
}

function RoleDialog({ user, onClose, ownersActive }: { user: PlatformUser | null; onClose: () => void; ownersActive: number }) {
  const me = useSession((s) => s.platformUserId);
  const [role, setRole] = useState<PlatformRole | null>(null);
  const value = role ?? user?.role ?? 'Platform Admin';
  const demotingLastOwner = user?.role === 'Platform Owner' && value !== 'Platform Owner' && ownersActive <= 1;
  const close = () => {
    setRole(null);
    onClose();
  };
  const save = () => {
    if (!user || value === user.role) return close();
    mutatePlatform((d) => void (d.platformUsers.find((x) => x.id === user.id)!.role = value), { module: 'Platform users', action: 'platform.user.role_changed', target: user.name, before: { role: user.role }, after: { role: value } }) &&
      (toast.success(`${user.name} is now ${value}`), close());
  };
  return (
    <Dialog
      open={Boolean(user)}
      onClose={close}
      title={`Change role — ${user?.name ?? ''}`}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={demotingLastOwner || value === user?.role} onClick={save}>
            Save role
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {ROLES.map((r) => (
          <label key={r.role} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border p-2.5', value === r.role ? 'border-brand-500 bg-brand-50' : 'border-line hover:bg-slate-50')}>
            <input type="radio" className="mt-1" checked={value === r.role} onChange={() => setRole(r.role)} />
            <span>
              <span className="block text-[13px] font-medium">{r.role}</span>
              <span className="block text-xs text-ink-3">{r.description}</span>
            </span>
          </label>
        ))}
        {demotingLastOwner && (
          <Callout tone="danger">At least one active Platform Owner is required — promote someone else first.</Callout>
        )}
        {user?.id === me && value !== user.role && <Callout tone="warning">You are changing your own role; you may lose access to this page.</Callout>}
      </div>
    </Dialog>
  );
}

/* ------------------------------ Tenant user directory ------------------------------ */
interface DirRow {
  id: string;
  tenantId: string;
  tenantName: string;
  name: string;
  code: string;
  email: string;
  mobile: string;
  designation: string;
  roles: string;
  isAdmin: boolean;
  status: string;
  joinedOn: string;
}

function rowsOf(ws: Workspace, tenantId: string, tenantName: string): DirRow[] {
  const roleName = new Map(ws.roles.map((r) => [r.id, r.name]));
  return ws.employees.map((e) => ({
    id: `${tenantId}:${e.id}`,
    tenantId,
    tenantName,
    name: e.fullName,
    code: e.employeeCode,
    email: e.email,
    mobile: e.mobile,
    designation: e.designation,
    roles: e.roleIds.map((r) => roleName.get(r) ?? r).join(', '),
    isAdmin: e.roleIds.some((r) => /org admin/i.test(roleName.get(r) ?? '')),
    status: e.status,
    joinedOn: e.joinedOn,
  }));
}

function DirectoryTab() {
  const navigate = useNavigate();
  const tenants = usePlatform((s) => s.tenants);
  const live = useMemo(() => tenants.filter((t) => t.status !== 'ARCHIVED'), [tenants]);
  const [tenantId, setTenantId] = useState<string>(live[0]?.id ?? '');
  const [loadedAll, setLoadedAll] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [adminsOnly, setAdminsOnly] = useState(false);

  const rows = useMemo(() => {
    const list = tenantId === '*' ? (loadedAll ? live : []) : live.filter((t) => t.id === tenantId);
    return list.flatMap((t) => rowsOf(getWs(t.id), t.id, t.name));
  }, [tenantId, loadedAll, live]);

  const filtered = rows.filter((r) => (!status || r.status === status) && (!adminsOnly || r.isAdmin) && (!q || `${r.name} ${r.code} ${r.email} ${r.mobile} ${r.designation} ${r.tenantName}`.toLowerCase().includes(q.toLowerCase())));
  const tenant = live.find((t) => t.id === tenantId);

  const open = (r: DirRow) => {
    switchTenant(r.tenantId);
    navigate(`/org/employees/${r.id.split(':')[1]}`);
  };

  const columns: Column<DirRow>[] = [
    {
      key: 'name',
      header: 'User',
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar name={r.name} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">
              {r.name} {r.isAdmin && <Badge tone="blue">Org Admin</Badge>}
            </div>
            <div className="truncate text-xs text-ink-3">
              {r.code} · {r.designation}
            </div>
          </div>
        </div>
      ),
    },
    ...(tenantId === '*' ? [{ key: 'tenantName', header: 'Tenant', sortValue: (r: DirRow) => r.tenantName, cell: (r: DirRow) => <span className="whitespace-nowrap">{r.tenantName}</span> }] : []),
    { key: 'roles', header: 'Roles', cell: (r) => <span className="line-clamp-1 text-ink-2">{r.roles || '—'}</span>, hideBelow: 'lg' },
    { key: 'contact', header: 'Contact', sortable: false, cell: (r) => <div className="text-xs text-ink-2"><div>{r.email}</div><div className="text-ink-3">{r.mobile}</div></div>, hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
    { key: 'joinedOn', header: 'Joined', cell: (r) => <span className="whitespace-nowrap text-ink-2">{fmtDate(r.joinedOn)}</span>, hideBelow: 'xl' },
    {
      key: 'open',
      header: '',
      sortable: false,
      align: 'right',
      cell: (r) => <IconButton icon={ExternalLink} label={`Open ${r.name} in org portal`} size="sm" onClick={() => open(r)} />,
    },
  ];

  return (
    <>
      <Callout tone="info" className="mb-4">
        Organization users are managed by each tenant's Org Admin. This directory is for platform support and compliance look-ups; opening a user switches the demo into that tenant's Org Admin portal.
      </Callout>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select
          className="w-full sm:w-64"
          value={tenantId}
          onChange={(v) => {
            setTenantId(v);
            if (v !== '*') setLoadedAll(false);
          }}
          options={[{ value: '*', label: 'All tenants' }, ...live.map((t) => ({ value: t.id, label: t.name }))]}
        />
        <SearchInput value={q} onChange={setQ} placeholder="Name, code, email, mobile" className="w-full sm:w-64" />
        <Select className="w-full sm:w-36" value={status} onChange={setStatus} placeholder="Any status" options={[{ value: '', label: 'Any status' }, 'ACTIVE', 'INVITED', 'INACTIVE']} />
        <label className="flex items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" checked={adminsOnly} onChange={(e) => setAdminsOnly(e.target.checked)} /> Org Admins only
        </label>
        <span className="ml-auto text-xs text-ink-3">
          {fmtNumber(filtered.length)} of {fmtNumber(rows.length)} users
          {tenant ? ` · ${fmtNumber(tenant.usage.activeUsers)} active / ${tenant.limits.maxUsers === null ? "unlimited" : fmtNumber(tenant.limits.maxUsers)} licences` : ''}
        </span>
      </div>
      {tenantId === '*' && !loadedAll ? (
        <Card>
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="max-w-md text-[13px] text-ink-2">Searching across all {live.length} tenants loads every tenant workspace into this browser session. It can take a moment.</p>
            <Button variant="primary" onClick={() => setLoadedAll(true)}>
              Load all tenants
            </Button>
          </div>
        </Card>
      ) : (
        <Panel>
          <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort={{ key: 'name', dir: 'asc' }} emptyTitle="No users match" emptyDescription="Workspaces onboarded blank have only their invited Org Admin." />
        </Panel>
      )}
    </>
  );
}
