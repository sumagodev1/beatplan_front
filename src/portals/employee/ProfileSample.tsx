/**
 * My profile on the browser's sample data (mock mode only): the person, devices and app versions, position and leave
 * balances of the local sample workspace, and preferences saved into it. Loaded through sampleOnly() from Profile.tsx,
 * so live mode never loads this module or the sample store (review of eeab479).
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { BellOff, MapPinned, Network, Save, Smartphone } from 'lucide-react';
import { managerChain, pathOf, primaryNodeOf } from '@/lib/hierarchy';
import { fmtDate, relativeTime } from '@/lib/time';
import { humanize } from '@/lib/format';
import { mutateWs } from '@/store/workspaces';
import { usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { t, type MessageKey } from '@/i18n';
import { useMe, useTerm, useWorkspace } from '@/hooks';
import { Avatar, Badge, Button, DataTable, EmptyState, Field, Input, KeyValue, Panel, Select, StatusBadge, Switch } from '@/components/ui';
import { NodePath, RoleChips } from '@/components/domain/Common';
import { LANGUAGES } from '@/features/org-admin/EmployeeFormDialog';
import { versionState } from '@/features/org-admin/deviceActions';
import type { ChannelKey } from '@/types';

export type SamplePart = 'person' | 'devices' | 'hierarchy' | 'preferences' | 'leave';

export default function SampleProfilePart({ part }: { part: SamplePart }) {
  if (part === 'person') return <SamplePerson />;
  if (part === 'devices') return <SampleDevices />;
  if (part === 'hierarchy') return <SampleHierarchy />;
  if (part === 'preferences') return <Preferences />;
  return <SampleLeave />;
}

function SamplePerson() {
  const ws = useWorkspace();
  const me = useMe();
  const shift = ws.shifts.find((s) => s.id === me.shiftId);
  return (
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
          { label: t('profile.field.mobile'), value: me.mobile },
          { label: t('profile.field.email'), value: <span className="break-all">{me.email}</span> },
          { label: t('profile.field.department'), value: me.department },
          { label: t('profile.field.grade'), value: me.grade },
          { label: t('profile.field.workMode'), value: humanize(me.workMode) },
          { label: t('profile.field.city'), value: me.city },
          { label: t('profile.field.shift'), value: shift ? `${shift.name} (${shift.start}–${shift.end})` : '—' },
          { label: t('profile.field.joined'), value: fmtDate(me.joinedOn) },
          { label: t('profile.field.status'), value: <StatusBadge status={me.status} /> },
        ]}
      />
      <p className="mt-3 text-xs text-ink-3">{t('profile.managedByAdmin')}</p>
    </Panel>
  );
}

function SampleDevices() {
  const ws = useWorkspace();
  const me = useMe();
  const versions = usePlatform((s) => s.appVersions);
  const devices = ws.devices.filter((d) => d.employeeId === me.id);
  return (
    <Panel title={t('profile.devices.title')} description={t('profile.devices.description')} bodyClassName="p-0">
      <DataTable
        rows={devices}
        rowKey={(d) => d.id}
        dense
        emptyTitle={t('profile.devices.empty')}
        emptyDescription={t('profile.devices.emptyHint')}
        columns={[
          {
            key: 'name',
            header: t('profile.devices.col.device'),
            sortValue: (d) => d.deviceName,
            cell: (d) => (
              <span className="flex items-center gap-2">
                <Smartphone size={15} className="shrink-0 text-ink-4" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {d.deviceName}
                    {d.isPrimary && <span className="ml-1.5 text-[11px] font-normal text-brand-700">{t('profile.devices.primary')}</span>}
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
            header: t('profile.devices.col.app'),
            sortValue: (d) => d.appVersion,
            cell: (d) => {
              const v = versionState(d, versions);
              return (
                <span className="text-[13px]">
                  <span className="tabular">{d.appVersion}</span>
                  {v === 'BELOW_MIN' && (
                    <Badge tone="red" className="ml-1.5">
                      {t('profile.devices.updateRequired')}
                    </Badge>
                  )}
                  {v === 'UPDATE_AVAILABLE' && <span className="ml-1.5 text-[11px] text-ink-3">{t('profile.devices.updateAvailable')}</span>}
                </span>
              );
            },
          },
          { key: 'seen', header: t('profile.devices.col.lastSeen'), hideBelow: 'sm', sortValue: (d) => d.lastSeenAt, cell: (d) => relativeTime(d.lastSeenAt) },
          { key: 'bio', header: t('profile.devices.col.biometric'), hideBelow: 'md', cell: (d) => (d.biometricEnabled ? t('profile.on') : t('profile.off')) },
          { key: 'status', header: t('profile.field.status'), cell: (d) => <StatusBadge status={d.status} /> },
        ]}
      />
    </Panel>
  );
}

function SampleHierarchy() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const node = primaryNodeOf(ws, me.id);
  const chain = useMemo(() => managerChain(ws, me.id), [ws, me.id]);
  return (
    <Panel title={t('profile.hierarchy.title')} bodyClassName="space-y-3 p-4">
      <div className="flex items-start gap-2">
        <Network size={15} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
        {node ? <NodePath ws={ws} nodeId={node.id} /> : <span className="text-[13px] text-ink-3">{t('profile.hierarchy.notPlaced')}</span>}
      </div>
      <div>
        <div className="mb-1.5 text-xs font-medium text-ink-2">{t('profile.hierarchy.chain')}</div>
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
          <p className="text-[13px] text-ink-3">{t('profile.hierarchy.noManager')}</p>
        )}
      </div>
      <div>
        <div className="mb-1.5 text-xs font-medium text-ink-2">{t('profile.hierarchy.territories', { territory: term.territory })}</div>
        {me.territoryNodeIds.length ? (
          <ul className="space-y-1">
            {me.territoryNodeIds.map((id) => (
              <li key={id} className="flex items-start gap-2 text-xs text-ink-2">
                <MapPinned size={13} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
                {pathOf(ws, id)
                  .map((n) => n.name)
                  .join(' › ') || id}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-ink-3">{t('profile.hierarchy.noTerritory', { territory: term.territory })}</p>
        )}
      </div>
    </Panel>
  );
}

function SampleLeave() {
  const ws = useWorkspace();
  const me = useMe();
  return (
    <Panel title={t('profile.leave.title')} description={t('profile.leave.description')} bodyClassName="p-0">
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
        <EmptyState title={t('profile.leave.none')} compact />
      )}
    </Panel>
  );
}

const CHANNEL_KEYS: Record<ChannelKey, MessageKey> = {
  inApp: 'profile.notify.inApp',
  push: 'profile.notify.push',
  email: 'profile.notify.email',
  sms: 'profile.notify.sms',
  whatsapp: 'profile.notify.whatsapp',
};

function Preferences() {
  const ws = useWorkspace();
  const me = useMe();
  const [language, setLanguage] = useState(me.language);
  const [qh, setQh] = useState(me.quietHours);
  const languageId = useId();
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
    if (ok) toast.success(t('profile.prefs.saved'), qh.enabled ? t('profile.prefs.savedQuiet', { start: qh.start, end: qh.end }) : undefined);
  };

  return (
    <Panel
      title={t('profile.prefs.title')}
      actions={
        <Button size="sm" variant="primary" icon={Save} disabled={!dirty || invalid} onClick={save}>
          {t('profile.prefs.save')}
        </Button>
      }
      bodyClassName="space-y-4 p-4"
    >
      <Field label={t('profile.prefs.language')} htmlFor={languageId} hint={t('profile.prefs.languageHint')}>
        <Select id={languageId} value={language} onChange={setLanguage} options={languages.map((l) => ({ value: l, label: LANGUAGES[l] ?? l }))} />
      </Field>
      <div className="space-y-2">
        <Switch checked={qh.enabled} onChange={(v) => setQh({ ...qh, enabled: v })} label={t('profile.prefs.quiet')} description={t('profile.prefs.quietHint')} />
        {qh.enabled && (
          <div className="flex items-center gap-2 pl-11">
            <Input type="time" inputSize="sm" value={qh.start} onChange={(e) => setQh({ ...qh, start: e.target.value })} aria-label={t('profile.prefs.quietStart')} className="w-28" />
            <span className="text-xs text-ink-3">{t('profile.prefs.to')}</span>
            <Input type="time" inputSize="sm" value={qh.end} onChange={(e) => setQh({ ...qh, end: e.target.value })} aria-label={t('profile.prefs.quietEnd')} className="w-28" invalid={invalid} />
          </div>
        )}
        {invalid && <p className="pl-11 text-xs text-red-600">{t('profile.prefs.quietInvalid')}</p>}
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-2">
          <BellOff size={13} aria-hidden /> {t('profile.prefs.types')}
        </div>
        <p className="mb-2 text-xs text-ink-3">{t('profile.prefs.typesHint')}</p>
        <ul tabIndex={0} aria-label={t('profile.prefs.types')} className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {events.map((ev) => (
            <li key={ev.key} className="px-3 py-1.5">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{ev.name}</span>
                {ev.mandatory && <Badge tone="amber">{t('profile.prefs.always')}</Badge>}
              </div>
              <div className="text-[11px] text-ink-3">
                {(Object.keys(CHANNEL_KEYS) as ChannelKey[])
                  .filter((c) => ev.channels[c])
                  .map((c) => t(CHANNEL_KEYS[c]))
                  .join(' · ') || t('profile.off')}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
