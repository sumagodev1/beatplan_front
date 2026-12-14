import type { AppVersionPolicy, Device, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { nowISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { cmpVersion } from './employeeOps';

export function versionState(d: Device, policies: AppVersionPolicy[]): 'OK' | 'UPDATE_AVAILABLE' | 'BELOW_MIN' {
  const p = policies.find((x) => x.platform === d.os);
  if (!p) return 'OK';
  if (cmpVersion(d.appVersion, p.minSupportedVersion) < 0) return 'BELOW_MIN';
  if (cmpVersion(d.appVersion, p.latestVersion) < 0) return 'UPDATE_AVAILABLE';
  return 'OK';
}

function empName(ws: Workspace, id: string) {
  return ws.employees.find((e) => e.id === id)?.fullName ?? 'Employee';
}

export async function revokeDevice(ws: Workspace, dev: Device, actor: string) {
  const reason = await confirmWithReason({
    title: `Revoke ${dev.deviceName}?`,
    message: `${empName(ws, dev.employeeId)} is signed out of this phone at its next sync and must bind a new device (subject to the device-binding policy).`,
    confirmLabel: 'Revoke binding',
    tone: 'danger',
    requireReason: 'Reason',
  });
  if (!reason) return;
  const ok = mutateWs(
    (d) => {
      const x = d.devices.find((y) => y.id === dev.id);
      if (!x) throw new Error('Device not found');
      x.status = 'REVOKED';
      x.isPrimary = false;
      const e = d.employees.find((y) => y.id === dev.employeeId);
      e?.history.unshift({ id: uid('hist'), at: nowISO(), field: 'DEVICE', from: `${dev.model} (active)`, to: 'Revoked', by: actor });
    },
    { audit: { module: 'Devices', action: 'device.revoked', target: `${empName(ws, dev.employeeId)} — ${dev.model}`, before: { status: dev.status }, after: { status: 'REVOKED' }, reason } },
  );
  if (ok) toast.success('Device binding revoked', 'The employee can register a new device.');
}

export async function wipeDevice(ws: Workspace, dev: Device, actor: string) {
  const reason = await confirmWithReason({
    title: `Remote wipe ${dev.deviceName}?`,
    message: 'Deletes Beatplan app data (offline queue, cached forms, photos) from the phone the next time it connects. Personal data on the phone is not touched. Unsynced records on the device are lost.',
    confirmLabel: 'Queue remote wipe',
    tone: 'danger',
    requireReason: 'Reason (e.g. lost phone)',
  });
  if (!reason) return;
  const ok = mutateWs(
    (d) => {
      const x = d.devices.find((y) => y.id === dev.id);
      if (!x) throw new Error('Device not found');
      x.status = 'REVOKED';
      x.wipeRequested = true;
      x.isPrimary = false;
      const e = d.employees.find((y) => y.id === dev.employeeId);
      e?.history.unshift({ id: uid('hist'), at: nowISO(), field: 'DEVICE', from: dev.model, to: 'Remote wipe queued', by: actor });
    },
    { audit: { module: 'Devices', action: 'device.wipe_requested', target: `${empName(ws, dev.employeeId)} — ${dev.model}`, before: { status: dev.status }, after: { status: 'REVOKED', wipeRequested: true }, reason } },
  );
  if (!ok) return;
  toast.info('Remote wipe queued (simulated)', 'The phone will confirm the wipe when it next checks in.');
  // Simulate the device acknowledging the wipe command a few seconds later.
  setTimeout(() => {
    const done = mutateWs(
      (d) => {
        const x = d.devices.find((y) => y.id === dev.id);
        if (x && x.wipeRequested) {
          x.wipeRequested = false;
          x.wipedAt = nowISO();
          x.lastSeenAt = nowISO();
        }
      },
      { quiet: true, actor: { id: 'system', name: 'Device agent (simulated)', type: 'SYSTEM', deviceId: dev.id }, audit: { module: 'Devices', action: 'device.wiped', target: `${empName(ws, dev.employeeId)} — ${dev.model}`, after: { wipedAt: 'now' } } },
    );
    if (done) toast.success('Device wiped (simulated)', `${dev.deviceName} confirmed the remote wipe.`);
  }, 5000);
}
