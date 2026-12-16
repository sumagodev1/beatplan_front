/**
 * OA-03 / OA-04 Employee detail (PHASE7_CONTRACT §2) on the API, tabs: profile (with custom fields), roles (the Phase 4
 * access panel), position in the reporting tree (Phase 5), territories (primary + additional, effective-dated),
 * devices (link to the device register), history (status, transfers, territories, teams). Header actions: edit,
 * transfer wizard, exit wizard. People outside the viewer's scope answer 404.
 */
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowRightLeft, CalendarDays, History, KeyRound, LogOut, MapPin, Network, Pencil, Plus, Smartphone, UserRound } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, KeyValue, PageHeader, Select, Tabs, Timeline } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { UserAccessPanel } from '@/features/rbac/UserAccess';
import { PositionInTree } from '@/features/hierarchy/PositionInTree';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { loadOptions } from '@/features/studio/publish';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { calendarsApi, employeeCalendarApi, employeesApi } from './api';
import type { EmployeeDetail, EmployeeTerritory, HistoryRow } from './schemas';
import { EmployeeFormDialog, useCustomSchema } from './Employees';
import { LifecycleWizard } from './LifecycleWizards';
import { StatusPill, TerritorySelect, todayIso, useMaster, useP7 } from './ui';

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
    if (isNotFound(res.error)) return <EmptyState icon={UserRound} heading="h1" title={t('p7.emp.notFound', { employee: term.employee })} action={<Link to="/org/employees" className="text-brand-700 hover:underline">{t('p7.emp.back', { employees: term.employees.toLowerCase() })}</Link>} />;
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
      {tab === 'devices' && (
        <Card>
          <p className="text-sm text-ink-2">{t('p7.emp.devicesHint')}</p>
          <Link to="/org/devices" className="mt-2 inline-block text-sm font-medium text-brand-700 hover:underline">
            {t('p7.emp.openDevices')}
          </Link>
        </Card>
      )}
      {tab === 'history' && <HistoryTab e={e} />}
      {editing && <EmployeeFormDialog employee={e} onClose={() => setEditing(false)} />}
      {wizard && <LifecycleWizard mode={wizard} employee={e} onClose={() => setWizard(null)} onDone={() => invalidateStudio()} />}
    </>
  );
}

function ProfileTab({ e }: { e: EmployeeDetail }) {
  const canCal = useP7().calendarManage;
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
            { label: t('p7.emp.employmentType'), value: emp.label(e.employmentType) },
            { label: t('p7.emp.joining'), value: e.joiningDate ?? '—' },
            { label: t('p7.emp.teams'), value: e.teamNames.join(', ') || '—' },
            { label: t('p7.emp.roles'), value: e.roleKeys.join(', ') || '—' },
            { label: t('p7.emp.profileConfirmed'), value: e.profileConfirmedAt ? new Date(e.profileConfirmedAt).toLocaleString() : t('p7.emp.notYet') },
          ]}
        />
      </Card>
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

