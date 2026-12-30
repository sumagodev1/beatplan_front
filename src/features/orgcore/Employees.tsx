/**
 * OA-03 Employee list and OA-04 Employee create / edit (PHASE7_CONTRACT §2) on the API: filters (search, status,
 * department, designation, team, territory) kept in the URL, server paging and scope; create / edit with department /
 * designation / grade / employment type (master lists), joining date, calendar, and the organization's custom fields
 * (target `user`, rendered with the shared form engine and enforced by the server). The Employee ID is generated from
 * the organization's pattern when left empty.
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Plus, Upload, Users, UsersRound } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Checkbox, DataTable, Dialog, EmptyState, Field, FilterBar, Input, MultiSelect, PageHeader, SearchInput, Select, type Column } from '@/components/ui';
import { ActionError, ErrorState, FormErrors, LoadingState, Pager, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { UploadGuardMessage, useUploadGuard } from '@/features/forms/FileFields';
import type { FieldError, FormSchema } from '@/features/forms/engine';
import { customFieldsApi } from '@/features/studio/api';
import { loadOptions } from '@/features/studio/publish';
import { serverFieldErrors } from '@/features/studio/RecordsWorkspace';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { ApiError } from '@/api';
import { orgAdminApi } from '@/features/platform/api';
import { employeesApi, teamsApi, type EmployeeCreate, type EmployeeProfileInput } from './api';
import { MOBILE } from '@/features/platform/schemas';
import { EMPLOYEE_STATUSES, type EmployeeDetail, type EmployeeRow } from './schemas';
import { MasterSelect, StatusPill, TerritorySelect, useMaster, useP7 } from './ui';

export default function EmployeesPage() {
  const p = useP7();
  const term = useTerm();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 300);
  const f = (k: string) => params.get(k) ?? '';
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const [territoryName, setTerritoryName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const dept = useMaster('department');
  const desig = useMaster('designation');
  const teams = useStudioCached('p7-teams', () => teamsApi.list(), p.teamView);
  const list = usePaged(
    p.employeeView ? (pg) => employeesApi.list({ search: dq || undefined, status: f('status') || undefined, correctionOpen: f('correction') ? 'true' : undefined, departmentCode: f('dept') || undefined, designationCode: f('desig') || undefined, teamId: f('team') || undefined, territoryNodeId: f('node') || undefined, page: pg, pageSize: 25 }) : null,
    [dq, params.toString()],
    [page, setPage],
  );
  if (!p.employeeView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'employee.record.view' } }} />;
  const cols: Column<EmployeeRow>[] = [
    {
      key: 'name',
      header: t('p7.name'),
      cell: (e) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink-1">{e.name}</p>
          <p className="font-mono text-[12px] text-ink-3">{e.employeeCode}</p>
        </div>
      ),
    },
    { key: 'mobile', header: t('p7.emp.mobile'), cell: (e) => e.mobile ?? '—', hideBelow: 'md' },
    { key: 'dept', header: t('p7.emp.department'), cell: (e) => dept.label(e.departmentCode), hideBelow: 'lg' },
    { key: 'desig', header: t('p7.emp.designation'), cell: (e) => desig.label(e.designationCode), hideBelow: 'lg' },
    { key: 'territory', header: term.territory, cell: (e) => e.territory?.name ?? '—', hideBelow: 'md' },
    { key: 'team', header: t('p7.emp.team'), cell: (e) => e.team?.name ?? '—', hideBelow: 'xl' },
    { key: 'manager', header: t('p7.emp.manager'), cell: (e) => e.manager?.name ?? '—', hideBelow: 'xl' },
    { key: 'status', header: t('p7.status'), cell: (e) => (
        <span className="flex flex-wrap gap-1">
          <StatusPill status={e.status} />
          {e.correctionOpen && <Badge tone="amber">{t('p7.emp.correction')}</Badge>}
        </span>
      ) },
  ];
  return (
    <>
      <PageHeader
        icon={Users}
        title={term.employees}
        description={t('p7.emp.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.teamView && (
              <Button icon={UsersRound} onClick={() => navigate('/org/teams')} data-testid="p7-emp-teams">
                {t('p7.teams.title')}
              </Button>
            )}
            {p.employeeImport && (
              <Button icon={Upload} onClick={() => navigate('/org/imports?kind=EMPLOYEE')} data-testid="p7-emp-import">
                {t('p7.import.title')}
              </Button>
            )}
            {p.employeeCreate && (
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p7-emp-add">
                {t('p7.emp.add')}
              </Button>
            )}
          </div>
        }
      />
      <FilterBar>
        <SearchInput value={q} onChange={(v) => { setQ(v); setF('q', v); }} placeholder={t('p7.emp.search')} className="w-full sm:w-64" />
        <Select selectSize="sm" className="w-36" aria-label={t('p7.status')} value={f('status')} onChange={(v) => setF('status', v)} placeholder={t('p7.allStatuses')} options={EMPLOYEE_STATUSES.map((s) => ({ value: s, label: t(`p7.status.${s}` as never) }))} />
        <Select selectSize="sm" className="w-40" aria-label={t('p7.emp.department')} value={f('dept')} onChange={(v) => setF('dept', v)} placeholder={t('p7.emp.allDepartments')} options={dept.options} />
        <Select selectSize="sm" className="w-40" aria-label={t('p7.emp.designation')} value={f('desig')} onChange={(v) => setF('desig', v)} placeholder={t('p7.emp.allDesignations')} options={desig.options} />
        {p.teamView && <Select selectSize="sm" className="w-40" aria-label={t('p7.emp.team')} value={f('team')} onChange={(v) => setF('team', v)} placeholder={t('p7.emp.allTeams')} options={(teams.data ?? []).map((x) => ({ value: x.id, label: x.name }))} />}
        <Checkbox checked={Boolean(f('correction'))} onChange={(on) => setF('correction', on ? '1' : '')} label={t('p7.emp.correctionFilter')} />
        <div className="w-full sm:w-auto">
          <TerritorySelect label={term.territory} value={f('node') || null} name={territoryName} onChange={(id, n) => { setTerritoryName(n); setF('node', id ?? ''); }} testId="p7-emp-node" />
        </div>
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={Users} title={t('p7.emp.empty')} description={t('p7.emp.emptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(e) => e.id} pageSize={100} onRowClick={(e) => navigate(`/org/employees/${e.id}`)} rowLabel={(e) => t('p7.emp.open', { name: e.name })} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <EmployeeFormDialog employee={null} onClose={() => setCreating(false)} onSaved={(e) => navigate(`/org/employees/${e.id}`)} />}
    </>
  );
}

/** Custom fields of people (target `user`): the published schema, or null when there are none. */
export function useCustomSchema(target: 'user' | 'customer'): { schema: FormSchema | null; loading: boolean } {
  const res = useStudioCached(`p7-cf:${target}`, () => customFieldsApi.get(target));
  return { schema: res.data && res.data.schema.fields.length ? res.data.schema : null, loading: res.loading && !res.data };
}

