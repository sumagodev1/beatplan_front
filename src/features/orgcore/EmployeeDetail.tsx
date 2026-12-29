/**
 * OA-03 / OA-04 Employee detail (PHASE7_CONTRACT §2) on the API, tabs: profile (with custom fields), roles (the Phase 4
 * access panel), position in the reporting tree (Phase 5), territories (primary + additional, effective-dated),
 * devices (link to the device register), history (status, transfers, territories, teams). Header actions: edit,
 * transfer wizard, exit wizard. People outside the viewer's scope answer 404.
 */
import { DeviceUseValue } from '@/features/security/DeviceLimit';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowRightLeft, CalendarDays, History, KeyRound, LogOut, MapPin, Network, Pencil, Plus, Smartphone, UserRound, X } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, KeyValue, PageHeader, Select, Tabs, Timeline } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { UserAccessPanel } from '@/features/rbac/UserAccess';
import { PositionInTree } from '@/features/hierarchy/PositionInTree';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { loadOptions } from '@/features/studio/publish';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { humanize } from '@/lib/format';
import { calendarsApi, employeeCalendarApi, employeesApi } from './api';
import type { EmployeeAsOf, EmployeeDetail, EmployeeHistoryEntry, EmployeeTerritory, RoleHistoryEntry } from './schemas';
import { EmployeeFormDialog, useCustomSchema } from './Employees';
import { groupLabel, LifecycleWizard, modeLabel, SnapshotText } from './LifecycleWizards';
import { EmployeeDevicesPanel } from '@/portals/org/Devices';
import { StatusPill, TerritorySelect, todayIso, useMaster, useOrgFormat, useP7 } from './ui';

const TABS = ['profile', 'roles', 'position', 'territories', 'devices', 'history'] as const;
type Tab = (typeof TABS)[number];

