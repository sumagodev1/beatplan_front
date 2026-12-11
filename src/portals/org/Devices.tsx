import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AlertTriangle, Ban, Cpu, Eraser, Fingerprint, MapPinOff, ShieldAlert, Smartphone } from 'lucide-react';
import type { Device } from '@/types';
import { useMe, usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { usePlatform } from '@/store/platform';
import { fmtDate, fmtDateTime, relativeTime } from '@/lib/time';
import { Badge, Button, Callout, Card, CardHeader, DataTable, Drawer, FilterBar, KeyValue, PageHeader, Panel, SearchInput, Segmented, Select, SimulatedBadge, StatCard, StatusBadge, Timeline, type Column } from '@/components/ui';
import { PersonCell } from '@/components/domain/Common';
import { revokeDevice, versionState, wipeDevice } from '@/features/org-admin/deviceActions';

export default function DevicesPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const scope = useScope();
  const versions = usePlatform((s) => s.appVersions);
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [os, setOs] = useState('');
  const [flag, setFlag] = useState<'all' | 'risk' | 'outdated'>('all');

  const canRevoke = perms.has('device.record.revoke');
  const canWipe = perms.has('device.record.wipe');
  const devices = useMemo(() => ws.devices.filter((d) => scope.employeeIds.has(d.employeeId)), [ws.devices, scope.employeeIds]);
  const empOf = (id: string) => ws.employees.find((e) => e.id === id);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return devices.filter((d) => {
      const e = empOf(d.employeeId);
      if (needle && ![e?.fullName ?? '', e?.employeeCode ?? '', d.model, d.deviceName, d.appVersion].some((s) => s.toLowerCase().includes(needle))) return false;
      if (status && d.status !== status) return false;
      if (os && d.os !== os) return false;
      if (flag === 'risk' && !(d.rooted || d.mockLocationDetected)) return false;
      if (flag === 'outdated' && versionState(d, versions) === 'OK') return false;
      return true;
    });
  }, [devices, q, status, os, flag, versions]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = devices.filter((d) => d.status === 'ACTIVE');
  const belowMin = active.filter((d) => versionState(d, versions) === 'BELOW_MIN').length;
  const updates = active.filter((d) => versionState(d, versions) === 'UPDATE_AVAILABLE').length;
  const risky = active.filter((d) => d.rooted || d.mockLocationDetected).length;
  const pending = devices.filter((d) => d.status === 'WIPE_PENDING').length;
  const pol = ws.policies.device;
  const multi = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of active) counts.set(d.employeeId, (counts.get(d.employeeId) ?? 0) + 1);
    return Array.from(counts.entries()).filter(([, n]) => n > pol.maxDevicesPerUser).length;
  }, [active, pol.maxDevicesPerUser]);

  const open = (id: string | null) => {
    if (id) params.set('id', id);
    else params.delete('id');
    setParams(params, { replace: true });
  };
  const current = openId ? ws.devices.find((d) => d.id === openId) : undefined;

  const columns: Column<Device>[] = [
    { key: 'employee', header: term.employee, cell: (d) => <PersonCell name={empOf(d.employeeId)?.fullName ?? '—'} sub={empOf(d.employeeId)?.employeeCode} />, sortValue: (d) => empOf(d.employeeId)?.fullName ?? '' },
    { key: 'model', header: 'Device', cell: (d) => (
      <span className="flex items-center gap-2">
        <Smartphone size={15} className="shrink-0 text-ink-4" />
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium">{d.model}</span>
          <span className="block truncate text-xs text-ink-3">{d.os === 'IOS' ? 'iOS' : 'Android'} · {d.osVersion}</span>
        </span>
      </span>
    ), sortValue: (d) => d.model },
    {
      key: 'appVersion',
      header: 'App version',
      cell: (d) => {
        const vs = versionState(d, versions);
        return (
          <span className="flex items-center gap-1.5">
            <span className="tabular">{d.appVersion}</span>
            {vs === 'BELOW_MIN' && <Badge tone="red">Below min</Badge>}
            {vs === 'UPDATE_AVAILABLE' && <Badge tone="amber">Update</Badge>}
          </span>
        );
      },
      sortValue: (d) => d.appVersion.split('.').map((n) => n.padStart(3, '0')).join('.'),
    },
    {
      key: 'flags',
      header: 'Integrity',
      sortable: false,
      cell: (d) =>
        d.rooted || d.mockLocationDetected ? (
          <span className="flex flex-wrap gap-1">
            {d.rooted && <Badge tone="red" icon={<ShieldAlert size={11} />}>Rooted</Badge>}
            {d.mockLocationDetected && <Badge tone="amber" icon={<MapPinOff size={11} />}>Mock GPS</Badge>}
          </span>
        ) : (
          <span className="text-xs text-ink-3">OK</span>
        ),
    },
    { key: 'biometric', header: 'Biometric', cell: (d) => (d.biometricEnabled ? <Fingerprint size={15} className="text-emerald-600" aria-label="Enabled" /> : <span className="text-ink-4">—</span>), hideBelow: 'xl', sortValue: (d) => (d.biometricEnabled ? 1 : 0) },
    { key: 'boundAt', header: 'Bound', cell: (d) => fmtDate(d.boundAt), sortValue: (d) => d.boundAt, hideBelow: 'lg' },
    { key: 'lastSeenAt', header: 'Last seen', cell: (d) => <span className="text-ink-2">{relativeTime(d.lastSeenAt)}</span>, sortValue: (d) => d.lastSeenAt, hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (d) => <StatusBadge status={d.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Devices"
        icon={Cpu}
        description="Mobile device registry — binding, app versions vs. the minimum supported version, integrity flags, revoke and remote wipe."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Active bindings" value={active.length} hint={`${devices.length} devices on record`} />
        <StatCard label="Below minimum version" value={belowMin} hint="Blocked by forced update" onClick={() => setFlag('outdated')} />
        <StatCard label="Update available" value={updates} hint={`Latest Android ${versions.find((v) => v.platform === 'ANDROID')?.latestVersion} / iOS ${versions.find((v) => v.platform === 'IOS')?.latestVersion}`} />
        <StatCard label="Integrity flags" value={risky} hint="Rooted or mock-location" onClick={() => setFlag('risk')} />
        <StatCard label="Wipes pending" value={pending} hint={multi ? `${multi} user(s) over the device limit` : 'Awaiting device check-in'} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-4">
        <Panel
          className="xl:col-span-3"
          title={`${rows.length} device${rows.length === 1 ? '' : 's'}`}
          actions={
            <FilterBar>
              <SearchInput value={q} onChange={setQ} placeholder={`${term.employee}, model, version…`} className="w-full sm:w-56" />
              <Select selectSize="sm" value={status} onChange={setStatus} placeholder="Any status" options={['ACTIVE', 'REVOKED', 'WIPE_PENDING', 'WIPED'].map((s) => ({ value: s, label: s.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) }))} className="w-36" />
              <Select selectSize="sm" value={os} onChange={setOs} placeholder="Any OS" options={[{ value: 'ANDROID', label: 'Android' }, { value: 'IOS', label: 'iOS' }]} className="w-28" />
              <Segmented size="sm" value={flag} onChange={setFlag} options={[{ key: 'all', label: 'All' }, { key: 'risk', label: 'Flagged' }, { key: 'outdated', label: 'Outdated' }]} />
            </FilterBar>
          }
        >
          <DataTable rows={rows} columns={columns} rowKey={(d) => d.id} onRowClick={(d) => open(d.id)} initialSort={{ key: 'lastSeenAt', dir: 'desc' }} emptyTitle="No devices match" rowClassName={(d) => (d.status !== 'ACTIVE' ? 'opacity-60' : undefined)} />
        </Panel>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Device-binding policy" description="Organization default" />
            <KeyValue
              cols={1}
              items={[
                { label: 'Device binding', value: pol.bindingRequired ? 'Required — one bound phone per login' : 'Not required' },
                { label: 'Devices per user', value: pol.maxDevicesPerUser },
                { label: 'Biometric unlock', value: pol.biometricUnlock ? 'Allowed' : 'Disabled' },
                { label: 'Mock location', value: ws.policies.gps.mockLocationAction === 'BLOCK' ? 'Blocked' : 'Flagged for review' },
              ]}
            />
            <Link to="/org/settings?tab=policies" className="mt-3 inline-block text-xs font-medium text-brand-700 hover:underline">
              Change in policies →
            </Link>
          </Card>
          <Callout tone="neutral" title="How actions work">
            Revoking signs the app out at next sync. Remote wipe deletes only Beatplan app data. <SimulatedBadge className="ml-1" />
          </Callout>
        </div>
      </div>

      <Drawer
        open={Boolean(current)}
        onClose={() => open(null)}
        title={current ? current.deviceName : ''}
        description={current ? `${current.model} · ${current.os === 'IOS' ? 'iOS' : 'Android'} ${current.osVersion}` : undefined}
        footer={
          current?.status === 'ACTIVE' ? (
            <>
              <Button icon={Ban} disabled={!canRevoke} title={canRevoke ? undefined : 'Requires device.record.revoke'} onClick={() => revokeDevice(ws, current, me.fullName)}>
                Revoke binding
              </Button>
              <Button variant="danger" icon={Eraser} disabled={!canWipe} title={canWipe ? undefined : 'Requires device.record.wipe'} onClick={() => wipeDevice(ws, current, me.fullName)}>
                Remote wipe
              </Button>
            </>
          ) : undefined
        }
      >
        {current && <DeviceDetail device={current} />}
      </Drawer>
    </>
  );
}

