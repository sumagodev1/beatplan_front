import { useMemo, useState } from 'react';
import { AlertTriangle, Copy, Info, Megaphone, MoreHorizontal, OctagonAlert, Pencil, Plus, Power, Square, Trash2, X } from 'lucide-react';
import type { MaintenanceBanner } from '@/types';
import { cn, uid } from '@/lib/utils';
import { addMinutes, fmtDateTime, nowISO, relativeTime } from '@/lib/time';
import { mutatePlatform, platformActor, usePlatform } from '@/store/platform';
import { confirm, toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, Dialog, EmptyState, Field, IconButton, Input, Menu, MultiSelect, PageHeader, Panel, Radio, Segmented, StatCard, Switch, Textarea } from '@/components/ui';

type Derived = 'LIVE' | 'SCHEDULED' | 'ENDED' | 'INACTIVE';
const DERIVED_META: Record<Derived, { label: string; tone: 'green' | 'blue' | 'neutral' | 'amber' }> = {
  LIVE: { label: 'Live', tone: 'green' },
  SCHEDULED: { label: 'Scheduled', tone: 'blue' },
  ENDED: { label: 'Ended', tone: 'neutral' },
  INACTIVE: { label: 'Inactive', tone: 'amber' },
};
const SEV = {
  INFO: { icon: Info, cls: 'border-sky-200 bg-sky-50 text-sky-900', tone: 'sky' as const },
  WARNING: { icon: AlertTriangle, cls: 'border-amber-200 bg-amber-50 text-amber-900', tone: 'amber' as const },
  CRITICAL: { icon: OctagonAlert, cls: 'border-red-200 bg-red-50 text-red-900', tone: 'red' as const },
};

function derive(b: MaintenanceBanner, now = nowISO()): Derived {
  if (b.endsAt < now) return 'ENDED';
  if (!b.active) return 'INACTIVE';
  return b.startsAt > now ? 'SCHEDULED' : 'LIVE';
}

/** ISO ⇄ value for <input type="datetime-local"> (local time). */
const toLocal = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : '');