function TerritoriesTab({ e, canEdit }: { e: EmployeeDetail; canEdit: boolean }) {
  const term = useTerm();
  const [adding, setAdding] = useState(false);
  const end = useDialog<EmployeeTerritory>();
  const [endDate, setEndDate] = useState(todayIso());
  const today = todayIso();
  const current = e.territories.filter((x) => !x.effectiveTo || x.effectiveTo >= today);
  const past = e.territories.filter((x) => x.effectiveTo && x.effectiveTo < today);
  const row = (x: EmployeeTerritory, active: boolean) => (
    <li key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0" data-testid={`p7-emp-terr-${x.nodeId}`}>
      <MapPin size={14} aria-hidden className="text-brand-700" />
      <span className="font-medium text-ink-1">{x.nodeName ?? x.nodeId}</span>
      {x.isPrimary && <Badge tone="green">{t('p7.terr.primary')}</Badge>}
      <span className="text-xs text-ink-3">{t('p7.dates', { from: x.effectiveFrom, to: x.effectiveTo ?? t('p7.open') })}</span>
      {active && canEdit && (
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => end.open(x)} aria-label={t('p7.terr.endOf', { name: x.nodeName ?? '' })}>
          {t('p7.terr.end')}
        </Button>
      )}
    </li>
  );
  return (
    <Card data-testid="p7-emp-territories">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink-1">{t('p7.terr.current', { territories: term.territories })}</h2>
        {canEdit && (
          <Button size="sm" icon={Plus} onClick={() => setAdding(true)} data-testid="p7-emp-terr-add">
            {t('p7.terr.add', { territory: term.territory })}
          </Button>
        )}
      </div>
      {current.length ? <ul>{current.map((x) => row(x, true))}</ul> : <EmptyState compact title={t('p7.terr.none', { territories: term.territories.toLowerCase() })} />}
      {past.length > 0 && (
        <>
          <h3 className="mt-4 mb-1 text-[13px] font-semibold text-ink-2">{t('p7.terr.past')}</h3>
          <ul>{past.map((x) => row(x, false))}</ul>
        </>
      )}
      {adding && <AddTerritoryDialog e={e} onClose={() => setAdding(false)} />}
      <ReasonDialog
        open={end.isOpen}
        title={t('p7.terr.endOf', { name: end.item?.nodeName ?? '' })}
        confirmLabel={t('p7.terr.end')}
        onClose={end.close}
        onConfirm={async (reason) => {
          await employeesApi.endTerritory(e.id, end.item!.id, { effectiveTo: endDate, reason });
          end.close();
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      >
        <Field label={t('p7.terr.lastDay')} required>
          <Input type="date" value={endDate} onChange={(ev) => setEndDate(ev.target.value)} />
        </Field>
      </ReasonDialog>
    </Card>
  );
}

function AddTerritoryDialog({ e, onClose }: { e: EmployeeDetail; onClose: () => void }) {
  const term = useTerm();
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [primary, setPrimary] = useState(!e.territories.some((x) => x.isPrimary && (!x.effectiveTo || x.effectiveTo >= todayIso())));
  const [from, setFrom] = useState(todayIso());
  return (
    <ReasonDialog
      open
      title={t('p7.terr.add', { territory: term.territory })}
      confirmLabel={t('st.add')}
      canConfirm={Boolean(node.id && from)}
      missing={[!node.id && term.territory, !from && t('p7.terr.from')].filter((x): x is string => Boolean(x))}
      onClose={onClose}
      onConfirm={async (reason) => {
        await employeesApi.addTerritory(e.id, { nodeId: node.id!, isPrimary: primary, effectiveFrom: from, reason });
        invalidateStudio();
        toast.success(t('p7.saved'));
        onClose();
      }}
    >
      <div className="space-y-3" data-testid="p7-terr-dialog">
        <TerritorySelect label={term.territory} value={node.id} name={node.name} onChange={(id, name) => setNode({ id, name })} allowNone={false} testId="p7-terr-node" />
        <Field label={t('p7.terr.from')} required>
          <Input type="date" value={from} onChange={(ev) => setFrom(ev.target.value)} />
        </Field>
        <Checkbox checked={primary} onChange={setPrimary} label={t('p7.terr.primary')} description={t('p7.terr.primaryHint')} />
      </div>
    </ReasonDialog>
  );
}

function HistoryTab({ e }: { e: EmployeeDetail }) {
  const rows: HistoryRow[] = [...e.statusHistory, ...e.transferHistory].sort((a, b) => b.at.localeCompare(a.at));
  if (!rows.length) return <EmptyState title={t('p7.hist.empty')} />;
  return (
    <Card data-testid="p7-emp-history">
      <Timeline
        items={rows.map((h) => ({
          id: h.id,
          title: `${t(`p7.hist.${h.action}` as MessageKey) === `p7.hist.${h.action}` ? h.action : t(`p7.hist.${h.action}` as MessageKey)}${h.fromValue || h.toValue ? `: ${h.fromValue ?? '—'} → ${h.toValue ?? '—'}` : ''}`,
          meta: `${new Date(h.at).toLocaleString()}${h.effectiveDate ? ` · ${t('p7.hist.effective', { date: h.effectiveDate })}` : ''}`,
          body: [h.reason, h.actorName && t('p7.hist.by', { name: h.actorName })].filter(Boolean).join(' · '),
        }))}
      />
    </Card>
  );
}
