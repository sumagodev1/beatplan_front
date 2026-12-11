import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { BellOff, Check, ChevronDown, KeyRound, LogOut, MapPinned, Network, Save, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { PERMISSION_GROUPS } from '@/data/permissions';
import { SCOPE_META } from '@/lib/rbac';
import { managerChain, pathOf, primaryNodeOf } from '@/lib/hierarchy';
import { fmtDate, relativeTime } from '@/lib/time';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { session } from '@/store/session';
import { usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { useMe, usePerms, useTerm, useWorkspace } from '@/hooks';
import { Avatar, Badge, Button, DataTable, Dialog, EmptyState, Field, Input, KeyValue, PageHeader, Panel, Select, SimulatedBadge, StatusBadge, Switch } from '@/components/ui';
import { NodePath, RoleChips } from '@/components/domain/Common';
import { LANGUAGES } from '@/features/org-admin/EmployeeFormDialog';
import { versionState } from '@/features/org-admin/deviceActions';
import type { ChannelKey } from '@/types';

const CHANNEL_LABEL: Record<ChannelKey, string> = { inApp: 'In-app', push: 'Push', email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' };

export default function ProfilePage() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const term = useTerm();
  const navigate = useNavigate();
  const versions = usePlatform((s) => s.appVersions);
  const [pwOpen, setPwOpen] = useState(false);

  const shift = ws.shifts.find((s) => s.id === me.shiftId);
  const node = primaryNodeOf(ws, me.id);
  const chain = useMemo(() => managerChain(ws, me.id), [ws, me.id]);
  const devices = ws.devices.filter((d) => d.employeeId === me.id);

  const can = useMemo(
    () =>
      PERMISSION_GROUPS.map((g) => ({ ...g, allowed: g.perms.filter((p) => perms.has(p.key)) }))
        .filter((g) => g.allowed.length > 0),
    [perms],
  );
  const totalAllowed = can.reduce((s, g) => s + g.allowed.length, 0);

  const signOut = () => {
    session.set({ webSignedIn: false });
    toast.info('Signed out', 'Demo session ended — sign in again with your organization code.');
    navigate('/login');
  };

  return (
    <>
      <PageHeader
        title="My profile"
        icon={UserRound}
        actions={
          <>
            <Button icon={KeyRound} onClick={() => setPwOpen(true)}>
              Change password
            </Button>
            <Button variant="ghost" icon={LogOut} onClick={signOut}>
              Sign out
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Panel bodyClassName="p-4">
            <div className="mb-4 flex items-center gap-3">
              <Avatar name={me.fullName} size="lg" />
              <div className="min-w-0">
                <div className="text-lg font-semibold">{me.fullName}</div>
                <div className="text-[13px] text-ink-3">
                  {me.designation} · {me.employeeCode}
                </div>
                <div className="mt-1">
                  <RoleChips ws={ws} employee={me} max={4} />
                </div>
              </div>
            </div>
            <KeyValue
              cols={3}
              items={[
                { label: 'Mobile', value: me.mobile },
                { label: 'Email', value: <span className="break-all">{me.email}</span> },
                { label: 'Department', value: me.department },
                { label: 'Grade', value: me.grade },
                { label: 'Work mode', value: humanize(me.workMode) },
                { label: 'City', value: me.city },
                { label: 'Shift', value: shift ? `${shift.name} (${shift.start}–${shift.end})` : '—' },
                { label: 'Joined', value: fmtDate(me.joinedOn) },
                { label: 'Status', value: <StatusBadge status={me.status} /> },
              ]}
            />
            <p className="mt-3 text-xs text-ink-3">Personal details are maintained by your administrator. Contact HR to correct them.</p>
          </Panel>

          <Panel title="Roles & access" description="What your roles let you do in Beatplan" bodyClassName="space-y-4 p-4">
            <div className="flex flex-wrap items-start gap-3 rounded-lg bg-slate-50 p-3">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-brand-600" />
              <div className="min-w-0 flex-1 text-[13px]">
                <div>
                  Data scope: <span className="font-semibold">{SCOPE_META[perms.scope].label}</span>
                </div>
                <div className="text-xs text-ink-3">{SCOPE_META[perms.scope].description}. Lists, dashboards and reports only show records inside this scope.</div>
              </div>
              {perms.isOrgAdmin && <Badge tone="blue">Organization admin — full access</Badge>}
            </div>
            <div>
              <div className="mb-2 text-xs font-medium text-ink-2">
                You can do {totalAllowed} things across {can.length} areas
              </div>
              {can.length ? (
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {can.map((g) => (
                    <li key={g.key}>
                      <details className="group">
                        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] hover:bg-slate-50">
                          <span className="min-w-0 flex-1 font-medium">{g.label}</span>
                          <span className="tabular text-xs text-ink-3">
                            {g.allowed.length}/{g.perms.length}
                          </span>
                          <ChevronDown size={14} className="text-ink-4 transition-transform group-open:rotate-180" />
                        </summary>
                        <ul className="grid grid-cols-1 gap-x-4 gap-y-1 px-3 pb-2.5 sm:grid-cols-2">
                          {g.allowed.map((p) => (
                            <li key={p.key} className="flex items-start gap-1.5 text-xs text-ink-2">
                              <Check size={12} className="mt-0.5 shrink-0 text-emerald-600" />
                              {p.label}
                              {p.sensitive && <Badge tone="amber">audited</Badge>}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No permissions assigned" compact />
              )}
            </div>
          </Panel>

          <Panel title="My devices" description="Phones bound to your account for the field app" bodyClassName="p-0">
            <DataTable
              rows={devices}
              rowKey={(d) => d.id}
              dense
              emptyTitle="No device bound yet"
              emptyDescription="Your phone is bound the first time you sign in to the mobile app."
              columns={[
                {
                  key: 'name',
                  header: 'Device',
                  sortValue: (d) => d.deviceName,
                  cell: (d) => (
                    <span className="flex items-center gap-2">
                      <Smartphone size={15} className="shrink-0 text-ink-4" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {d.deviceName}
                          {d.isPrimary && <span className="ml-1.5 text-[11px] font-normal text-brand-700">Primary</span>}
                        </span>
                        <span className="block truncate text-[11px] text-ink-3">
                          {d.model} · {d.os === 'IOS' ? 'iOS' : 'Android'} {d.osVersion}
                        </span>
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'app',
                  header: 'App',
                  sortValue: (d) => d.appVersion,
                  cell: (d) => {
                    const v = versionState(d, versions);
                    return (
                      <span className="text-[13px]">
                        <span className="tabular">{d.appVersion}</span>
                        {v === 'BELOW_MIN' && <Badge tone="red" className="ml-1.5">Update required</Badge>}
                        {v === 'UPDATE_AVAILABLE' && <span className="ml-1.5 text-[11px] text-ink-3">update available</span>}
                      </span>
                    );
                  },
                },
                { key: 'seen', header: 'Last seen', hideBelow: 'sm', sortValue: (d) => d.lastSeenAt, cell: (d) => relativeTime(d.lastSeenAt) },
                { key: 'bio', header: 'Biometric', hideBelow: 'md', cell: (d) => (d.biometricEnabled ? 'On' : 'Off') },
                { key: 'status', header: 'Status', cell: (d) => <StatusBadge status={d.status} /> },
              ]}
            />
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel title="Position in the hierarchy" bodyClassName="space-y-3 p-4">
            <div className="flex items-start gap-2">
              <Network size={15} className="mt-0.5 shrink-0 text-ink-4" />
              {node ? <NodePath ws={ws} nodeId={node.id} /> : <span className="text-[13px] text-ink-3">Not placed in the reporting tree yet</span>}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-2">Reporting chain</div>
              {chain.length ? (
                <ol className="space-y-1.5">
                  {chain.map((c) => (
                    <li key={c.node.id} className="flex items-start gap-2 text-[13px]">
                      <span className="tabular mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-slate-100 text-[11px] text-ink-3">{c.distance}</span>
                      <span className="min-w-0">
                        <span className="block font-medium">{c.users.map((u) => u.fullName).join(', ')}</span>
                        <span className="block text-xs text-ink-3">{c.node.name}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-[13px] text-ink-3">No manager above you — requests route to the organization admin.</p>
              )}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-2">{term.territory} assignments</div>
              {me.territoryNodeIds.length ? (
                <ul className="space-y-1">
                  {me.territoryNodeIds.map((id) => (
                    <li key={id} className="flex items-start gap-2 text-xs text-ink-2">
                      <MapPinned size={13} className="mt-0.5 shrink-0 text-ink-4" />
                      {pathOf(ws, id)
                        .map((n) => n.name)
                        .join(' › ') || id}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-3">No {term.territory.toLowerCase()} assigned.</p>
              )}
            </div>
          </Panel>

          <Preferences />

          <Panel title="Leave balances" description="Days available this year" bodyClassName="p-0">
            {Object.keys(me.leaveBalances).length ? (
              <ul className="divide-y divide-line">
                {Object.entries(me.leaveBalances).map(([code, bal]) => {
                  const lt = ws.leaveTypes.find((t) => t.code === code);
                  return (
                    <li key={code} className="flex items-center justify-between px-4 py-2 text-[13px]">
                      <span>{lt?.name ?? code}</span>
                      <span className="tabular font-medium">
                        {bal}
                        {lt?.annualQuota ? <span className="font-normal text-ink-3"> / {lt.annualQuota}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title="No leave balances" compact />
            )}
          </Panel>
        </div>
      </div>

      <PasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />
    </>
  );
}

function Preferences() {
  const ws = useWorkspace();
  const me = useMe();
  const [language, setLanguage] = useState(me.language);
  const [qh, setQh] = useState(me.quietHours);
  useEffect(() => {
    setLanguage(me.language);
    setQh(me.quietHours);
  }, [me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const languages = ws.localization.languagesEnabled.length ? ws.localization.languagesEnabled : ['en'];
  const dirty = language !== me.language || qh.enabled !== me.quietHours.enabled || qh.start !== me.quietHours.start || qh.end !== me.quietHours.end;
  const invalid = qh.enabled && qh.start === qh.end;
  const events = ws.notificationEvents;

  const save = () => {
    const before = { language: me.language, quietHours: me.quietHours };
    const ok = mutateWs(
      (d) => {
        const e = d.employees.find((x) => x.id === me.id);
        if (!e) return;
        e.language = language;
        e.quietHours = { ...qh };
      },
      { audit: { module: 'Employees', action: 'employee.preferences_updated', target: me.fullName, before, after: { language, quietHours: qh } } },
    );
    if (ok) toast.success('Preferences saved', qh.enabled ? `Non-urgent notifications are held between ${qh.start} and ${qh.end}.` : undefined);
  };

  return (
    <Panel
      title="Notifications & language"
      actions={
        <Button size="sm" variant="primary" icon={Save} disabled={!dirty || invalid} onClick={save}>
          Save
        </Button>
      }
      bodyClassName="space-y-4 p-4"
    >
      <Field label="App language" hint="Used for the mobile app and notification templates.">
        <Select value={language} onChange={setLanguage} options={languages.map((l) => ({ value: l, label: LANGUAGES[l] ?? l }))} />
      </Field>
      <div className="space-y-2">
        <Switch checked={qh.enabled} onChange={(v) => setQh({ ...qh, enabled: v })} label="Quiet hours" description="Hold push, SMS and WhatsApp alerts during these hours. Mandatory security and approval alerts are always delivered." />
        {qh.enabled && (
          <div className="flex items-center gap-2 pl-11">
            <Input type="time" inputSize="sm" value={qh.start} onChange={(e) => setQh({ ...qh, start: e.target.value })} aria-label="Quiet hours start" className="w-28" />
            <span className="text-xs text-ink-3">to</span>
            <Input type="time" inputSize="sm" value={qh.end} onChange={(e) => setQh({ ...qh, end: e.target.value })} aria-label="Quiet hours end" className="w-28" invalid={invalid} />
          </div>
        )}
        {invalid && <p className="pl-11 text-xs text-red-600">Start and end must differ.</p>}
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-2">
          <BellOff size={13} /> Notification types
        </div>
        <p className="mb-2 text-xs text-ink-3">Channels are set by your organization. Items marked “Always” ignore quiet hours.</p>
        <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {events.map((ev) => (
            <li key={ev.key} className="px-3 py-1.5">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{ev.name}</span>
                {ev.mandatory && <Badge tone="amber">Always</Badge>}
              </div>
              <div className="text-[11px] text-ink-3">
                {(Object.keys(CHANNEL_LABEL) as ChannelKey[])
                  .filter((c) => ev.channels[c])
                  .map((c) => CHANNEL_LABEL[c])
                  .join(' · ') || 'Off'}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

function PasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  useEffect(() => {
    if (open) {
      setCur('');
      setNext('');
      setConfirm('');
    }
  }, [open]);
  const strongEnough = next.length >= 8 && /\d/.test(next) && /[A-Za-z]/.test(next);
  const errNext = next && !strongEnough ? 'At least 8 characters with letters and numbers' : null;
  const errConfirm = confirm && confirm !== next ? 'Passwords do not match' : null;
  const valid = cur.length > 0 && strongEnough && confirm === next && next !== cur;

  const submit = () => {
    const ok = mutateWs(() => {}, { audit: { module: 'Authentication', action: 'auth.password_changed', target: me.fullName, after: { simulated: true } } });
    if (!ok) return;
    toast.success('Password changed (simulated)', 'No credentials are stored in this demo — sign-in stays OTP / org-code based.');
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          Change password <SimulatedBadge />
        </span>
      }
      description="Applies to web sign-in. Mobile sign-in can also use OTP and biometric unlock."
      icon={KeyRound}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={submit}>
            Change password
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Current password" required>
          <Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="New password" required error={errNext} hint={!errNext ? 'At least 8 characters, letters and numbers' : undefined}>
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} invalid={!!errNext} />
        </Field>
        <Field label="Confirm new password" required error={errConfirm}>
          <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!errConfirm} />
        </Field>
        {next && cur && next === cur && <p className={cn('text-xs text-amber-700')}>The new password must differ from the current one.</p>}
      </div>
    </Dialog>
  );
}