export default function EmployeeDetailPage() {
  const { employeeId = '' } = useParams();
  const p = useP7();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'profile';
  const res = useStudioCached(`p7-employee:${employeeId}`, () => employeesApi.get(employeeId), p.employeeView);
  const [editing, setEditing] = useState(false);
  const [wizard, setWizard] = useState<'TRANSFER' | 'EXIT' | null>(null);
  if (!p.employeeView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'employee.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error)) return <EmptyState icon={UserRound} heading="h1" title={t('p7.emp.notFound')} action={<Link to="/org/employees" className="text-brand-700 hover:underline">{t('p7.emp.back')}</Link>} />;
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  const e = res.data;
  const exited = e.status === 'EXITED';
  return (
    <>
      <PageHeader
        icon={UserRound}
        title={e.name}
        badge={<StatusPill status={e.status} />}
        description={`${e.employeeCode}${e.mobile ? ` · ${e.mobile}` : ''}${e.email ? ` · ${e.email}` : ''}`}
        breadcrumbs={[{ label: term.employees, to: '/org/employees' }, { label: e.name }]}
        actions={
          !exited && (
            <div className="flex flex-wrap gap-2">
              {p.employeeEdit && (
                <Button icon={Pencil} onClick={() => setEditing(true)} data-testid="p7-emp-edit">
                  {t('st.edit')}
                </Button>
              )}
              {p.employeeTransfer && (
                <Button icon={ArrowRightLeft} onClick={() => setWizard('TRANSFER')} data-testid="p7-emp-transfer">
                  {t('p7.life.transfer')}
                </Button>
              )}
              {p.employeeDeactivate && (
                <Button variant="danger" icon={LogOut} onClick={() => setWizard('EXIT')} data-testid="p7-emp-exit">
                  {t('p7.life.exit')}
                </Button>
              )}
            </div>
          )
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => {
          const n = new URLSearchParams(params);
          n.set('tab', k);
          setParams(n, { replace: true });
        }}
        items={[
          { key: 'profile', label: t('p7.emp.tab.profile'), icon: UserRound },
          { key: 'roles', label: t('p7.emp.tab.roles'), icon: KeyRound },
          { key: 'position', label: t('h.user.tab'), icon: Network },
          { key: 'territories', label: term.territories, icon: MapPin, count: e.territories.filter((x) => !x.effectiveTo || x.effectiveTo >= todayIso()).length },
          { key: 'devices', label: t('p7.emp.tab.devices'), icon: Smartphone },
          { key: 'history', label: t('p7.emp.tab.history'), icon: History },
        ]}
      />
      {tab === 'profile' && <ProfileTab e={e} />}
      {tab === 'roles' && <UserAccessPanel userId={e.id} />}
      {tab === 'position' && <PositionInTree userId={e.id} userName={e.name} onChanged={res.reload} />}
      {tab === 'territories' && <TerritoriesTab e={e} canEdit={p.employeeEdit && !exited} />}
      {tab === 'devices' && <EmployeeDevicesPanel userId={e.id} name={e.name} />}
      {tab === 'history' && <HistoryTab e={e} />}
      {editing && <EmployeeFormDialog employee={e} onClose={() => setEditing(false)} />}
      {wizard && (
        <LifecycleWizard
          mode={wizard}
          employee={e}
          onClose={() => setWizard(null)}
          onDone={() => {
            invalidateStudio();
            res.reload();
          }}
        />
      )}
    </>
  );
}

function ProfileTab({ e }: { e: EmployeeDetail }) {
  const canCal = useP7().calendarManage;
  const fmt = useOrgFormat();
  const dept = useMaster('department');
  const desig = useMaster('designation');
  const grade = useMaster('grade');
  const emp = useMaster('employment_type');
  const cf = useCustomSchema('user');
  return (
    <div className="space-y-4" data-testid="p7-emp-profile">
      <Card>
        <KeyValue
          cols={3}
          items={[
            { label: t('p7.emp.code'), value: <span className="font-mono">{e.employeeCode}</span> },
            { label: t('p7.emp.department'), value: dept.label(e.departmentCode) },
            { label: t('p7.emp.designation'), value: desig.label(e.designationCode) },
            { label: t('p7.emp.grade'), value: grade.label(e.gradeCode) },
            { label: t('p7.emp.employmentType'), value: emp.label(e.employmentTypeCode) },
            { label: t('p7.emp.joining'), value: e.joiningDate ?? '—' },
            { label: t('p7.emp.teams'), value: e.teams.filter((x) => !x.effectiveTo || x.effectiveTo >= todayIso()).map((x) => x.name).join(', ') || '—' },
            { label: t('p7.emp.manager'), value: e.manager?.name ?? '—' },
            { label: t('p7.emp.roles'), value: e.roleKeys.join(', ') || '—' },
            { label: t('p7.emp.profileConfirmed'), value: e.profileConfirmedAt ? fmt.dateTime(e.profileConfirmedAt) : t('p7.emp.notYet') },
            // §13.B7a-3: only with device.record.view for this person (null otherwise: not shown).
            ...(e.deviceLimit ? [{ label: t('p11.device.label'), value: <DeviceUseValue limit={e.deviceLimit} /> }] : []),
          ]}
        />
      </Card>
      {e.correctionRequest?.status === 'OPEN' && <CorrectionCard e={e} />}
      <EmployeeCalendarCard userId={e.id} canEdit={canCal && e.status !== 'EXITED'} />
      {cf.schema && (
        <Card data-testid="p7-emp-custom-view">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.customFields')}</h2>
          <FormRenderer schema={cf.schema} values={e.customData} onChange={() => undefined} loadOptions={loadOptions} reviewMode disabled idPrefix="empcfv" />
        </Card>
      )}
    </div>
  );
}

/** Code review L4: the profile fields a correction can name (the mobile `/auth/me` wire names) in words. */
const CORRECTION_FIELD_LABEL: Record<string, MessageKey> = {
  mobile: 'p7.emp.mobile',
  employeeCode: 'p7.emp.code',
  departmentCode: 'p7.emp.department',
  designationCode: 'p7.emp.designation',
  gradeCode: 'p7.emp.grade',
  employmentTypeCode: 'p7.emp.employmentType',
  joiningDate: 'p7.emp.joining',
  team: 'p7.emp.team',
  territory: 'p7.emp.territories',
  manager: 'p7.emp.manager',
  name: 'p7.name',
  email: 'p7.emp.email',
};
const correctionFieldLabel = (f: string) => (CORRECTION_FIELD_LABEL[f] ? t(CORRECTION_FIELD_LABEL[f]) : humanize(f));

/** §11.2: a correction the person asked for from the mobile profile; an editor resolves it with a note. */
function CorrectionCard({ e }: { e: EmployeeDetail }) {
  const canEdit = useP7().employeeEdit;
  const fmt = useOrgFormat();
  const c = e.correctionRequest!;
  const [open, setOpen] = useState(false);
  const [resolution, setResolution] = useState('');
  return (
    <Callout
      tone="warning"
      title={t('p7.emp.correctionTitle')}
      action={
        canEdit && (
          <Button size="sm" onClick={() => setOpen(true)} data-testid="p7-emp-correction-resolve">
            {t('p7.emp.correctionResolve')}
          </Button>
        )
      }
    >
      <span data-testid="p7-emp-correction">
        {t('p7.emp.correctionBody', { fields: c.fields.map(correctionFieldLabel).join(', '), date: fmt.date(c.requestedAt) })}
        {c.note ? ` “${c.note}”` : ''}
      </span>
      <ReasonDialog
        open={open}
        title={t('p7.emp.correctionResolve')}
        confirmLabel={t('p7.emp.correctionResolve')}
        canConfirm={Boolean(resolution.trim())}
        missing={[!resolution.trim() && t('p7.emp.correctionWhat')].filter((x): x is string => Boolean(x))}
        onClose={() => setOpen(false)}
        onConfirm={async (reason) => {
          await employeesApi.resolveCorrection(e.id, { resolution: resolution.trim(), reason });
          setOpen(false);
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      >
        <Field label={t('p7.emp.correctionWhat')} required>
          <Input value={resolution} onChange={(ev) => setResolution(ev.target.value)} />
        </Field>
      </ReasonDialog>
    </Callout>
  );
}

/** The calendar in force (override or the organization default) and its effective-dated history (§11.1). */
function EmployeeCalendarCard({ userId, canEdit }: { userId: string; canEdit: boolean }) {
  const res = useStudioCached(`p7-emp-cal:${userId}`, () => employeeCalendarApi.get(userId));
  const cals = useStudioCached('p7-calendars', () => calendarsApi.list(), canEdit);
  const [editing, setEditing] = useState(false);
  const [calendarId, setCal] = useState('');
  const [from, setFrom] = useState(todayIso());
  return (
    <Card data-testid="p7-emp-calendar">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <CalendarDays size={16} aria-hidden className="text-brand-700" />
        <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p7.emp.calendar')}</h2>
        {canEdit && res.data && (
          <Button size="sm" onClick={() => setEditing(true)} data-testid="p7-emp-calendar-change">
            {t('p7.emp.changeCalendar')}
          </Button>
        )}
      </div>
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} compact />
      ) : !res.data ? (
        <LoadingState />
      ) : (
        <>
          <p className="text-sm text-ink-1" data-testid="p7-emp-calendar-current">
            {res.data.current ? t(res.data.current.source === 'DEFAULT' ? 'p7.emp.calendarDefault' : 'p7.emp.calendarOverride', { name: res.data.current.name }) : t('p7.none')}
          </p>
          {res.data.history.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-ink-3">
              {res.data.history.map((h) => (
                <li key={h.id}>
                  {h.calendarName} · {t('p7.dates', { from: h.effectiveFrom, to: h.effectiveTo ?? t('p7.open') })}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <ReasonDialog
        open={editing}
        title={t('p7.emp.changeCalendar')}
        confirmLabel={t('p7.save')}
        canConfirm={Boolean(from)}
        onClose={() => setEditing(false)}
        onConfirm={async (reason) => {
          await employeeCalendarApi.set(userId, { calendarId: calendarId || null, effectiveFrom: from, reason });
          setEditing(false);
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('p7.emp.calendar')}>
            <Select value={calendarId} onChange={setCal} options={(cals.data ?? []).filter((c) => c.active && !c.isDefault).map((c) => ({ value: c.id, label: c.name }))} placeholder={t('p7.emp.defaultCalendar')} data-testid="p7-emp-calendar-select" />
          </Field>
          <Field label={t('p7.terr.from')} required hint={t('p7.emp.calendarFromHint')}>
            <Input type="date" min={todayIso()} value={from} onChange={(ev) => setFrom(ev.target.value)} />
          </Field>
        </div>
      </ReasonDialog>
    </Card>
  );
}

/** §11.2: current + history from GET /territories; changes replace the set with PUT (primary + additional, effective-dated). */
function TerritoriesTab({ e, canEdit }: { e: EmployeeDetail; canEdit: boolean }) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const view = useStudioCached(`p7-emp-terr:${e.id}`, () => employeesApi.territories(e.id, true));
  const [editing, setEditing] = useState<{ removeNodeId?: string } | null>(null);
  if (view.error && !view.data) return <ErrorState error={view.error} onRetry={view.reload} />;
  if (!view.data) return <LoadingState />;
  const { current, history } = view.data;
  const row = (x: EmployeeTerritory, active: boolean) => (
    <li key={x.assignmentId} className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0" data-testid={`p7-emp-terr-${x.nodeId}`}>
      <MapPin size={14} aria-hidden className="text-brand-700" />
      <span className="font-medium text-ink-1">{x.name}</span>
      <span className="font-mono text-[12px] text-ink-3">{x.code}</span>
      {x.isPrimary && <Badge tone="green">{t('p7.terr.primary')}</Badge>}
      <span className="text-xs text-ink-3">{t('p7.dates', { from: x.effectiveFrom, to: x.effectiveTo ?? t('p7.open') })}</span>
      {active && canEdit && (
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setEditing({ removeNodeId: x.nodeId })} aria-label={t('p7.terr.endOf', { name: x.name })}>
          {t('p7.terr.end')}
        </Button>
      )}
    </li>
  );
  return (
    <Card data-testid="p7-emp-territories">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink-1">{t('p7.terr.current')}</h2>
        {canEdit && (
          <Button size="sm" icon={Pencil} onClick={() => setEditing({})} data-testid="p7-emp-terr-edit">
            {t('p7.terr.change')}
          </Button>
        )}
      </div>
      {current.length ? <ul>{current.map((x) => row(x, true))}</ul> : <EmptyState compact title={t('p7.terr.none')} />}
      {history.length > 0 && (
        <>
          <h3 className="mt-4 mb-1 text-[13px] font-semibold text-ink-2">{t('p7.terr.past')}</h3>
          <ul>{history.map((x) => row(x, false))}</ul>
        </>
      )}
      {editing && <TerritoriesDialog e={e} current={current} removeNodeId={editing.removeNodeId} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function TerritoriesDialog({ e, current, removeNodeId, onClose }: { e: EmployeeDetail; current: EmployeeTerritory[]; removeNodeId?: string; onClose: () => void }) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const keep = current.filter((x) => x.nodeId !== removeNodeId);
  const [primary, setPrimary] = useState<{ id: string | null; name: string | null }>(() => {
    const x = keep.find((y) => y.isPrimary);
    return { id: x?.nodeId ?? null, name: x?.name ?? null };
  });
  const [extra, setExtra] = useState<{ id: string; name: string }[]>(() => keep.filter((y) => !y.isPrimary).map((y) => ({ id: y.nodeId, name: y.name })));
  const [adding, setAdding] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [from, setFrom] = useState(todayIso());
  return (
    <ReasonDialog
      open
      title={removeNodeId ? t('p7.terr.endOf', { name: current.find((x) => x.nodeId === removeNodeId)?.name ?? '' }) : t('p7.terr.change')}
      confirmLabel={t('p7.save')}
      canConfirm={Boolean(from) && extra.length <= 20}
      onClose={onClose}
      onConfirm={async (reason) => {
        await employeesApi.setTerritories(e.id, { primaryNodeId: primary.id, additionalNodeIds: extra.map((x) => x.id).filter((id) => id !== primary.id), effectiveFrom: from, reason });
        invalidateStudio();
        toast.success(t('p7.saved'));
        onClose();
      }}
    >
      <div className="space-y-3" data-testid="p7-terr-dialog">
        <TerritorySelect label={t('p7.emp.primaryTerritory')} value={primary.id} name={primary.name} onChange={(id, name) => setPrimary({ id, name })} testId="p7-terr-primary" />
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('p7.terr.additional')}</legend>
          {extra.length === 0 && <p className="text-xs text-ink-3">{t('p7.none')}</p>}
          <ul className="flex flex-wrap gap-2">
            {extra.map((x) => (
              <li key={x.id} className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[13px]">
                {x.name}
                <Button size="xs" variant="ghost" icon={X} onClick={() => setExtra((l) => l.filter((y) => y.id !== x.id))} aria-label={t('p7.terr.removeOf', { name: x.name })} />
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <TerritorySelect label={t('p7.terr.addAdditional')} value={adding.id} name={adding.name} onChange={(id, name) => setAdding({ id, name })} testId="p7-terr-node" />
            <Button
              size="sm"
              icon={Plus}
              disabled={!adding.id || adding.id === primary.id || extra.some((x) => x.id === adding.id)}
              onClick={() => {
                setExtra((l) => [...l, { id: adding.id!, name: adding.name ?? adding.id! }]);
                setAdding({ id: null, name: null });
              }}
              data-testid="p7-terr-add-extra"
            >
              {t('st.add')}
            </Button>
          </div>
        </fieldset>
        <Field label={t('p7.terr.from')} required hint={t('p7.terr.primaryHint')}>
          <Input type="date" value={from} min={todayIso()} onChange={(ev) => setFrom(ev.target.value)} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

/** §11.3 status / transfer / exit history (newest first) and "where was this person on a past day" (as-of). */
function HistoryTab({ e }: { e: EmployeeDetail }) {
  const res = useStudioCached(`p7-emp-history:${e.id}`, () => employeesApi.history(e.id));
  const fmt = useOrgFormat();
  const [asOfDate, setAsOfDate] = useState('');
  const [asOf, setAsOf] = useState<EmployeeAsOf | null>(null);
  const [asOfError, setAsOfError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const lookUp = async () => {
    if (!asOfDate) return;
    setBusy(true);
    setAsOfError(null);
    try {
      setAsOf(await employeesApi.asOf(e.id, asOfDate));
    } catch (err) {
      setAsOf(null);
      setAsOfError(err);
    } finally {
      setBusy(false);
    }
  };
  const statusText = (v: string | null) => (v ? (t(`status.${v}` as MessageKey) === `status.${v}` ? v : t(`status.${v}` as MessageKey)) : '—');
  const titleOf = (h: EmployeeHistoryEntry) =>
    h.type === 'STATUS' ? t('p7.hist.STATUS', { from: statusText(h.fromStatus), to: statusText(h.toStatus) }) : h.type === 'TRANSFER' ? t('p7.hist.TRANSFER') : t('p7.hist.EXIT');
  return (
    <div className="space-y-3">
      <Card data-testid="p7-emp-asof">
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('p7.hist.asOf')} hint={t('p7.hist.asOfHint')}>
            <Input type="date" value={asOfDate} max={todayIso()} onChange={(ev) => setAsOfDate(ev.target.value)} data-testid="p7-emp-asof-date" />
          </Field>
          <Button size="sm" loading={busy} disabled={!asOfDate} onClick={lookUp} data-testid="p7-emp-asof-go">
            {t('p7.hist.asOfShow')}
          </Button>
        </div>
        {asOfError ? <ActionError error={asOfError} /> : null}
        {asOf && (
          <KeyValue
            className="mt-3"
            items={[
              { label: t('p7.life.position'), value: asOf.reporting?.name ?? '—' },
              { label: t('p7.emp.territories'), value: asOf.territories.map((x) => `${x.name}${x.isPrimary ? ` (${t('p7.terr.primary')})` : ''}`).join(', ') || '—' },
              { label: t('p7.life.team'), value: asOf.team?.name ?? '—' },
              { label: t('p7.hist.manager'), value: asOf.managerUserId ? <PersonName id={asOf.managerUserId} /> : '—' },
              // §11.9.1 the roles held that day.
              { label: t('p7.roleHist.rolesOnDay'), value: <span data-testid="p7-emp-asof-roles">{asOf.roles.map((r) => r.name).join(', ') || '—'}</span> },
            ]}
          />
        )}
      </Card>
      <RoleHistory userId={e.id} />
      <Card data-testid="p7-emp-history">
        {res.loading && !res.data ? (
          <LoadingState />
        ) : res.error && !res.data ? (
          <ErrorState error={res.error} onRetry={res.reload} />
        ) : !res.data?.length ? (
          <EmptyState compact title={t('p7.hist.empty')} />
        ) : (
          <Timeline
            items={res.data.map((h) => ({
              id: h.id,
              title: titleOf(h),
              meta: `${fmt.dateTime(h.at)} · ${t('p7.hist.effective', { date: fmt.date(h.effectiveOn) })}`,
              body: (
                <div className="space-y-1">
                  {(h.before || h.after) && (
                    <p className="text-xs text-ink-2">
                      <SnapshotText s={h.before} /> → <SnapshotText s={h.after} />
                    </p>
                  )}
                  {h.reassignments.filter((x) => (x.count ?? 0) > 0).length > 0 && (
                    <p className="text-xs text-ink-3">
                      {h.reassignments
                        .filter((x) => (x.count ?? 0) > 0)
                        .map((x) => `${groupLabel(x.group)} (${x.count}): ${modeLabel(x.mode)}`)
                        .join(' · ')}
                    </p>
                  )}
                  <p className="text-xs text-ink-3">{[h.reason, h.actor?.name && t('p7.hist.by', { name: h.actor.name })].filter(Boolean).join(' · ')}</p>
                </div>
              ),
            }))}
          />
        )}
      </Card>
    </div>
  );
}

/** A role-history source / reason code in words (falls back to the code). */
const roleSourceLabel = (code: string | null | undefined) => {
  if (!code) return null;
  const k = `p7.roleHist.source.${code}` as MessageKey;
  return t(k) === k ? code : t(k);
};

/** §11.9.1 every period a role was held: from / to, how it started and ended, why and by whom. Newest first. */
function RoleHistory({ userId }: { userId: string }) {
  const res = useStudioCached(`p7-emp-role-history:${userId}`, () => employeesApi.roleHistory(userId));
  const fmt = useOrgFormat();
  const line = (r: RoleHistoryEntry) => {
    const started = [roleSourceLabel(r.source), r.reason, r.actor?.name && t('p7.hist.by', { name: r.actor.name })].filter(Boolean).join(' · ');
    const ended = r.validTo ? [roleSourceLabel(r.endedSource), r.endedReason, r.endedBy?.name && t('p7.hist.by', { name: r.endedBy.name })].filter(Boolean).join(' · ') : '';
    return { started, ended };
  };
  return (
    <Card data-testid="p7-emp-role-history">
      <h3 className="mb-2 text-sm font-semibold text-ink-1">{t('p7.roleHist.title')}</h3>
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} compact />
      ) : !res.data ? (
        <LoadingState />
      ) : !res.data.length ? (
        <EmptyState compact title={t('p7.roleHist.empty')} />
      ) : (
        <ul className="divide-y divide-line">
          {res.data.map((r) => {
            const l = line(r);
            return (
              <li key={r.id} className="py-2 text-sm" data-testid="p7-emp-role-history-row">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink-1">{r.name}</span>
                  {!r.validTo && <Badge tone="green">{t('p7.roleHist.current')}</Badge>}
                  <span className="text-xs text-ink-3">{r.validTo ? t('p7.roleHist.period', { from: fmt.date(r.validFrom), to: fmt.date(r.validTo) }) : t('p7.roleHist.since', { from: fmt.date(r.validFrom) })}</span>
                </div>
                {l.started && <p className="text-xs text-ink-3">{t('p7.roleHist.started', { text: l.started })}</p>}
                {l.ended && <p className="text-xs text-ink-3">{t('p7.roleHist.ended', { text: l.ended })}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** A person's name from the tenant user list (the as-of read returns only the id). */
function PersonName({ id }: { id: string }) {
  const res = useStudioCached(`p7-emp-name:${id}`, () => employeesApi.get(id));
  return <>{res.data?.name ?? id}</>;
}
