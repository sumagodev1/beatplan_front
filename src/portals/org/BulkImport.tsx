import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, ArrowRight, CheckCircle2, Download, FileSpreadsheet, FileUp, History, Lock, Upload, Wand2 } from 'lucide-react';
import type { Employee, HierarchyNode, ImportJob, Tenant, Workspace } from '@/types';
import { useMe, usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { activeAssignments, checkAssign, levelNoOf, quotaFor, treeNodes } from '@/lib/hierarchy';
import { fmtDateTime, todayISO } from '@/lib/time';
import { cn, downloadText, toCsv, uid } from '@/lib/utils';
import { Badge, Button, Callout, Card, CardHeader, Checkbox, DataTable, PageHeader, Panel, Select, StatCard, StatusBadge, StepperBar, type Column } from '@/components/ui';
import { createEmployee, EMAIL_RE, licenceInfo, MOBILE_RE, updateEmployee, type EmployeeInput } from '@/features/org-admin/employeeOps';

interface Target {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
  hint?: string;
}

const TARGETS: Target[] = [
  { key: 'employeeCode', label: 'Employee code', required: true, aliases: ['employeecode', 'code', 'empcode', 'employeeid', 'empid'] },
  { key: 'fullName', label: 'Full name', required: true, aliases: ['fullname', 'name', 'employeename'] },
  { key: 'mobile', label: 'Mobile', required: true, aliases: ['mobile', 'mobileno', 'mobilenumber', 'phone'] },
  { key: 'email', label: 'Email', aliases: ['email', 'emailid', 'mail'] },
  { key: 'designation', label: 'Designation', required: true, aliases: ['designation', 'title', 'jobtitle'] },
  { key: 'department', label: 'Department', aliases: ['department', 'dept'] },
  { key: 'grade', label: 'Grade', aliases: ['grade', 'band'] },
  { key: 'roles', label: 'Roles', required: true, aliases: ['roles', 'role'], hint: 'Role names, separated by |' },
  { key: 'orgNode', label: 'Org node', aliases: ['orgnode', 'node', 'nodecode', 'position', 'reportingnode'], hint: 'Node code or name' },
  { key: 'territories', label: 'Territories', aliases: ['territories', 'territory', 'territorycodes'], hint: 'Codes or names, separated by |' },
  { key: 'workMode', label: 'Work mode', aliases: ['workmode', 'mode'], hint: 'FIELD / OFFICE / HYBRID' },
  { key: 'shift', label: 'Shift', aliases: ['shift', 'shiftname'] },
  { key: 'city', label: 'City', aliases: ['city', 'basecity', 'location'] },
  { key: 'joinedOn', label: 'Joined on', aliases: ['joinedon', 'doj', 'dateofjoining', 'joiningdate'], hint: 'YYYY-MM-DD' },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

type Step = 0 | 1 | 2 | 3;

interface RowResult {
  line: number;
  values: Record<string, string>;
  action: 'CREATE' | 'UPDATE' | 'ERROR';
  errors: string[];
  warnings: string[];
  input?: EmployeeInput;
  existingId?: string;
}

function findNode(ws: Workspace, tree: 'ORG_REPORTING' | 'TERRITORY', ref: string): HierarchyNode | undefined {
  const r = ref.trim().toLowerCase();
  if (!r) return undefined;
  const nodes = treeNodes(ws, tree);
  return nodes.find((n) => n.code.toLowerCase() === r) ?? nodes.find((n) => n.name.toLowerCase() === r);
}

function validateRows(ws: Workspace, tenant: Tenant, rows: Record<string, string>[], updateExisting: boolean): RowResult[] {
  const lic = licenceInfo(ws, tenant);
  let licLeft = lic.remaining;
  const seenCode = new Map<string, number>();
  const seenMobile = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  const nodeAdds = new Map<string, number>();
  const levelAdds = new Map<string, number>();
  const active = activeAssignments(ws);
  const roles = ws.roles.filter((r) => r.isActive);
  const grades = new Set(ws.expensePolicies.map((p) => p.grade));

  return rows.map((v, i) => {
    const line = i + 2; // header is line 1
    const errors: string[] = [];
    const warnings: string[] = [];
    for (const t of TARGETS) if (t.required && !v[t.key]?.trim()) errors.push(`${t.label} is required`);
    const code = (v.employeeCode ?? '').trim().toUpperCase();
    const mobile = (v.mobile ?? '').replace(/\D/g, '');
    const email = (v.email ?? '').trim();
    const existing: Employee | undefined = code ? ws.employees.find((e) => e.employeeCode.toUpperCase() === code) : undefined;
    let action: RowResult['action'] = existing ? 'UPDATE' : 'CREATE';
    if (existing && !updateExisting) errors.push(`Employee code ${code} already exists (enable “Update existing” to modify)`);
    if (code) {
      if (seenCode.has(code)) errors.push(`Duplicate employee code — also on line ${seenCode.get(code)}`);
      else seenCode.set(code, line);
    }
    if (v.mobile?.trim()) {
      if (!MOBILE_RE.test(mobile)) errors.push(`Invalid mobile “${v.mobile}” — 10 digits starting 6–9`);
      else {
        const other = ws.employees.find((e) => e.mobile === mobile && e.id !== existing?.id);
        if (other) errors.push(`Mobile already registered to ${other.fullName} (${other.employeeCode})`);
        if (seenMobile.has(mobile)) errors.push(`Duplicate mobile — also on line ${seenMobile.get(mobile)}`);
        else seenMobile.set(mobile, line);
      }
    }
    if (email) {
      if (!EMAIL_RE.test(email)) errors.push(`Invalid email “${email}”`);
      else {
        const other = ws.employees.find((e) => e.email.toLowerCase() === email.toLowerCase() && e.id !== existing?.id);
        if (other) errors.push(`Email already used by ${other.fullName}`);
        const k = email.toLowerCase();
        if (seenEmail.has(k)) errors.push(`Duplicate email — also on line ${seenEmail.get(k)}`);
        else seenEmail.set(k, line);
      }
    }
    const roleNames = (v.roles ?? '').split(/[|;]/).map((s) => s.trim()).filter(Boolean);
    const roleIds: string[] = [];
    for (const rn of roleNames) {
      const r = roles.find((x) => x.name.toLowerCase() === rn.toLowerCase());
      if (r) roleIds.push(r.id);
      else errors.push(`Unknown role “${rn}”`);
    }
    let orgNodeId: string | null = existing?.orgNodeId ?? null;
    if (v.orgNode?.trim()) {
      const n = findNode(ws, 'ORG_REPORTING', v.orgNode);
      if (!n) errors.push(`Unknown org node “${v.orgNode}”`);
      else {
        orgNodeId = n.id;
        if (n.id !== existing?.orgNodeId) {
          const q = quotaFor(tenant, 'ORG_REPORTING', levelNoOf(ws, n.levelId));
          const onNode = new Set(active.filter((a) => a.nodeId === n.id).map((a) => a.userId)).size + (nodeAdds.get(n.id) ?? 0);
          const levelNodeIds = new Set(ws.nodes.filter((x) => x.levelId === n.levelId && x.isActive).map((x) => x.id));
          const inLevel = new Set(active.filter((a) => levelNodeIds.has(a.nodeId)).map((a) => a.userId)).size + (levelAdds.get(n.levelId) ?? 0);
          const base = checkAssign(ws, tenant, n.id, existing?.id ?? '__new__');
          if (base) errors.push(`Quota exceeded at “${n.name}”: ${base.replace(/^Quota: /, '')}`);
          else if (q?.maxUsersPerNode != null && onNode >= q.maxUsersPerNode) errors.push(`Quota exceeded at “${n.name}”: max ${q.maxUsersPerNode} per node (earlier rows in this file fill it)`);
          else if (q?.maxUsersInLevel != null && inLevel >= q.maxUsersInLevel) errors.push(`Quota exceeded: max ${q.maxUsersInLevel} users on this level`);
          else if (errors.length === 0) {
            nodeAdds.set(n.id, (nodeAdds.get(n.id) ?? 0) + 1);
            levelAdds.set(n.levelId, (levelAdds.get(n.levelId) ?? 0) + 1);
          }
        }
      }
    } else if (!existing) warnings.push('No org node — employee will be unplaced');
    const territoryNodeIds: string[] = [];
    for (const t of (v.territories ?? '').split(/[|;]/).map((s) => s.trim()).filter(Boolean)) {
      const n = findNode(ws, 'TERRITORY', t);
      if (n) territoryNodeIds.push(n.id);
      else errors.push(`Unknown territory “${t}”`);
    }
    const modeRaw = (v.workMode ?? '').trim().toUpperCase();
    const workMode = (['FIELD', 'OFFICE', 'HYBRID'].includes(modeRaw) ? modeRaw : existing?.workMode ?? 'FIELD') as Employee['workMode'];
    if (modeRaw && !['FIELD', 'OFFICE', 'HYBRID'].includes(modeRaw)) warnings.push(`Unknown work mode “${v.workMode}” — using ${workMode}`);
    const shift = ws.shifts.find((s) => s.name.toLowerCase() === (v.shift ?? '').trim().toLowerCase()) ?? ws.shifts.find((s) => s.id === existing?.shiftId) ?? ws.shifts.find((s) => s.appliesTo === (workMode === 'OFFICE' ? 'OFFICE' : 'FIELD')) ?? ws.shifts[0];
    if (v.shift?.trim() && shift?.name.toLowerCase() !== v.shift.trim().toLowerCase()) warnings.push(`Unknown shift “${v.shift}” — using ${shift?.name}`);
    let grade = (v.grade ?? '').trim().toUpperCase() || existing?.grade || ws.expensePolicies[0]?.grade || 'G1';
    if (!grades.has(grade)) {
      warnings.push(`Unknown grade “${v.grade}” — using ${ws.expensePolicies[0]?.grade}`);
      grade = ws.expensePolicies[0]?.grade ?? 'G1';
    }
    const joinedOn = /^\d{4}-\d{2}-\d{2}$/.test(v.joinedOn ?? '') ? v.joinedOn : existing?.joinedOn ?? todayISO();
    if (v.joinedOn && !/^\d{4}-\d{2}-\d{2}$/.test(v.joinedOn)) warnings.push(`Unreadable joining date “${v.joinedOn}” — using today`);

    if (errors.length === 0 && action === 'CREATE') {
      if (licLeft <= 0) errors.push(`Licence limit reached (${lic.limit} users on the ${tenant.planId.toLowerCase()} plan)`);
      else licLeft--;
    }
    if (errors.length) action = 'ERROR';
    const input: EmployeeInput = {
      fullName: (v.fullName ?? '').trim(),
      employeeCode: code,
      mobile,
      email,
      designation: (v.designation ?? '').trim(),
      department: (v.department ?? '').trim() || existing?.department || 'Sales',
      grade,
      roleIds,
      orgNodeId,
      territoryNodeIds: territoryNodeIds.length ? territoryNodeIds : existing?.territoryNodeIds ?? [],
      shiftId: shift?.id ?? '',
      workMode,
      city: (v.city ?? '').trim() || existing?.city || ws.company.city,
      joinedOn,
      language: existing?.language ?? ws.localization.language,
    };
    return { line, values: v, action, errors, warnings, input, existingId: existing?.id };
  });
}

export default function BulkImportPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>(0);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [updateExisting, setUpdateExisting] = useState(false);
  const [filter, setFilter] = useState<'all' | 'errors' | 'ok'>('all');
  const [lastJob, setLastJob] = useState<ImportJob | null>(null);
  const [lastErrors, setLastErrors] = useState<RowResult[]>([]);
  const canImport = perms.has('employee.record.import');
  const lic = licenceInfo(ws, tenant);

  const exampleRole = ws.roles.find((r) => r.isActive && !r.isSystem && r.dataScope === 'OWN') ?? ws.roles.find((r) => !r.isSystem && r.isActive);
  const exampleNode = treeNodes(ws, 'ORG_REPORTING').find((n) => !checkAssign(ws, tenant, n.id, '__new__'));

  const loadText = (name: string, text: string) => {
    const rows = parseCsv(text.replace(/^\uFEFF/, ''));
    if (rows.length < 2) return toast.error('Nothing to import', 'The file needs a header row and at least one data row.');
    const hdr = rows[0];
    const auto: Record<string, string> = {};
    for (const t of TARGETS) {
      const h = hdr.find((x) => t.aliases.includes(norm(x)) || norm(x) === norm(t.label));
      if (h) auto[t.key] = h;
    }
    setFileName(name);
    setHeaders(hdr);
    setData(rows.slice(1));
    setMapping(auto);
    setStep(1);
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) return toast.error('Upload a .csv file', 'Save the Excel sheet as CSV (UTF-8). XLSX parsing is done server-side in production.');
    const reader = new FileReader();
    reader.onload = () => loadText(f.name, String(reader.result ?? ''));
    reader.readAsText(f);
  };

  const templateCsv = () =>
    [
      TARGETS.map((t) => t.label).join(','),
      ['NEW1001', 'Asha Verma', '9812345670', 'asha.verma@example.com', 'Sales Executive', 'Sales', 'G2', exampleRole?.name ?? 'Field Executive', exampleNode?.code ?? '', '', 'FIELD', ws.shifts[0]?.name ?? '', ws.company.city, todayISO()].join(','),
    ].join('\n');

  const sampleCsv = () => {
    const existing = ws.employees.find((e) => e.status === 'ACTIVE' && e.roleIds.includes(exampleRole?.id ?? '')) ?? ws.employees[1] ?? ws.employees[0];
    const full = treeNodes(ws, 'ORG_REPORTING').find((n) => checkAssign(ws, tenant, n.id, '__new__'));
    const open = treeNodes(ws, 'ORG_REPORTING').filter((n) => !checkAssign(ws, tenant, n.id, '__new__'));
    const terr = treeNodes(ws, 'TERRITORY').at(-1);
    const r = exampleRole?.name ?? 'Field Executive';
    const fs = ws.shifts.find((x) => x.appliesTo === 'FIELD')?.name ?? ws.shifts[0]?.name ?? '';
    const p = ws.company.employeeIdPrefix;
    const rows = [
      [`${p}8001`, 'Kiran Bhosale', '9876501234', 'kiran.bhosale@example.com', 'Sales Executive', 'Sales', 'G2', r, open[0]?.code ?? '', terr?.code ?? '', 'FIELD', fs, ws.company.city, todayISO()],
      [`${p}8002`, 'Meera Pillai', '9876501235', 'meera.pillai@example.com', 'Sales Executive', 'Sales', 'G2', r, open[1]?.code ?? '', '', 'FIELD', fs, ws.company.city, todayISO()],
      [`${p}8003`, 'Rohit Sawant', '9876501236', '', 'Merchandiser', 'Sales', 'G1', r, '', '', 'FIELD', '', ws.company.city, todayISO()],
      [`${p}8004`, 'Farhan Shaikh', existing.mobile, 'farhan@example.com', 'Sales Executive', 'Sales', 'G2', r, '', '', 'FIELD', '', ws.company.city, todayISO()],
      [`${p}8005`, 'Neha Joshi', '12345', 'neha.joshi@example.com', 'Sales Executive', 'Sales', 'G2', r, '', '', 'FIELD', '', ws.company.city, todayISO()],
      [`${p}8006`, 'Sunil Rao', '9876501239', 'sunil.rao@example.com', 'Area Wizard', 'Sales', 'G3', 'Regional Wizard', '', '', 'FIELD', '', ws.company.city, todayISO()],
      [`${p}8007`, '', '9876501240', '', 'Sales Executive', 'Sales', 'G2', r, '', '', 'FIELD', '', ws.company.city, todayISO()],
      [`${p}8001`, 'Kiran B. (duplicate row)', '9876501241', '', 'Sales Executive', 'Sales', 'G2', r, '', '', 'FIELD', '', ws.company.city, todayISO()],
      [`${p}8009`, 'Pooja Kale', '9876501242', 'pooja.kale@example.com', 'Sales Executive', 'Sales', 'G2', r, full?.code ?? 'UNKNOWN-NODE', '', 'FIELD', '', ws.company.city, todayISO()],
      [existing.employeeCode, existing.fullName, existing.mobile, existing.email, `Senior ${existing.designation}`, existing.department, existing.grade, existing.roleIds.map((id) => ws.roles.find((x) => x.id === id)?.name).join('|'), '', '', existing.workMode, '', existing.city, existing.joinedOn],
    ];
    return [TARGETS.map((t) => t.label).join(','), ...rows.map((x) => x.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))].join('\n');
  };

  const mappedRows = useMemo(
    () =>
      data.map((r) => {
        const o: Record<string, string> = {};
        for (const t of TARGETS) {
          const h = mapping[t.key];
          const idx = h ? headers.indexOf(h) : -1;
          o[t.key] = idx >= 0 ? r[idx] ?? '' : '';
        }
        return o;
      }),
    [data, mapping, headers],
  );
  const results = useMemo(() => (step >= 2 ? validateRows(ws, tenant, mappedRows, updateExisting) : []), [step, ws, tenant, mappedRows, updateExisting]);
  const okRows = results.filter((r) => r.action !== 'ERROR');
  const errRows = results.filter((r) => r.action === 'ERROR');
  const missingRequired = TARGETS.filter((t) => t.required && !mapping[t.key]);

  const commit = () => {
    const created = okRows.filter((r) => r.action === 'CREATE').length;
    const updated = okRows.filter((r) => r.action === 'UPDATE').length;
    const job: ImportJob = { id: uid('imp'), fileName, at: new Date().toISOString(), by: me.fullName, totalRows: results.length, created, updated, failed: errRows.length, status: okRows.length === 0 ? 'FAILED' : errRows.length ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED' };
    const ok = mutateWs(
      (d) => {
        const ctx = { actor: me.fullName, tenant };
        for (const r of okRows) {
          if (r.action === 'UPDATE' && r.existingId) updateEmployee(d, ctx, r.existingId, r.input!);
          else createEmployee(d, ctx, r.input!);
        }
        d.importJobs.unshift(job);
      },
      { audit: { module: 'Employees', action: 'employee.imported', target: fileName, after: { created, updated, failed: errRows.length, rows: results.length } } },
    );
    if (ok) {
      setLastJob(job);
      setLastErrors(errRows);
      setStep(3);
      toast.success(`Import finished — ${created} created, ${updated} updated`, errRows.length ? `${errRows.length} row(s) skipped with errors. Download the error report to fix them.` : 'Invitations queued (simulated).');
    }
  };

  const errorReport = (rows: RowResult[]) => {
    const csv = toCsv(
      rows.map((r) => ({ line: r.line, ...r.values, errors: r.errors.join(' | ') })),
      [{ key: 'line', label: 'Line' }, ...TARGETS.map((t) => ({ key: t.key, label: t.label })), { key: 'errors', label: 'Errors' }],
    );
    downloadText(`import_errors_${fileName.replace(/\.csv$/i, '') || 'file'}.csv`, csv, 'text/csv');
  };

  const reset = () => {
    setStep(0);
    setFileName('');
    setHeaders([]);
    setData([]);
    setMapping({});
    setFilter('all');
  };

  const resultCols: Column<RowResult>[] = [
    { key: 'line', header: 'Line', cell: (r) => <span className="tabular text-ink-3">{r.line}</span>, sortValue: (r) => r.line, width: '60px' },
    { key: 'action', header: 'Result', cell: (r) => (r.action === 'ERROR' ? <Badge tone="red">Error</Badge> : r.action === 'UPDATE' ? <Badge tone="sky">Update</Badge> : <Badge tone="green">Create</Badge>), sortValue: (r) => r.action },
    { key: 'code', header: 'Code', cell: (r) => <span className="font-mono text-xs">{r.values.employeeCode || '—'}</span>, sortValue: (r) => r.values.employeeCode },
    { key: 'name', header: 'Name', cell: (r) => r.values.fullName || <span className="text-ink-4">—</span>, sortValue: (r) => r.values.fullName },
    { key: 'mobile', header: 'Mobile', cell: (r) => <span className="tabular">{r.values.mobile || '—'}</span>, hideBelow: 'md', sortable: false },
    { key: 'roles', header: 'Roles', cell: (r) => <span className="text-xs">{r.values.roles || '—'}</span>, hideBelow: 'lg', sortable: false },
    {
      key: 'issues',
      header: 'Issues',
      sortable: false,
      cell: (r) =>
        r.errors.length || r.warnings.length ? (
          <ul className="space-y-0.5 text-xs">
            {r.errors.map((e, i) => (
              <li key={i} className="text-red-700">
                • {e}
              </li>
            ))}
            {r.warnings.map((w, i) => (
              <li key={`w${i}`} className="text-amber-700">
                • {w}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-xs text-emerald-700">Valid</span>
        ),
    },
  ];

  const historyCols: Column<ImportJob>[] = [
    { key: 'fileName', header: 'File', cell: (j) => <span className="flex items-center gap-1.5"><FileSpreadsheet size={14} className="text-ink-4" />{j.fileName}</span> },
    { key: 'at', header: 'When', cell: (j) => fmtDateTime(j.at), sortValue: (j) => j.at },
    { key: 'by', header: 'By', cell: (j) => j.by, hideBelow: 'md' },
    { key: 'totalRows', header: 'Rows', align: 'right' },
    { key: 'created', header: 'Created', align: 'right' },
    { key: 'updated', header: 'Updated', align: 'right', hideBelow: 'md' },
    { key: 'failed', header: 'Failed', align: 'right', cell: (j) => <span className={j.failed ? 'text-red-700' : undefined}>{j.failed}</span> },
    { key: 'status', header: 'Status', cell: (j) => <StatusBadge status={j.status} /> },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: term.employees, to: '/org/employees' }, { label: 'Bulk import' }]}
        title="Bulk employee import"
        icon={Upload}
        description="Upload a CSV, map its columns, review row-level validation (duplicates, roles, nodes, quotas, licences) and commit only the valid rows."
        actions={
          <Button icon={Download} onClick={() => downloadText('employee_import_template.csv', templateCsv(), 'text/csv')}>
            Download template
          </Button>
        }
      />
      {!canImport && (
        <Callout tone="warning" icon={Lock} className="mb-4">
          You can review files, but committing an import requires the <span className="font-mono">employee.record.import</span> permission.
        </Callout>
      )}

      <Card className="mb-4">
        <StepperBar steps={['Upload file', 'Map columns', 'Validate & review', 'Done']} current={step} />
      </Card>

      {step === 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <div
              className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-line-strong px-6 py-12 text-center"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onFile(e.dataTransfer.files[0]);
              }}
            >
              <FileUp size={28} className="mb-3 text-ink-4" />
              <p className="text-sm font-medium">Drop a CSV file here</p>
              <p className="mt-1 text-xs text-ink-3">UTF-8 CSV with a header row · up to 5,000 rows</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()}>
                  Choose file
                </Button>
                <Button icon={Wand2} onClick={() => loadText('sample_new_joiners.csv', sampleCsv())}>
                  Use sample file
                </Button>
              </div>
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? undefined)} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Before you import" />
            <ul className="space-y-2 text-[13px] text-ink-2">
              <li>• Required: employee code, full name, mobile (OTP login), designation and at least one role.</li>
              <li>• Roles must match existing role names; several are separated with “|”.</li>
              <li>• Org node accepts a node code or name and is checked against Super Admin hierarchy quotas.</li>
              <li>• New users consume licences — {lic.limit === null ? 'unlimited on this plan' : `${lic.remaining} of ${lic.limit} left`}.</li>
              <li>• Existing codes can update records when “Update existing” is enabled.</li>
            </ul>
          </Card>
        </div>
      )}

      {step === 1 && (
        <Panel
          title={`Map columns · ${fileName}`}
          description={`${data.length} data rows · ${headers.length} columns detected`}
          actions={
            <>
              <Button size="sm" icon={ArrowLeft} onClick={reset}>
                Back
              </Button>
              <Button size="sm" variant="primary" iconRight={ArrowRight} disabled={missingRequired.length > 0} onClick={() => setStep(2)} title={missingRequired.length ? `Map: ${missingRequired.map((t) => t.label).join(', ')}` : undefined}>
                Validate
              </Button>
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
                  <th className="px-4 py-2 font-medium">Beatplan field</th>
                  <th className="px-4 py-2 font-medium">Column in your file</th>
                  <th className="px-4 py-2 font-medium">Sample values</th>
                </tr>
              </thead>
              <tbody>
                {TARGETS.map((t) => (
                  <tr key={t.key} className="border-b border-line last:border-0">
                    <td className="px-4 py-2">
                      <span className="font-medium">{t.label}</span>
                      {t.required && <span className="ml-0.5 text-red-600">*</span>}
                      {t.hint && <span className="block text-xs text-ink-3">{t.hint}</span>}
                    </td>
                    <td className="px-4 py-2">
                      <Select selectSize="sm" value={mapping[t.key] ?? ''} onChange={(h) => setMapping((m) => ({ ...m, [t.key]: h }))} placeholder="— not mapped —" options={headers} className="w-52" invalid={t.required && !mapping[t.key]} />
                    </td>
                    <td className="px-4 py-2 text-xs text-ink-3">
                      {mappedRows
                        .slice(0, 3)
                        .map((r) => r[t.key])
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {step === 2 && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Rows in file" value={results.length} />
            <StatCard label="Will be created" value={okRows.filter((r) => r.action === 'CREATE').length} hint={lic.limit === null ? 'Unlimited licences' : `${lic.remaining} licence(s) available`} />
            <StatCard label="Will be updated" value={okRows.filter((r) => r.action === 'UPDATE').length} />
            <StatCard label="Rows with errors" value={errRows.length} hint="Skipped on commit" onClick={() => setFilter('errors')} />
          </div>
          <Panel
            title="Validation preview (dry run — nothing saved yet)"
            actions={
              <>
                <Checkbox checked={updateExisting} onChange={setUpdateExisting} label="Update existing (match on code)" />
                <Select selectSize="sm" value={filter} onChange={(v) => setFilter(v as typeof filter)} options={[{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'Errors only' }, { value: 'ok', label: 'Valid only' }]} className="w-32" />
                <Button size="sm" icon={Download} disabled={errRows.length === 0} onClick={() => errorReport(errRows)}>
                  Error report
                </Button>
                <Button size="sm" icon={ArrowLeft} onClick={() => setStep(1)}>
                  Mapping
                </Button>
                <Button size="sm" variant="primary" icon={CheckCircle2} disabled={okRows.length === 0 || !canImport} onClick={commit}>
                  Import {okRows.length} valid row{okRows.length === 1 ? '' : 's'}
                </Button>
              </>
            }
          >
            <DataTable rows={results.filter((r) => (filter === 'errors' ? r.action === 'ERROR' : filter === 'ok' ? r.action !== 'ERROR' : true))} columns={resultCols} rowKey={(r) => String(r.line)} pageSize={25} rowClassName={(r) => cn(r.action === 'ERROR' && 'bg-red-50/40')} emptyTitle="No rows in this view" />
          </Panel>
        </>
      )}

      {step === 3 && lastJob && (
        <Card className="mb-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 size={22} className="mt-0.5 text-emerald-600" />
              <div>
                <h3 className="text-[15px] font-semibold">Import {lastJob.status === 'COMPLETED' ? 'completed' : lastJob.status === 'FAILED' ? 'failed' : 'completed with errors'}</h3>
                <p className="text-[13px] text-ink-2">
                  {lastJob.created} created · {lastJob.updated} updated · {lastJob.failed} failed from {lastJob.totalRows} rows in {lastJob.fileName}. New {term.employees.toLowerCase()} are “Invited” until they sign in (invites simulated).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {lastErrors.length > 0 && (
                <Button icon={Download} onClick={() => errorReport(lastErrors)}>
                  Error report
                </Button>
              )}
              <Button onClick={reset}>Import another file</Button>
              <Button variant="primary" onClick={() => navigate('/org/employees?status=INVITED')}>
                View {term.employees.toLowerCase()}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {(step === 0 || step === 3) && (
        <Panel className="mt-4" title={<span className="flex items-center gap-2"><History size={15} className="text-ink-3" />Import history</span>}>
          <DataTable rows={ws.importJobs} columns={historyCols} rowKey={(j) => j.id} initialSort={{ key: 'at', dir: 'desc' }} pageSize={8} emptyTitle="No imports yet" />
        </Panel>
      )}
    </>
  );
}
