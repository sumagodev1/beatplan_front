/* Employee profile: identity, roles & scope, hierarchy position, device binding, language, quiet hours, biometrics, lock and sign-out. */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { BellOff, Fingerprint, Globe, Lock, LogOut, ShieldCheck, Smartphone } from 'lucide-react';
import { SCOPE_META } from '@/lib/rbac';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { Avatar, Badge } from '@/components/ui';
import { NodePath } from '@/components/domain/Common';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { mobileActor } from '../actions';
import { mobile, useMobile } from '../store';
import { deviceOf, useMobileCtx } from '../lib';
import { KV, MButton, MCard, MField, MHeader, MInput, MList, MScreen, MSection, MSelect, MSwitchRow, Sheet } from '../ui';

const LANG_LABEL: Record<string, string> = { en: 'English', hi: 'हिन्दी (Hindi)', mr: 'मराठी (Marathi)', ta: 'தமிழ் (Tamil)', te: 'తెలుగు (Telugu)', kn: 'ಕನ್ನಡ (Kannada)', gu: 'ગુજરાતી (Gujarati)', bn: 'বাংলা (Bengali)' };

export function ProfileScreen() {
  const { ws, me, perms, policy } = useMobileCtx();
  const navigate = useNavigate();
  const st = useMobile();
  const [out, setOut] = useState(false);
  const dev = deviceOf(ws, me.id);
  const roles = ws.roles.filter((r) => me.roleIds.includes(r.id));
  const terr = ws.nodes.filter((n) => me.territoryNodeIds.includes(n.id));
  const pending = st.queue.filter((q) => q.status !== 'SYNCED').length;
  const actor = mobileActor(ws, me.id);
  const langs = ws.localization.languagesEnabled.length ? ws.localization.languagesEnabled : ['en'];

  const update = (patch: { language?: string; quietHours?: typeof me.quietHours }, what: string) => {
    if (st.offline) return toast.warning('Needs a connection', 'Preferences sync when you are online.');
    const ok = mutateWs(
      (d) => {
        const e = d.employees.find((x) => x.id === me.id);
        if (!e) return;
        if (patch.language) e.language = patch.language;
        if (patch.quietHours) e.quietHours = patch.quietHours;
      },
      { actor, audit: { module: 'Profile (mobile)', action: 'profile.preferences_updated', target: me.fullName, before: { language: me.language, quietHours: me.quietHours }, after: patch } },
    );
    if (ok) toast.success(`${what} updated`);
  };

  const setBiometric = (on: boolean) => {
    mobile.set({ biometricEnabled: on, biometricAsked: true });
    if (dev && !st.offline) mutateWs((d) => { const x = d.devices.find((y) => y.id === dev.id); if (x) x.biometricEnabled = on; }, { actor, audit: { module: 'Devices (mobile)', action: on ? 'device.biometric_enabled' : 'device.biometric_disabled', target: dev.deviceName } });
    toast.success(on ? 'Biometric unlock enabled' : 'Biometric unlock turned off');
  };

  const signOut = () => {
    mobile.signOut();
    setOut(false);
    navigate('/m', { replace: true });
  };

  return (
    <MScreen header={<MHeader title="Profile" back />}>
      <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-4">
        <Avatar name={me.fullName} size="lg" />
        <div className="min-w-0">
          <div className="truncate text-[17px] font-semibold">{me.fullName}</div>
          <div className="truncate text-[13px] text-ink-3">
            {me.designation} · {me.employeeCode}
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {roles.map((r) => (
              <Badge key={r.id} tone="blue">
                {r.name}
              </Badge>
            ))}
          </div>
        </div>
      </div>

      <MSection title="Work details">
        <MCard>
          <KV label="Mobile" value={me.mobile} />
          <KV label="Email" value={me.email} />
          <KV label="Department" value={me.department} />
          <KV label="Grade" value={me.grade} />
          <KV label="Data scope" value={roles.map((r) => SCOPE_META[r.dataScope].label).filter((v, i, a) => a.indexOf(v) === i).join(', ')} />
          <KV label="Territory" value={terr.map((t) => t.name).join(', ') || '—'} />
          <KV label="Joined" value={fmtDate(me.joinedOn)} />
          <div className="border-t border-line pt-2 text-[12.5px] text-ink-3">
            Reporting position
            <NodePath ws={ws} nodeId={me.orgNodeId} className="mt-1 text-[12.5px]" />
          </div>
        </MCard>
      </MSection>

      <MSection title="This device">
        <MCard>
          {dev ? (
            <>
              <div className="mb-1 flex items-center gap-2 text-[14px] font-semibold">
                <Smartphone size={17} /> {dev.model}
                {dev.isPrimary && <Badge tone="green">primary</Badge>}
              </div>
              <KV label="OS" value={`${dev.os === 'IOS' ? 'iOS' : 'Android'} ${dev.osVersion}`} />
              <KV label="App version" value={st.installedVersion ?? dev.appVersion} />
              <KV label="Bound on" value={fmtDateTime(dev.boundAt)} />
              <KV label="Security" value={dev.rooted ? <Badge tone="red">rooted</Badge> : <span className="inline-flex items-center gap-1 text-emerald-700"><ShieldCheck size={14} /> OK</span>} />
              <p className="mt-1 text-[12px] text-ink-3">
                {policy.device.bindingRequired ? `Your account is bound to ${policy.device.maxDevicesPerUser} device(s). Ask your admin to release this device before switching phones.` : 'Device binding is not enforced for your organization.'}
              </p>
            </>
          ) : (
            <p className="text-[13.5px] text-ink-3">No device bound.</p>
          )}
        </MCard>
      </MSection>

      <MSection title="Preferences">
        <MList>
          <div className="px-4 py-3">
            <MField label={<span className="inline-flex items-center gap-1.5"><Globe size={15} /> App language</span>} hint="Notification templates use your language when a translation exists.">
              <MSelect value={me.language} onChange={(e) => update({ language: e.target.value }, 'Language')} options={langs.map((l) => ({ value: l, label: LANG_LABEL[l] ?? l }))} />
            </MField>
          </div>
          <MSwitchRow icon={BellOff} checked={me.quietHours.enabled} onChange={(enabled) => update({ quietHours: { ...me.quietHours, enabled } }, 'Quiet hours')} label="Quiet hours" description="Mute non-mandatory push notifications. Approval & security alerts still arrive." />
          {me.quietHours.enabled && (
            <div className="grid grid-cols-2 gap-2 px-4 py-3">
              <MField label="From">
                <MInput type="time" value={me.quietHours.start} onChange={(e) => update({ quietHours: { ...me.quietHours, start: e.target.value } }, 'Quiet hours')} />
              </MField>
              <MField label="To">
                <MInput type="time" value={me.quietHours.end} onChange={(e) => update({ quietHours: { ...me.quietHours, end: e.target.value } }, 'Quiet hours')} />
              </MField>
            </div>
          )}
          <MSwitchRow icon={Fingerprint} checked={st.biometricEnabled} disabled={!policy.device.biometricUnlock} onChange={setBiometric} label="Biometric unlock" description={policy.device.biometricUnlock ? 'Fingerprint / Face ID (simulated). PIN fallback.' : 'Disabled by your organization'} />
        </MList>
      </MSection>

      <MSection title="Session" className="pb-6">
        <div className="space-y-2">
          <MButton variant="secondary" icon={Lock} onClick={() => mobile.set({ locked: true })} disabled={!st.biometricEnabled}>
            Lock app now
          </MButton>
          <MButton variant="danger" icon={LogOut} onClick={() => setOut(true)}>
            Sign out
          </MButton>
          {!perms.has('portal.mobile.access') && <p className="text-[12.5px] text-red-700">Your role no longer has mobile access.</p>}
        </div>
      </MSection>

      <Sheet
        open={out}
        onClose={() => setOut(false)}
        title="Sign out?"
        footer={
          <div className="grid grid-cols-2 gap-2">
            <MButton variant="secondary" onClick={() => setOut(false)}>
              Cancel
            </MButton>
            <MButton variant="danger" onClick={signOut}>
              Sign out
            </MButton>
          </div>
        }
      >
        {pending > 0 ? (
          <div className="rounded-xl bg-amber-50 px-3 py-2.5 text-[13.5px] text-amber-900">
            You have <b>{pending}</b> change(s) that are not synced yet. They stay on this device and sync after you sign in again.
          </div>
        ) : (
          <p className="text-[14px] text-ink-2">You will need your organization code and an OTP to sign in again.</p>
        )}
      </Sheet>
    </MScreen>
  );
}
