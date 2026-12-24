import { useMemo, useState } from 'react';
import { t } from '@/i18n';
import { Bell, Clock, Lock, Moon, PenLine, Plus, Save, Send, Settings2, Smartphone, Trash2, Zap } from 'lucide-react';
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  Dialog,
  Field,
  Input,
  NumberInput,
  Panel,
  Radio,
  SearchInput,
  Select,
  SimulatedBadge,
  StatusBadge,
  Switch,
  type Column,
} from '@/components/ui';
import { usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { fmtDateTime, hhmm, nowISO, relativeTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import type { ChannelConfig, Employee } from '@/types';
import { CHANNEL_META, DEFAULT_PUSH_SETTINGS, getPushSettings, inQuietWindow, localeLabel, quietDurationLabel, setPushSettings, type PushSettings } from './meta';

const CHANNEL_PERM = 'notify.channel.manage';
const NEED = `Requires ${CHANNEL_PERM}`;

/* =================================================================== Channels */
export function ChannelsTab() {
  const ws = useWorkspace();
  const perms = usePerms();
  const can = perms.has(CHANNEL_PERM);
  const [editing, setEditing] = useState<ChannelConfig | null>(null);

  const usage = (k: ChannelConfig['key']) => ws.notificationEvents.filter((e) => e.channels[k]).length;

  const toggle = (c: ChannelConfig, v: boolean) =>
    mutateWs(
      (d) => {
        const x = d.channels.find((y) => y.key === c.key);
        if (!x) throw new Error('Channel not found.');
        x.enabled = v;
      },
      { audit: { module: 'Notifications', action: v ? 'channel.enabled' : 'channel.disabled', target: c.label, before: { enabled: c.enabled }, after: { enabled: v } } },
    );

  const test = (c: ChannelConfig) => {
    const configured = c.sender.trim() && c.sender.trim() !== '—' && c.provider.trim();
    const ok = mutateWs(
      (d) => {
        const x = d.channels.find((y) => y.key === c.key);
        if (!x) throw new Error('Channel not found.');
        x.lastTestAt = nowISO();
        x.status = configured ? 'CONNECTED' : 'NOT_CONFIGURED';
      },
      { audit: { module: 'Notifications', action: 'channel.test_sent', target: c.label, after: { result: configured ? 'ok' : 'not configured' } } },
    );
    if (!ok) return;
    if (configured) toast.success(`Test ${CHANNEL_META[c.key].short} queued (simulated)`, `No message left this browser — the ${c.key === 'push' ? 'FCM/APNs' : 'provider'} adapter is simulated.`);
    else toast.warning(`${CHANNEL_META[c.key].short} is not configured`, 'Set a provider and sender ID first.');
  };

  return (
    <div className="space-y-4">
      <Callout tone="info" title="Pluggable delivery adapters">
        Push uses Firebase Cloud Messaging (Android) and Apple Push Notification service (iOS). Email, SMS and WhatsApp go through pluggable adapters — the PRD leaves the vendor to be selected, so provider names here are placeholders. Credentials live in the platform secret vault, not in this demo.
      </Callout>
      {!can && <Callout tone="warning">Channel settings are read-only for you · {NEED}.</Callout>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
              <Bell size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">In-app</span>
                <StatusBadge status="ACTIVE" label="Built in" />
              </div>
              <div className="text-xs text-ink-3">Notification center in the web portals and the mobile app. Always on.</div>
            </div>
            <Switch checked onChange={() => undefined} disabled label={<span className="sr-only">Always on</span>} />
          </div>
          <div className="text-xs text-ink-3">Used by {ws.notificationEvents.filter((e) => e.channels.inApp || e.mandatory).length} of {ws.notificationEvents.length} events</div>
        </Card>
        {ws.channels.map((c) => {
          const meta = CHANNEL_META[c.key];
          const Icon = meta.icon;
          return (
            <Card key={c.key} className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', c.enabled ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-ink-4')}>
                  <Icon size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{c.label}</span>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="text-xs text-ink-3">{meta.hint}</div>
                </div>
                <span title={can ? undefined : NEED}>
                  <Switch checked={c.enabled} onChange={(v) => toggle(c, v)} disabled={!can} label={<span className="sr-only">Enabled</span>} />
                </span>
              </div>
              <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-ink-3">Provider</dt>
                <dd className="min-w-0 text-ink-2">
                  {c.provider}
                  {/vendor to be selected/i.test(c.provider) && (
                    <Badge tone="amber" className="ml-1">
                      Vendor TBD
                    </Badge>
                  )}
                </dd>
                <dt className="text-ink-3">Sender</dt>
                <dd className="truncate font-mono text-ink-2">{c.sender}</dd>
                <dt className="text-ink-3">Last test</dt>
                <dd className="text-ink-2">{c.lastTestAt ? `${relativeTime(c.lastTestAt)} · ${fmtDateTime(c.lastTestAt)}` : 'Never'}</dd>
                <dt className="text-ink-3">Used by</dt>
                <dd className="text-ink-2">
                  {usage(c.key)} of {ws.notificationEvents.length} events
                </dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                <Button size="sm" icon={Settings2} onClick={() => setEditing(c)} disabled={!can} title={can ? undefined : NEED}>
                  Configure
                </Button>
                <Button size="sm" variant="ghost" icon={Send} onClick={() => test(c)} disabled={!can || !c.enabled} title={!can ? NEED : !c.enabled ? 'Enable the channel first' : undefined}>
                  Send test
                </Button>
                <SimulatedBadge className="ml-auto self-center" />
              </div>
            </Card>
          );
        })}
      </div>
      {editing && <ChannelDialog channel={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ChannelDialog({ channel, onClose }: { channel: ChannelConfig; onClose: () => void }) {
  const [provider, setProvider] = useState(channel.provider);
  const [sender, setSender] = useState(channel.sender === '—' ? '' : channel.sender);
  const [credential, setCredential] = useState('');
  const isPush = channel.key === 'push';
  const senderLabel = channel.key === 'email' ? 'From address' : channel.key === 'sms' ? 'Sender ID (DLT header)' : channel.key === 'whatsapp' ? 'Business phone number' : 'App display name';
  const senderErr =
    !sender.trim() ? 'Required' : channel.key === 'email' && !/^[^\s@]+@[^\s@]+$/.test(sender.trim()) ? 'Enter a valid email address' : channel.key === 'sms' && !/^[A-Z]{6}$/.test(sender.trim()) ? 'DLT headers are exactly 6 capital letters' : channel.key === 'whatsapp' && !/^\+?\d[\d\s-]{7,}$/.test(sender.trim()) ? 'Enter a phone number with country code' : null;

  const save = () => {
    if (senderErr || !provider.trim()) return;
    const ok = mutateWs(
      (d) => {
        const x = d.channels.find((y) => y.key === channel.key);
        if (!x) throw new Error('Channel not found.');
        x.provider = provider.trim();
        x.sender = sender.trim();
        if (x.status === 'NOT_CONFIGURED') x.status = 'CONNECTED';
      },
      { audit: { module: 'Notifications', action: 'channel.configured', target: channel.label, before: { provider: channel.provider, sender: channel.sender }, after: { provider: provider.trim(), sender: sender.trim(), credential: credential ? 'updated (masked)' : 'unchanged' } } },
    );
    if (ok) {
      toast.success(`${CHANNEL_META[channel.key].short} settings saved`, 'Connection is simulated — no provider was contacted.');
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Configure ${channel.label}`}
      icon={Settings2}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Save} onClick={save} disabled={!!senderErr || !provider.trim()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Provider / adapter" required hint={isPush ? 'FCM for Android, APNs for iOS.' : 'Vendor to be selected — enter the adapter you plan to use.'}>
          <Input value={provider} onChange={(e) => setProvider(e.target.value)} />
        </Field>
        <Field label={senderLabel} required error={sender ? senderErr : null}>
          <Input value={sender} onChange={(e) => setSender(channel.key === 'sms' ? e.target.value.toUpperCase() : e.target.value)} placeholder={channel.key === 'sms' ? 'BEATPL' : channel.key === 'email' ? 'no-reply@yourcompany.com' : ''} />
        </Field>
        <Field label={isPush ? 'Service account / .p8 key' : 'API key / token'} hint="Write-only. Stored in the secret vault on a real deployment; this demo keeps nothing.">
          <Input type="password" value={credential} onChange={(e) => setCredential(e.target.value)} placeholder="••••••••••••" autoComplete="off" />
        </Field>
        <p className="flex items-center gap-1.5 text-xs text-ink-3">
          <SimulatedBadge /> Saving does not contact any provider.
        </p>
      </div>
    </Dialog>
  );
}

/* =================================================================== Push settings */
export function PushSettingsTab() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const perms = usePerms();
  const can = perms.has(CHANNEL_PERM);
  const saved = getPushSettings(ws);
  const [s, setS] = useState<PushSettings>(saved);
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);
  const set = <K extends keyof PushSettings>(k: K, v: PushSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const push = ws.channels.find((c) => c.key === 'push');

  const save = () => {
    if (s.ttlHours < 1 || s.ttlHours > 672) return toast.error('TTL must be between 1 hour and 28 days');
    const ok = mutateWs((d) => setPushSettings(d, s), { audit: { module: 'Notifications', action: 'push.settings_updated', target: 'Push delivery settings', before: saved, after: s } });
    if (ok) toast.success('Push settings saved');
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
      <Panel
        title="Push delivery"
        description="Applies to FCM (Android) and APNs (iOS) for every event that has push turned on."
        bodyClassName="p-4"
        actions={push && <StatusBadge status={push.enabled ? push.status : 'DISABLED'} />}
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setS(DEFAULT_PUSH_SETTINGS)} disabled={!can}>
              Restore defaults
            </Button>
            <Button size="sm" onClick={() => setS(saved)} disabled={!dirty}>
              Discard
            </Button>
            <Button size="sm" variant="primary" icon={Save} onClick={save} disabled={!can || !dirty} title={can ? undefined : NEED}>
              Save
            </Button>
          </div>
        }
      >
        <fieldset disabled={!can} className="space-y-5" title={can ? undefined : NEED}>
          <div>
            <div className="mb-2 text-sm font-medium">Delivery priority</div>
            <div className="space-y-2">
              <Radio name="prio" checked={s.priority === 'HIGH_FOR_MANDATORY'} onChange={() => set('priority', 'HIGH_FOR_MANDATORY')} label="High for mandatory and high-priority alerts, normal otherwise" description="Recommended — saves battery while waking the device for security and approval alerts." />
              <Radio name="prio" checked={s.priority === 'ALWAYS_HIGH'} onChange={() => set('priority', 'ALWAYS_HIGH')} label="Always high priority" description="May be throttled by Android if overused." />
              <Radio name="prio" checked={s.priority === 'NORMAL'} onChange={() => set('priority', 'NORMAL')} label="Always normal priority" description="Mandatory alerts are still sent high priority." />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Switch checked={s.collapseSimilar} onChange={(v) => set('collapseSimilar', v)} label="Collapse similar notifications" description="Several alerts of the same event replace each other on the lock screen." />
              {s.collapseSimilar && (
                <Field label="Collapse window" className="mt-2">
                  <NumberInput value={s.collapseWindowMin} onChange={(v) => set('collapseWindowMin', v ?? 15)} min={1} max={240} unit="min" />
                </Field>
              )}
            </div>
            <Field label="Time to live (TTL)" hint="Undelivered pushes expire after this; the in-app copy remains.">
              <NumberInput value={s.ttlHours} onChange={(v) => set('ttlHours', v ?? 24)} min={1} max={672} unit="hours" />
            </Field>
          </div>
          <div>
            <div className="mb-2 text-sm font-medium">During a recipient's quiet hours</div>
            <div className="space-y-2">
              <Radio name="quiet" checked={s.quietBehaviour === 'HOLD'} onChange={() => set('quietBehaviour', 'HOLD')} label="Hold and deliver when quiet hours end" />
              <Radio name="quiet" checked={s.quietBehaviour === 'SILENT'} onChange={() => set('quietBehaviour', 'SILENT')} label="Deliver silently (no sound or vibration)" />
              <Radio name="quiet" checked={s.quietBehaviour === 'DIGEST'} onChange={() => set('quietBehaviour', 'DIGEST')} label="Roll into a single morning digest" />
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-3">
              <Lock size={12} /> Mandatory alerts always deliver immediately with sound.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Switch checked={s.sound} onChange={(v) => set('sound', v)} label="Sound" />
            <Switch checked={s.badgeCount} onChange={(v) => set('badgeCount', v)} label="App icon badge count" />
            <Switch checked={s.dataOnlySync} onChange={(v) => set('dataOnlySync', v)} label="Silent data push for sync" description="Config updates, forced-update and remote-wipe commands." />
          </div>
        </fieldset>
      </Panel>
      <div className="space-y-4">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-semibold">How it will look</span>
            <SimulatedBadge label="Preview" />
          </div>
          <div className="space-y-2 rounded-2xl bg-slate-800 p-3">
            {[
              { title: 'Mock location detected', body: 'A mock-location provider was detected on Redmi Note 13.', high: true },
              { title: 'New task assigned', body: '“Collect pending payment”, due 12 Dec, 6:00 PM.', high: false },
              ...(s.collapseSimilar ? [] : [{ title: 'New task assigned', body: '“Shelf audit — Shree Ganesh Traders”, due today.', high: false }]),
            ].map((n, i) => (
              <div key={i} className="rounded-xl bg-white/95 p-2.5">
                <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
                  <span className="flex h-4 w-4 items-center justify-center rounded bg-brand-600 text-white">
                    <Smartphone size={10} />
                  </span>
                  {tenant.branding.appName || 'Beatplan'} · now
                  {(n.high || s.priority === 'ALWAYS_HIGH') && <Zap size={11} className="ml-auto text-amber-500" aria-label="High priority" />}
                </div>
                <div className="text-[13px] font-semibold">{n.title}</div>
                <div className="text-xs text-ink-2">{n.body}</div>
              </div>
            ))}
            {s.collapseSimilar && <div className="text-center text-[11px] text-slate-300">+1 more “New task assigned” collapsed</div>}
          </div>
        </Card>
        <Card>
          <div className="mb-2 text-sm font-semibold">Summary</div>
          <ul className="space-y-1.5 text-xs text-ink-2">
            <li>Priority: {s.priority === 'HIGH_FOR_MANDATORY' ? 'high for critical alerts only' : s.priority === 'ALWAYS_HIGH' ? 'always high' : 'normal (critical alerts high)'}</li>
            <li>Collapse: {s.collapseSimilar ? `same event within ${s.collapseWindowMin} min` : 'off'}</li>
            <li>Expiry: {s.ttlHours} h</li>
            <li>Quiet hours: {s.quietBehaviour === 'HOLD' ? 'held until the window ends' : s.quietBehaviour === 'SILENT' ? 'silent delivery' : 'morning digest'}</li>
            <li>Silent sync pushes: {s.dataOnlySync ? 'on' : 'off'}</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

/* =================================================================== Quiet hours */
function QuietBar({ start, end, marker }: { start: string; end: string; marker?: string }) {
  const toPct = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return ((h * 60 + m) / 1440) * 100;
  };
  const s = toPct(start);
  const e = toPct(end);
  const segs = s < e ? [[s, e]] : [[s, 100], [0, e]];
  return (
    <div>
      <div className="relative h-3 overflow-hidden rounded-full bg-slate-100">
        {segs.map(([a, b], i) => (
          <div key={i} className="absolute inset-y-0 bg-indigo-300" style={{ left: `${a}%`, width: `${b - a}%` }} />
        ))}
        {marker && <div className="absolute inset-y-0 w-0.5 bg-red-500" style={{ left: `${toPct(marker)}%` }} title={`Now ${marker}`} />}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-4">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>24:00</span>
      </div>
    </div>
  );
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function QuietHoursTab() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const can = perms.has(CHANNEL_PERM);
  const pol = ws.policies.notification;
  const [start, setStart] = useState(pol.quietHoursStart);
  const [end, setEnd] = useState(pol.quietHoursEnd);
  const [digest, setDigest] = useState(pol.dailyDigestEmail);
  const [simTime, setSimTime] = useState(hhmm(nowISO()));
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<{ emp: Employee | null } | null>(null);
  const push = getPushSettings(ws);
  const dirty = start !== pol.quietHoursStart || end !== pol.quietHoursEnd || digest !== pol.dailyDigestEmail;
  const valid = TIME_RE.test(start) && TIME_RE.test(end) && start !== end;
  const mandatory = ws.notificationEvents.filter((e) => e.mandatory);

  const saveOrg = () => {
    if (!valid) return toast.error('Enter a valid quiet-hours window', 'Start and end must be different HH:mm times.');
    const ok = mutateWs(
      (d) => {
        d.policies.notification = { quietHoursStart: start, quietHoursEnd: end, dailyDigestEmail: digest };
      },
      {
        audit: { module: 'Notifications', action: 'policy.updated', target: 'Organization quiet hours', before: pol, after: { quietHoursStart: start, quietHoursEnd: end, dailyDigestEmail: digest } },
        config: { area: 'POLICIES', summary: `Quiet hours set to ${start}–${end}` },
      },
    );
    if (ok) toast.success('Organization quiet hours saved', 'Recorded as a new configuration version.');
  };

  const overrides = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ws.employees.filter((e) => e.status !== 'INACTIVE' && e.quietHours.enabled && (!s || `${e.fullName} ${e.employeeCode} ${e.designation}`.toLowerCase().includes(s)));
  }, [ws.employees, q]);

  const removeOverride = async (e: Employee) => {
    const yes = await confirm({ title: `Remove ${e.fullName}'s personal quiet hours?`, message: 'They will follow the organization default again.', confirmLabel: 'Remove override' });
    if (!yes) return;
    mutateWs(
      (d) => {
        const x = d.employees.find((y) => y.id === e.id);
        if (x) x.quietHours.enabled = false;
      },
      { audit: { module: 'Notifications', action: 'quiet_hours.override_removed', target: e.fullName, before: e.quietHours, after: { enabled: false } } },
    );
  };

  const cols: Column<Employee>[] = [
    {
      key: 'name',
      header: 'Employee',
      sortValue: (e) => e.fullName,
      cell: (e) => (
        <div className="min-w-0">
          <div className="font-medium">{e.fullName}</div>
          <div className="text-xs text-ink-3">
            {e.employeeCode} · {e.designation}
          </div>
        </div>
      ),
    },
    { key: 'win', header: 'Personal window', sortValue: (e) => e.quietHours.start, cell: (e) => <span className="font-mono text-xs">{e.quietHours.start}–{e.quietHours.end}</span> },
    { key: 'dur', header: 'Duration', hideBelow: 'md', sortable: false, cell: (e) => <span className="text-xs text-ink-3">{quietDurationLabel(e.quietHours.start, e.quietHours.end)}</span> },
    { key: 'lang', header: 'Language', hideBelow: 'lg', sortValue: (e) => e.language, cell: (e) => <span className="text-xs">{localeLabel(e.language)}</span> },
    {
      key: 'now',
      header: `At ${simTime}`,
      hideBelow: 'sm',
      sortable: false,
      cell: (e) => (inQuietWindow(simTime, e.quietHours.start, e.quietHours.end) ? <Badge tone="violet" icon={<Moon size={10} />}>Quiet</Badge> : <Badge tone="green">Active</Badge>),
    },
    {
      key: 'act',
      header: '',
      align: 'right',
      sortable: false,
      cell: (e) => (
        <div className="flex justify-end gap-0.5">
          <Button size="xs" variant="ghost" icon={PenLine} onClick={() => setEdit({ emp: e })} disabled={!can} title={can ? 'Edit' : NEED}>
            <span className="sr-only sm:not-sr-only">Edit</span>
          </Button>
          <Button size="xs" variant="ghost" icon={Trash2} onClick={() => removeOverride(e)} disabled={!can} title={can ? 'Remove override' : NEED}>
            <span className="sr-only">Remove</span>
          </Button>
        </div>
      ),
    },
  ];

  const orgQuietAtSim = inQuietWindow(simTime, pol.quietHoursStart, pol.quietHoursEnd);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel
          title="Organization default"
          description="Applies to every user without personal quiet hours. Stored with the organization policies (versioned)."
          bodyClassName="p-4"
          footer={
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={() => { setStart(pol.quietHoursStart); setEnd(pol.quietHoursEnd); setDigest(pol.dailyDigestEmail); }} disabled={!dirty}>
                Discard
              </Button>
              <Button size="sm" variant="primary" icon={Save} onClick={saveOrg} disabled={!can || !dirty || !valid} title={can ? undefined : NEED}>
                Save default
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quiet from" error={TIME_RE.test(start) ? null : 'HH:mm'}>
                <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} disabled={!can} />
              </Field>
              <Field label="Quiet until" error={TIME_RE.test(end) ? null : 'HH:mm'}>
                <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} disabled={!can} />
              </Field>
            </div>
            {valid ? (
              <>
                <QuietBar start={start} end={end} marker={simTime} />
                <p className="text-xs text-ink-3">
                  {quietDurationLabel(start, end)} of quiet time · push {push.quietBehaviour === 'HOLD' ? 'is held until it ends' : push.quietBehaviour === 'SILENT' ? 'is delivered silently' : 'is rolled into a morning digest'} (change in Push settings).
                </p>
              </>
            ) : (
              <p className="text-xs text-red-600">Start and end must be different valid times.</p>
            )}
            <Switch checked={digest} onChange={setDigest} disabled={!can} label="Daily digest email" description="One email each morning summarizing alerts that were held overnight." />
          </div>
        </Panel>

        <Panel title="Who bypasses quiet hours" description="Mandatory security and approval alerts always deliver immediately." bodyClassName="p-4">
          <ul className="space-y-1.5">
            {mandatory.map((e) => (
              <li key={e.key} className="flex items-center gap-2 text-sm">
                <Lock size={13} className="shrink-0 text-amber-600" />
                <span className="min-w-0 flex-1 truncate">{term.t(e.name)}</span>
                <Badge>{e.module}</Badge>
              </li>
            ))}
          </ul>
          <div className="mt-4 rounded-lg border border-line bg-slate-50 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Clock size={14} className="text-ink-3" />
              <span className="text-sm font-medium">Try a time</span>
              <Input type="time" inputSize="sm" value={simTime} onChange={(e) => setSimTime(e.target.value || '00:00')} className="w-28" />
            </div>
            <ul className="space-y-1 text-xs">
              <li className="flex items-start gap-2">
                <Badge tone={orgQuietAtSim ? 'violet' : 'green'}>{orgQuietAtSim ? 'Quiet' : 'Active'}</Badge>
                <span className="text-ink-2">
                  Normal alert (e.g. Task assigned) for an org-default user →{' '}
                  {orgQuietAtSim ? (push.quietBehaviour === 'HOLD' ? `push held until ${pol.quietHoursEnd}` : push.quietBehaviour === 'SILENT' ? 'silent push' : 'added to digest') : 'push delivered now'}; in-app delivered.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Badge tone="amber">Mandatory</Badge>
                <span className="text-ink-2">Mock location detected → delivered immediately with sound.</span>
              </li>
            </ul>
          </div>
        </Panel>
      </div>

      <Panel
        title="Personal overrides"
        description={`${overrides.length} user${overrides.length === 1 ? '' : 's'} have their own quiet hours (set from the mobile profile or by an admin).`}
        actions={
          <Button size="sm" icon={Plus} onClick={() => setEdit({ emp: null })} disabled={!can} title={can ? undefined : NEED}>
            Add override
          </Button>
        }
        bodyClassName="p-0"
      >
        <div className="border-b border-line p-3">
          <SearchInput value={q} onChange={setQ} placeholder={t('p10.term.searchPeople')} className="w-full sm:w-64" />
        </div>
        <DataTable rows={overrides} columns={cols} rowKey={(e) => e.id} pageSize={10} emptyTitle="No personal overrides" />
      </Panel>
      {edit && <QuietOverrideDialog emp={edit.emp} onClose={() => setEdit(null)} />}
    </div>
  );
}

function QuietOverrideDialog({ emp, onClose }: { emp: Employee | null; onClose: () => void }) {
  const ws = useWorkspace();
  const pol = ws.policies.notification;
  const [empId, setEmpId] = useState(emp?.id ?? '');
  const target = ws.employees.find((e) => e.id === empId);
  const [start, setStart] = useState(emp?.quietHours.start ?? pol.quietHoursStart);
  const [end, setEnd] = useState(emp?.quietHours.end ?? pol.quietHoursEnd);
  const valid = !!target && TIME_RE.test(start) && TIME_RE.test(end) && start !== end;
  const candidates = ws.employees.filter((e) => e.status !== 'INACTIVE' && (!e.quietHours.enabled || e.id === emp?.id));

  const save = () => {
    if (!valid || !target) return;
    const ok = mutateWs(
      (d) => {
        const x = d.employees.find((y) => y.id === target.id);
        if (!x) throw new Error('Employee not found.');
        x.quietHours = { enabled: true, start, end };
      },
      { audit: { module: 'Notifications', action: emp ? 'quiet_hours.override_updated' : 'quiet_hours.override_added', target: target.fullName, before: target.quietHours, after: { enabled: true, start, end } } },
    );
    if (ok) {
      toast.success(`Quiet hours saved for ${target.fullName}`);
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={emp ? `Quiet hours · ${emp.fullName}` : 'Add personal quiet hours'}
      icon={Moon}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={Save} onClick={save} disabled={!valid}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!emp && (
          <Field label="Employee" required>
            <Select value={empId} onChange={setEmpId} placeholder="Select an employee…" options={candidates.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.employeeCode}` }))} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quiet from">
            <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Quiet until">
            <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        {TIME_RE.test(start) && TIME_RE.test(end) && start !== end && <QuietBar start={start} end={end} />}
        <p className="text-xs text-ink-3">Organization default is {pol.quietHoursStart}–{pol.quietHoursEnd}. Mandatory alerts still bypass personal quiet hours.</p>
      </div>
    </Dialog>
  );
}