function DeviceDetail({ device: d }: { device: Device }) {
  const ws = useWorkspace();
  const term = useTerm();
  const versions = usePlatform((s) => s.appVersions);
  const emp = ws.employees.find((e) => e.id === d.employeeId);
  const vs = versionState(d, versions);
  const policy = versions.find((v) => v.platform === d.os);
  const others = ws.devices.filter((x) => x.employeeId === d.employeeId && x.id !== d.id);
  const events = (emp?.history ?? []).filter((h) => h.field === 'DEVICE');
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        {emp ? (
          <Link to={`/org/employees/${emp.id}?tab=devices`} className="hover:underline">
            <PersonCell name={emp.fullName} sub={`${emp.employeeCode} · ${emp.designation}`} />
          </Link>
        ) : (
          <span>—</span>
        )}
        <StatusBadge status={d.status} />
      </div>
      {vs === 'BELOW_MIN' && (
        <Callout tone="danger" icon={AlertTriangle} title="Below minimum supported version">
          {d.appVersion} &lt; {policy?.minSupportedVersion}. The app shows a forced-update screen and blocks work until updated.
        </Callout>
      )}
      {(d.rooted || d.mockLocationDetected) && (
        <Callout tone="warning" title="Integrity flags">
          {d.rooted && 'Rooted / jailbroken OS detected. '}
          {d.mockLocationDetected && `Mock-location provider detected — policy: ${ws.policies.gps.mockLocationAction === 'BLOCK' ? 'block punches & visits' : 'flag for manager review'}.`}
        </Callout>
      )}
      <KeyValue
        cols={2}
        items={[
          { label: 'App version', value: `${d.appVersion}${policy ? ` (latest ${policy.latestVersion}, min ${policy.minSupportedVersion})` : ''}` },
          { label: 'Primary device', value: d.isPrimary ? 'Yes' : 'No' },
          { label: 'Bound at', value: fmtDateTime(d.boundAt) },
          { label: 'Last seen', value: `${fmtDateTime(d.lastSeenAt)} (${relativeTime(d.lastSeenAt)})` },
          { label: 'Biometric unlock', value: d.biometricEnabled ? 'Enabled on device' : 'Off' },
          { label: 'Device id', value: <span className="font-mono text-xs">{d.id}</span> },
        ]}
      />
      <div>
        <h4 className="mb-2 text-[13px] font-semibold">Other devices of this {term.employee.toLowerCase()}</h4>
        {others.length === 0 ? (
          <p className="text-xs text-ink-3">None.</p>
        ) : (
          <ul className="space-y-1.5">
            {others.map((o) => (
              <li key={o.id} className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-[13px]">
                <span>
                  {o.model} <span className="text-xs text-ink-3">· {o.appVersion} · bound {fmtDate(o.boundAt)}</span>
                </span>
                <StatusBadge status={o.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h4 className="mb-2 text-[13px] font-semibold">Device events</h4>
        {events.length === 0 ? <p className="text-xs text-ink-3">No device events recorded.</p> : <Timeline items={events.map((h) => ({ id: h.id, title: `${h.from} → ${h.to}`, meta: `${fmtDateTime(h.at)} · ${h.by}` }))} />}
      </div>
    </div>
  );
}