export default function BannersPage() {
  const banners = usePlatform((s) => s.banners);
  const tenants = usePlatform((s) => s.tenants);
  const [edit, setEdit] = useState<{ banner: MaintenanceBanner; isNew: boolean } | null>(null);
  const [filter, setFilter] = useState<'ALL' | Derived>('ALL');
  const now = nowISO();
  const withStatus = useMemo(() => banners.map((b) => ({ b, s: derive(b, now) })).sort((x, y) => y.b.startsAt.localeCompare(x.b.startsAt)), [banners, now]);
  const count = (s: Derived) => withStatus.filter((x) => x.s === s).length;
  const list = withStatus.filter((x) => filter === 'ALL' || x.s === filter);
  const tenantName = (id: string) => tenants.find((t) => t.id === id)?.name ?? id;

  const blank = (): MaintenanceBanner => ({
    id: uid('ban'),
    title: '',
    message: '',
    severity: 'INFO',
    audience: 'ALL',
    tenantIds: [],
    channels: ['WEB', 'MOBILE'],
    startsAt: nowISO(),
    endsAt: addMinutes(nowISO(), 24 * 60),
    active: true,
    dismissible: true,
    createdBy: platformActor().name.replace(/ \(.*\)$/, ''),
    createdAt: nowISO(),
  });

  const toggle = (b: MaintenanceBanner) =>
    mutatePlatform((d) => void (d.banners.find((x) => x.id === b.id)!.active = !b.active), { module: 'Banners', action: b.active ? 'banner.deactivated' : 'banner.activated', target: b.title, before: { active: b.active }, after: { active: !b.active } }) &&
    toast.success(b.active ? 'Banner deactivated' : 'Banner activated');

  const endNow = (b: MaintenanceBanner) => {
    const t = nowISO();
    mutatePlatform((d) => void (d.banners.find((x) => x.id === b.id)!.endsAt = t), { module: 'Banners', action: 'banner.ended', target: b.title, before: { endsAt: b.endsAt }, after: { endsAt: t } }) && toast.success('Banner ended');
  };

  const remove = async (b: MaintenanceBanner) => {
    if (!(await confirm({ title: `Delete “${b.title}”?`, message: 'The banner is removed. Its history remains in the audit log.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    mutatePlatform((d) => void (d.banners = d.banners.filter((x) => x.id !== b.id)), { module: 'Banners', action: 'banner.deleted', target: b.title, before: { severity: b.severity, startsAt: b.startsAt, endsAt: b.endsAt } }) && toast.success('Banner deleted');
  };

  return (
    <>
      <PageHeader
        title="Maintenance banners"
        icon={Megaphone}
        description="Announcements shown across tenant web portals and the mobile app — planned maintenance, incidents and notices."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEdit({ banner: blank(), isNew: true })}>
            New banner
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(['LIVE', 'SCHEDULED', 'INACTIVE', 'ENDED'] as Derived[]).map((s) => (
          <StatCard key={s} label={DERIVED_META[s].label} value={count(s)} onClick={() => setFilter(filter === s ? 'ALL' : s)} className={cn(filter === s && 'ring-2 ring-brand-500')} />
        ))}
      </div>
      <Panel
        title={filter === 'ALL' ? 'All banners' : `${DERIVED_META[filter].label} banners`}
        actions={
          <Segmented<'ALL' | Derived>
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[{ key: 'ALL', label: 'All' }, ...(['LIVE', 'SCHEDULED', 'INACTIVE', 'ENDED'] as Derived[]).map((s) => ({ key: s, label: DERIVED_META[s].label }))]}
          />
        }
      >
        {list.length === 0 ? (
          <EmptyState compact icon={Megaphone} title="No banners here" description="Create one to announce maintenance or an incident." />
        ) : (
          <ul className="divide-y divide-line">
            {list.map(({ b, s }) => {
              const S = SEV[b.severity];
              return (
                <li key={b.id} className="flex items-start gap-3 px-4 py-3">
                  <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border', S.cls)}>
                    <S.icon size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{b.title}</span>
                      <Badge tone={DERIVED_META[s].tone} dot>
                        {DERIVED_META[s].label}
                      </Badge>
                      <Badge tone={S.tone}>{b.severity.toLowerCase()}</Badge>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2">{b.message}</p>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-3">
                      <span>
                        {fmtDateTime(b.startsAt)} – {fmtDateTime(b.endsAt)}
                      </span>
                      <span>{b.audience === 'ALL' ? 'All tenants' : `${b.tenantIds.length} tenant(s): ${b.tenantIds.slice(0, 2).map(tenantName).join(', ')}${b.tenantIds.length > 2 ? '…' : ''}`}</span>
                      <span>{b.channels.map((c) => (c === 'WEB' ? 'Web' : 'Mobile')).join(' + ')}</span>
                      <span>{b.dismissible ? 'Dismissible' : 'Not dismissible'}</span>
                      <span>
                        by {b.createdBy} · {relativeTime(b.createdAt)}
                      </span>
                    </div>
                  </div>
                  <Menu
                    trigger={(p) => <IconButton icon={MoreHorizontal} label={`Actions for ${b.title}`} size="sm" {...p} />}
                    items={[
                      { label: 'Edit', icon: Pencil, onClick: () => setEdit({ banner: structuredClone(b), isNew: false }) },
                      { label: 'Duplicate', icon: Copy, onClick: () => setEdit({ banner: { ...structuredClone(b), id: uid('ban'), title: `${b.title} (copy)`, startsAt: nowISO(), endsAt: addMinutes(nowISO(), 24 * 60), active: true, createdAt: nowISO() }, isNew: true }) },
                      { label: b.active ? 'Deactivate' : 'Activate', icon: Power, onClick: () => toggle(b), disabled: s === 'ENDED', hint: s === 'ENDED' ? 'Ended' : undefined },
                      { label: 'End now', icon: Square, onClick: () => endNow(b), disabled: s !== 'LIVE' },
                      { label: 'Delete', icon: Trash2, danger: true, divider: true, onClick: () => remove(b) },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {edit && <BannerDialog key={edit.banner.id} initial={edit.banner} isNew={edit.isNew} onClose={() => setEdit(null)} />}
    </>
  );
}

function BannerDialog({ initial, isNew, onClose }: { initial: MaintenanceBanner; isNew: boolean; onClose: () => void }) {
  const tenants = usePlatform((s) => s.tenants);
  const [b, setB] = useState<MaintenanceBanner>(initial);
  const [touched, setTouched] = useState(false);
  const set = (p: Partial<MaintenanceBanner>) => setB((x) => ({ ...x, ...p }));
  const errs: Record<string, string | null> = {
    title: !b.title.trim() ? 'Required' : null,
    message: !b.message.trim() ? 'Required' : b.message.length > 240 ? 'Max 240 characters' : null,
    window: !b.startsAt || !b.endsAt ? 'Start and end are required' : b.endsAt <= b.startsAt ? 'End must be after start' : null,
    audience: b.audience === 'SELECTED' && b.tenantIds.length === 0 ? 'Pick at least one tenant' : null,
    channels: b.channels.length === 0 ? 'Pick at least one channel' : null,
  };
  const valid = Object.values(errs).every((e) => !e);
  const status = derive(b);

  const save = () => {
    setTouched(true);
    if (!valid) return;
    const clean = { ...b, title: b.title.trim(), message: b.message.trim(), tenantIds: b.audience === 'ALL' ? [] : b.tenantIds };
    mutatePlatform(
      (d) => {
        const i = d.banners.findIndex((x) => x.id === b.id);
        if (i >= 0) d.banners[i] = clean;
        else d.banners.unshift(clean);
      },
      {
        module: 'Banners',
        action: isNew ? 'banner.created' : 'banner.updated',
        target: clean.title,
        before: isNew ? undefined : { severity: initial.severity, audience: initial.audience, channels: initial.channels, startsAt: initial.startsAt, endsAt: initial.endsAt, active: initial.active },
        after: { severity: clean.severity, audience: clean.audience, tenants: clean.tenantIds.length, channels: clean.channels, startsAt: clean.startsAt, endsAt: clean.endsAt, active: clean.active },
      },
    ) && (toast.success(isNew ? 'Banner created' : 'Banner updated'), onClose());
  };

  const toggleChannel = (c: 'WEB' | 'MOBILE', on: boolean) => set({ channels: on ? [...new Set([...b.channels, c])] : b.channels.filter((x) => x !== c) });
  const S = SEV[b.severity];

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={isNew ? 'New maintenance banner' : 'Edit banner'}
      description={`Status when saved: ${DERIVED_META[status].label}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            {isNew ? 'Create banner' : 'Save changes'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-3">
          <Field label="Title" required error={touched ? errs.title : null}>
            <Input value={b.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} placeholder="Scheduled maintenance" />
          </Field>
          <Field label="Message" required error={touched ? errs.message : null} hint={`${b.message.length}/240`}>
            <Textarea value={b.message} rows={3} onChange={(e) => set({ message: e.target.value })} />
          </Field>
          <Field label="Severity">
            <Segmented<MaintenanceBanner['severity']>
              value={b.severity}
              onChange={(v) => set({ severity: v, ...(v === 'CRITICAL' ? { dismissible: false } : {}) })}
              options={[
                { key: 'INFO', label: 'Info', icon: Info },
                { key: 'WARNING', label: 'Warning', icon: AlertTriangle },
                { key: 'CRITICAL', label: 'Critical', icon: OctagonAlert },
              ]}
            />
          </Field>
          <Field label="Audience" error={touched ? errs.audience : null}>
            <div className="flex flex-wrap gap-4">
              <Radio name="aud" checked={b.audience === 'ALL'} onChange={() => set({ audience: 'ALL' })} label="All tenants" />
              <Radio name="aud" checked={b.audience === 'SELECTED'} onChange={() => set({ audience: 'SELECTED' })} label="Selected tenants" />
            </div>
            {b.audience === 'SELECTED' && (
              <div className="mt-2">
                <MultiSelect value={b.tenantIds} onChange={(v) => set({ tenantIds: v })} options={tenants.filter((t) => t.status !== 'ARCHIVED').map((t) => ({ value: t.id, label: t.name }))} placeholder="Choose tenants" />
              </div>
            )}
          </Field>
          <Field label="Channels" error={touched ? errs.channels : null}>
            <div className="flex gap-4">
              <Checkbox checked={b.channels.includes('WEB')} onChange={(v) => toggleChannel('WEB', v)} label="Web portals" />
              <Checkbox checked={b.channels.includes('MOBILE')} onChange={(v) => toggleChannel('MOBILE', v)} label="Mobile app" />
            </div>
          </Field>
          <Field label="Display window (local time)" error={touched ? errs.window : null}>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input type="datetime-local" value={toLocal(b.startsAt)} onChange={(e) => set({ startsAt: fromLocal(e.target.value) })} aria-label="Starts at" />
              <Input type="datetime-local" value={toLocal(b.endsAt)} onChange={(e) => set({ endsAt: fromLocal(e.target.value) })} aria-label="Ends at" />
            </div>
          </Field>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Switch checked={b.dismissible} onChange={(v) => set({ dismissible: v })} label="Users can dismiss" />
            <Switch checked={b.active} onChange={(v) => set({ active: v })} label="Active" />
          </div>
          {b.severity === 'CRITICAL' && b.dismissible && <Callout tone="warning">Critical banners are usually not dismissible.</Callout>}
        </div>
        <div className="min-w-0 space-y-4">
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-3">Web portal preview</div>
            <div className={cn('overflow-hidden rounded-lg border border-line', !b.channels.includes('WEB') && 'opacity-40')}>
              <div className="flex h-7 items-center gap-1.5 border-b border-line bg-slate-50 px-2">
                <span className="h-2 w-2 rounded-full bg-slate-300" />
                <span className="h-2 w-2 rounded-full bg-slate-300" />
                <span className="h-2 w-2 rounded-full bg-slate-300" />
              </div>
              <div className={cn('flex items-start gap-2 border-b px-3 py-2 text-[13px]', S.cls)}>
                <S.icon size={15} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{b.title || 'Banner title'}</span> <span className="opacity-90">{b.message || 'Banner message…'}</span>
                  <span className="ml-1 text-xs opacity-70">
                    ({fmtDateTime(b.startsAt)} – {fmtDateTime(b.endsAt)})
                  </span>
                </div>
                {b.dismissible && <X size={14} className="shrink-0 opacity-60" />}
              </div>
              <div className="flex gap-2 p-3">
                <div className="h-16 w-16 rounded bg-slate-100" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-2.5 w-2/3 rounded bg-slate-100" />
                  <div className="h-2.5 w-1/2 rounded bg-slate-100" />
                </div>
              </div>
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-3">Mobile app preview</div>
            <div className={cn('mx-auto w-[240px] overflow-hidden rounded-[22px] border-4 border-slate-800 bg-white', !b.channels.includes('MOBILE') && 'opacity-40')}>
              <div className="bg-slate-800 py-1 text-center text-[9px] text-white">9:41</div>
              <div className={cn('m-2 rounded-lg border p-2 text-[11px]', S.cls)}>
                <div className="flex items-center gap-1 font-medium">
                  <S.icon size={12} /> {b.title || 'Banner title'}
                  {b.dismissible && <X size={11} className="ml-auto opacity-60" />}
                </div>
                <div className="mt-0.5 opacity-90">{b.message || 'Banner message…'}</div>
              </div>
              <div className="space-y-1.5 p-2">
                <div className="h-8 rounded bg-slate-100" />
                <div className="h-8 rounded bg-slate-100" />
                <div className="h-8 rounded bg-slate-100" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