type FormState = Omit<EmployeeCreate, 'profile'> & EmployeeProfileInput;

export function EmployeeFormDialog({ employee, onClose, onSaved }: { employee: EmployeeDetail | null; onClose: () => void; onSaved?: (e: EmployeeDetail) => void }) {
  useTerm(); // re-render when the terminology changes (messages use its placeholders)
  const p = useP7();
  const [v, setV] = useState<FormState>(() => ({
    employeeCode: employee?.employeeCode ?? '',
    name: employee?.name ?? '',
    mobile: employee?.mobile ?? '',
    email: employee?.email ?? '',
    roleKeys: employee?.roleKeys ?? [],
    departmentCode: employee?.departmentCode ?? null,
    designationCode: employee?.designationCode ?? null,
    gradeCode: employee?.gradeCode ?? null,
    employmentTypeCode: employee?.employmentTypeCode ?? null,
    joiningDate: employee?.joiningDate ?? '',
  }));
  const [territory, setTerritory] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [teamId, setTeamId] = useState('');
  // §11.2: GET /admin/employees/next-code previews the automatic ID (null = automatic IDs off → the code is required).
  const next = useStudioCached('p7-emp-next-code', () => employeesApi.nextCode(), !employee && p.employeeCreate);
  const roles = useStudioCached('p7-grantable-roles', () => orgAdminApi.roles().then((rows) => rows.filter((r) => !r.status || r.status === 'ACTIVE' || r.status === 'RECONFIRMATION_REQUIRED')), !employee);
  const teams = useStudioCached('p7-teams', () => teamsApi.list(), !employee && p.teamView);
  const autoOff = !employee && next.data !== undefined && next.data !== null && next.data.employeeCode === null;
  const [custom, setCustom] = useState<Record<string, unknown>>(employee?.customData ?? {});
  const [customBad, setCustomBad] = useState(false);
  const uploads = useUploadGuard();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [serverErrs, setServerErrs] = useState<FieldError[]>([]);
  const cf = useCustomSchema('user');
  const set = (patch: Partial<FormState>) => setV((x) => ({ ...x, ...patch }));
  const fieldError = useMemo(() => {
    const e: Record<string, string> = {};
    if (!v.name.trim()) e.name = t('common.required');
    if (!employee && !MOBILE.test(v.mobile)) e.mobile = t('p7.emp.mobileHint');
    if (!employee && v.roleKeys.length === 0) e.roleKeys = t('common.required');
    if (autoOff && !v.employeeCode?.trim()) e.employeeCode = t('common.required');
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) e.email = t('p7.emp.emailHint');
    if (employee && !reason.trim()) e.reason = t('common.required');
    return e;
  }, [v, reason, employee, autoOff]);
  /** 409 DUPLICATE names the field (`details.field`; the mock also sends `details.path`). */
  const conflictPath = error instanceof ApiError && error.status === 409 ? ((error.details as { field?: string; path?: string } | undefined)?.field ?? (error.details as { path?: string } | undefined)?.path ?? null) : null;
  const submit = async () => {
    setTried(true);
    if (!uploads.check() || Object.keys(fieldError).length || customBad) return;
    setBusy(true);
    setError(null);
    try {
      const profile: EmployeeProfileInput = { departmentCode: v.departmentCode ?? null, designationCode: v.designationCode ?? null, gradeCode: v.gradeCode ?? null, employmentTypeCode: v.employmentTypeCode ?? null, joiningDate: v.joiningDate || null };
      const customData = cf.schema ? { customData: custom } : {};
      const saved = employee
        ? await employeesApi.update(employee.id, { name: v.name.trim(), email: v.email?.trim() || null, profile, ...customData, version: employee.version, reason })
        : await employeesApi.create({
            employeeCode: v.employeeCode?.trim() || null,
            name: v.name.trim(),
            mobile: v.mobile,
            email: v.email?.trim() || null,
            roleKeys: v.roleKeys,
            profile,
            ...(territory.id ? { territories: { primaryNodeId: territory.id, additionalNodeIds: [] } } : {}),
            ...(teamId ? { teamId } : {}),
            ...customData,
          });
      invalidateStudio();
      toast.success(employee ? t('p7.saved') : t('p7.emp.created', { name: saved.name, code: saved.employeeCode }));
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError(e);
      setServerErrs(serverFieldErrors(e, 'customData.'));
    } finally {
      setBusy(false);
    }
  };
  const show = (k: string) => (tried ? (fieldError[k] ?? (conflictPath === k && error instanceof ApiError ? error.message : null)) : null);
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={employee ? t('p7.emp.editOf', { name: employee.name }) : t('p7.emp.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} data-testid="p7-emp-save">
            {t('p7.save')}
          </Button>
        </>
      }
    >
      <FormErrors error={error}>
      <div className="space-y-3" data-testid="p7-emp-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('p7.emp.code')} required={autoOff} hint={employee ? t('p7.emp.codeLocked') : autoOff ? t('p7.emp.codeManual') : next.data?.employeeCode ? t('p7.emp.codeNext', { code: next.data.employeeCode }) : t('p7.emp.codeHint')} error={show('employeeCode')}>
            <Input value={v.employeeCode ?? ''} disabled={Boolean(employee)} onChange={(e) => set({ employeeCode: e.target.value })} data-testid="p7-emp-code" />
          </Field>
          <Field label={t('p7.name')} required error={show('name')}>
            <Input value={v.name} onChange={(e) => set({ name: e.target.value })} data-testid="p7-emp-name" />
          </Field>
          <Field label={t('p7.emp.mobile')} required={!employee} hint={employee ? t('p7.emp.mobileLocked') : undefined} error={show('mobile')}>
            <Input value={v.mobile} disabled={Boolean(employee)} inputMode="numeric" maxLength={10} onChange={(e) => set({ mobile: e.target.value.replace(/\D/g, '') })} data-testid="p7-emp-mobile" />
          </Field>
          <Field label={t('p7.emp.email')} error={show('email')}>
            <Input type="email" value={v.email ?? ''} onChange={(e) => set({ email: e.target.value })} data-testid="p7-emp-email" />
          </Field>
          <MasterSelect listKey="department" label={t('p7.emp.department')} value={v.departmentCode} onChange={(x) => set({ departmentCode: x })} testId="p7-emp-dept" />
          <MasterSelect listKey="designation" label={t('p7.emp.designation')} value={v.designationCode} onChange={(x) => set({ designationCode: x })} testId="p7-emp-desig" />
          <MasterSelect listKey="grade" label={t('p7.emp.grade')} value={v.gradeCode} onChange={(x) => set({ gradeCode: x })} />
          <MasterSelect listKey="employment_type" label={t('p7.emp.employmentType')} value={v.employmentTypeCode ?? null} onChange={(x) => set({ employmentTypeCode: x })} />
          <Field label={t('p7.emp.joining')} path="profile.joiningDate">
            <Input type="date" value={v.joiningDate ?? ''} onChange={(e) => set({ joiningDate: e.target.value })} data-testid="p7-emp-joining" />
          </Field>
        </div>
        {!employee && (
          <div className="grid gap-3 sm:grid-cols-2" data-testid="p7-emp-access">
            <Field label={t('p7.emp.roles')} required error={show('roleKeys')} className="sm:col-span-2">
              <MultiSelect value={v.roleKeys} onChange={(x) => set({ roleKeys: x })} options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.name }))} placeholder={t('p7.emp.pickRoles')} />
            </Field>
            <TerritorySelect label={t('p7.emp.primaryTerritory')} value={territory.id} name={territory.name} onChange={(id, name) => setTerritory({ id, name })} testId="p7-emp-form-node" />
            {p.teamView && (
              <Field label={t('p7.emp.team')}>
                <Select value={teamId} onChange={setTeamId} options={(teams.data ?? []).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} placeholder={t('p7.none')} />
              </Field>
            )}
          </div>
        )}
        {cf.schema && (
          <fieldset className="rounded-xl border border-line p-3" data-testid="p7-emp-custom">
            <legend className="px-1 text-[13px] font-medium text-ink-2">{t('p7.customFields')}</legend>
            <FormRenderer schema={cf.schema} values={custom} onChange={setCustom} loadOptions={loadOptions} showAllErrors={tried} serverErrors={serverErrs} idPrefix="empcf" onEvaluate={(ev) => setCustomBad(ev.errors.length > 0)} onPendingChange={uploads.onPendingChange} />
              <UploadGuardMessage message={uploads.message} className="mt-2" />
          </fieldset>
        )}
        {employee && (
          <Field label={t('p7.reason')} required error={show('reason')}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-emp-reason" />
          </Field>
        )}
        <ActionError error={error} />
      </div>
      </FormErrors>
    </Dialog>
  );
}
