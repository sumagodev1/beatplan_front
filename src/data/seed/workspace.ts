/**
 * Deterministic tenant workspace generator. Builds a complete, internally consistent tenant from
 * its Industry Blueprint so every portal has realistic data. Approval requests are created through
 * the real Approval Engine so routing reflects the generated hierarchy.
 */
import type {
  ApprovalRequest,
  AttendanceRecord,
  AuditEntry,
  BeatPlan,
  BeatStop,
  Blueprint,
  Customer,
  CustomerClass,
  Device,
  Employee,
  EntityRecord,
  ExpenseClaim,
  ExpenseItem,
  FieldDef,
  HierarchyLevel,
  HierarchyNode,
  LatLng,
  LeaveRequest,
  LiveLocation,
  NodeAssignment,
  Role,
  Task,
  Tenant,
  TreeKey,
  Visit,
  Workspace,
} from '@/types';
import { ALL_STATIC_PERMISSIONS, ANALYST_PERMS, ENTITY_ACTIONS, FINANCE_PERMS, HR_PERMS, entityPerm } from '../permissions';
import { getBlueprint } from '../blueprints';
import { coreWorkflows } from '../builders';
import { CORE_KPIS, DEFAULT_CHANNELS, EXPENSE_POLICIES, LEAVE_TYPES, MISSED_REASONS, NOTIFICATION_EVENTS, TASK_CATEGORIES, defaultApprovalRules, holidaysForYear } from './defaults';
import { presetFor, type CityDef } from './geography';
import { DEVICE_MODELS, customerName, personName } from './names';
import { createApproval } from '@/lib/approvals';
import { snapshotBundle } from '@/lib/config';
import { isFieldVisible } from '@/lib/forms';
import { offsetM, polygonAround } from '@/lib/geo';
import { notify } from '@/lib/notify';
import { DEFAULT_POLICIES } from '@/lib/policy';
import { createRng, type Rng } from '@/lib/random';
import { buildTerminology } from '@/lib/terminology';
import { addDays, addMinutes, atTime, dateRange, dayOfWeek, getDemoDate, now, nowISO, startOfWeek } from '@/lib/time';
import { clamp, hashString, slugify, uniq } from '@/lib/utils';

/** Seeded timestamps must never lie in the future relative to the demo clock. */
function notAfterNow(iso: string, minutesBefore = 40): string {
  const n = nowISO();
  return iso > n ? addMinutes(n, -minutesBefore) : iso;
}

export type WorkspaceProfile = 'FULL' | 'MEDIUM' | 'EMPTY';

const ROLE_COLORS = ['#7c3aed', '#0891b2', '#2563eb', '#16a34a', '#db2777', '#ea580c', '#ca8a04', '#475569'];

const hm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.round(minutes % 60)).padStart(2, '0')}`;

function sampleValue(f: FieldDef, rng: Rng, today: string, refs: Record<string, string[]>): unknown {
  switch (f.type) {
    case 'text': {
      if (f.key === 'gstin') return `27${String.fromCharCode(65 + rng.int(0, 25))}${String.fromCharCode(65 + rng.int(0, 25))}PFU${rng.int(1000, 9999)}F1Z${rng.int(1, 9)}`;
      if (f.key === 'qualification') return rng.pick(['MBBS', 'MBBS, MD', 'MBBS, DNB', 'MBBS, MS']);
      if (f.key === 'registration_no') return `MMC-${rng.int(40000, 99999)}`;
      if (f.key === 'drug_license_no') return `MH-PZ-${rng.int(100000, 999999)}`;
      if (f.key === 'clinic_timings') return rng.pick(['10:00–13:00, 18:00–21:00', '09:00–14:00', '17:00–21:30']);
      if (f.key.includes('no') || f.key.includes('code') || f.key.endsWith('_ref')) return `${f.key.slice(0, 3).toUpperCase()}-${rng.int(10000, 99999)}`;
      if (f.key === 'model') return rng.pick(['CX-200', 'PowerMax 75', 'AeroCool 5T', 'LiftPro S', 'UPS 20kVA']);
      if (f.key === 'village') return rng.pick(['Wagholi', 'Shirur', 'Niphad', 'Sinnar', 'Junnar', 'Indapur']);
      if (f.key === 'product_used' || f.key === 'product_interest' || f.key === 'product_recommended') return rng.pick(['GrowMax 20', 'BioShield', 'Premium range', 'Standard range']);
      if (f.key === 'owner' || f.key === 'site_incharge' || f.key === 'customer_name' || f.key === 'respondent' || f.key === 'reported_by') return personName(rng);
      return `${f.label} ${rng.int(1, 99)}`;
    }
    case 'textarea':
      return rng.pick([
        'Discussed new scheme and stock position.',
        'All checks completed; no issues observed.',
        'Customer requested follow-up next week.',
        'Display refreshed; competitor running 10% off.',
        'Minor issue fixed on site.',
      ]);
    case 'number':
      return rng.int(f.min ?? 1, Math.max(f.min ?? 1, Math.min(f.max ?? 40, 40)));
    case 'currency':
      return Math.round(rng.int(5, 200) * 1000);
    case 'date':
      return addDays(today, rng.int(-150, 60));
    case 'time':
      return hm(rng.int(9 * 60, 19 * 60));
    case 'dropdown':
      return f.options?.length ? rng.pick(f.options) : undefined;
    case 'multiselect':
      return f.options?.length ? rng.pickN(f.options, rng.int(1, Math.min(3, f.options.length))) : [];
    case 'checkbox':
      return rng.chance(0.5);
    case 'rating':
      return rng.int(3, f.max ?? 5);
    case 'phone':
      return `9${rng.int(100000000, 999999999)}`;
    case 'email':
      return `contact${rng.int(10, 99)}@example.com`;
    case 'photo':
      return rng.int(1, 3);
    case 'signature':
      return true;
    case 'qr':
      return `QR-${rng.int(100000, 999999)}`;
    case 'reference': {
      const list = refs[f.referenceEntity ?? ''] ?? [];
      return list.length ? rng.pick(list) : undefined;
    }
    default:
      return undefined;
  }
}

/** Collection-style records (invoice/amount due + collected + due date + ageing bucket): keep them mutually consistent. */
function coherentCollection(data: Record<string, unknown>, rng: Rng, today: string): Record<string, unknown> {
  if (!('invoice_amount' in data && 'collected_amount' in data && 'ageing_bucket' in data)) return data;
  const due = Math.max(5000, Math.round(Number(data.invoice_amount) || 0));
  const overdueDays = rng.int(-10, 110);
  const settled = rng.int(0, 3) === 0;
  const collected = settled ? due : Math.round((due * rng.int(0, 85)) / 100 / 100) * 100;
  const d = Math.max(0, overdueDays);
  return {
    ...data,
    invoice_amount: due,
    collected_amount: collected,
    due_date: addDays(today, -overdueDays),
    ageing_bucket: d <= 30 ? '0–30' : d <= 60 ? '31–60' : d <= 90 ? '61–90' : '90+',
  };
}

function fillValues(fields: FieldDef[], rng: Rng, today: string, refs: Record<string, string[]>, seed: Record<string, unknown> = {}): Record<string, unknown> {
  const values: Record<string, unknown> = { ...seed };
  for (const f of fields) if (!(f.key in values) && !f.system) values[f.key] = sampleValue(f, rng, today, refs);
  for (const f of fields) if (!f.system && !isFieldVisible(f, values, fields)) delete values[f.key];
  return values;
}

interface BeatSlot {
  orgNode: HierarchyNode;
  terrNode: HierarchyNode;
  city: CityDef;
  center: LatLng;
  execId?: string;
  managerId?: string;
}

export function generateWorkspace(tenant: Tenant, profile: WorkspaceProfile, blueprints: Blueprint[]): Workspace {
  const bp = getBlueprint(tenant.blueprintCode, blueprints);
  const rng = createRng(hashString(tenant.code + profile));
  const today = getDemoDate();
  const counters: Record<string, number> = {};
  const nid = (p: string) => {
    counters[p] = (counters[p] ?? 0) + 1;
    return `${p}_${counters[p]}`;
  };
  // A freshly onboarded (EMPTY) organization starts on its onboarding date; sample ones have history.
  const createdAt = profile === 'EMPTY' && tenant.createdAt ? tenant.createdAt : atTime(addDays(today, -420), '10:00');
  const terminology = buildTerminology(bp.terminology);
  const firstWord = tenant.name.split(/\s+/)[0];
  const empPrefix = tenant.code.slice(0, 3).toUpperCase();
  const department =
    ({ ENG_SERVICE: 'Service', MFG_QUALITY: 'Quality', SECURITY: 'Operations', SURVEY: 'Field Operations', BFSI: 'Business', PHARMA: 'Sales (Pharma)' } as Record<string, string>)[bp.code] ?? 'Sales';
  const holidays = [...holidaysForYear(Number(today.slice(0, 4)) - 1), ...holidaysForYear(Number(today.slice(0, 4)))];
  const holidaySet = new Set(holidays.map((h) => h.date));
  const effH = clamp(now().getHours() + now().getMinutes() / 60, 12.5, 18.5);

  /* ------------------------------------------------ roles */
  const entityKeys = bp.entities.filter((e) => !e.isSystem).map((e) => e.key);
  const allPerms = [...ALL_STATIC_PERMISSIONS, ...entityKeys.flatMap((k) => ENTITY_ACTIONS.map((a) => entityPerm(k, a)))];
  const roles: Role[] = [
    {
      id: 'role_org_admin',
      name: 'Org Admin',
      description: 'System role — full tenant administration within Super Admin quotas. Cannot be deleted.',
      dataScope: 'ORG',
      permissions: allPerms,
      policyOverride: {},
      isSystem: true,
      isActive: true,
      color: '#1d4ed8',
      createdAt,
    },
    {
      id: 'role_hr_admin',
      name: 'HR Admin',
      description: 'Employee master, attendance, leave and devices.',
      dataScope: 'ORG',
      permissions: uniq(HR_PERMS),
      policyOverride: {},
      isSystem: false,
      isActive: true,
      color: '#0d9488',
      createdAt,
    },
    {
      id: 'role_finance',
      name: 'Finance Manager',
      description: 'Expense policy, claim approvals and payroll exports.',
      dataScope: 'ORG',
      permissions: uniq(FINANCE_PERMS),
      policyOverride: {},
      isSystem: false,
      isActive: true,
      color: '#b45309',
      createdAt,
    },
    {
      id: 'role_mis',
      name: 'MIS Analyst',
      description: 'Read-only analytics, report builder and exports.',
      dataScope: 'ORG',
      permissions: uniq(ANALYST_PERMS),
      policyOverride: {},
      isSystem: false,
      isActive: true,
      color: '#64748b',
      createdAt,
    },
    ...bp.roleTemplates.map<Role>((t, i) => ({
      id: `role_t${i + 1}`,
      name: t.name,
      description: t.description,
      dataScope: t.dataScope,
      permissions: uniq(t.permissions),
      policyOverride: i === 3 ? { gps: { mode: 'LIVE', liveSeconds: 120 } } : i === 2 ? { visit: { allowUnplanned: true, radiusM: 250 } } : {},
      isSystem: false,
      isActive: true,
      color: ROLE_COLORS[i % ROLE_COLORS.length],
      createdAt,
    })),
  ];
  const tplRole = (i: number) => roles.find((r) => r.id === `role_t${i + 1}`);

  /* ------------------------------------------------ hierarchy */
  const levels: HierarchyLevel[] = [];
  const mkLevels = (tree: TreeKey, names: string[]) =>
    names.map((name, i) => {
      const l: HierarchyLevel = { id: `lvl_${tree === 'ORG_REPORTING' ? 'o' : 't'}${i + 1}`, treeKey: tree, levelOrder: (i + 1) * 10, levelName: name, isActive: true, createdAt };
      levels.push(l);
      return l;
    });
  const oL = mkLevels('ORG_REPORTING', bp.levels.ORG_REPORTING);
  const tL = mkLevels('TERRITORY', bp.levels.TERRITORY);

  let regions = presetFor(bp.code === 'BLANK' ? null : bp.code);
  if (profile === 'MEDIUM') regions = regions.slice(0, 2).map((r) => ({ ...r, cities: r.cities.slice(0, 2).map((c) => ({ ...c, localities: c.localities.slice(0, 3) })) }));
  if (profile === 'EMPTY') regions = [];

  const nodes: HierarchyNode[] = [];
  const codes = new Set<string>();
  const addNode = (tree: TreeKey, level: HierarchyLevel, parent: HierarchyNode | null, code: string, name: string, center: LatLng, extra: Partial<HierarchyNode> = {}) => {
    let c = slugify(code).toUpperCase().replace(/_/g, '-');
    let i = 2;
    while (codes.has(tree + c)) c = `${slugify(code).toUpperCase().replace(/_/g, '-')}-${i++}`;
    codes.add(tree + c);
    const n: HierarchyNode = {
      id: nid(tree === 'ORG_REPORTING' ? 'on' : 'tn'),
      treeKey: tree,
      levelId: level.id,
      parentId: parent?.id ?? null,
      code: c,
      name,
      isActive: true,
      createdAt,
      center,
      metadata: {},
      ...extra,
    };
    nodes.push(n);
    return n;
  };
  const firstCenter = regions[0]?.cities[0]?.center ?? { lat: 18.5204, lng: 73.8567 };
  const orgRoot = addNode('ORG_REPORTING', oL[0], null, 'HQ', `${firstWord} ${oL[0].levelName}`, firstCenter);
  const country = tenant.country || 'India';
  const terrRoot = addNode(
    'TERRITORY',
    tL[0],
    null,
    country === 'India'
      ? 'IN'
      : country
          .replace(/[^A-Za-z]/g, '')
          .slice(0, 2)
          .toUpperCase(),
    country,
    { lat: 20.5937, lng: 78.9629 },
  );
  const stateNodes = new Map<string, HierarchyNode>();
  const regionNodes: { node: HierarchyNode; states: HierarchyNode[] }[] = [];
  const cityNodes: { node: HierarchyNode; terr: HierarchyNode; city: CityDef; beats: BeatSlot[] }[] = [];
  const beats: BeatSlot[] = [];
  for (const region of regions) {
    const rNode = addNode('ORG_REPORTING', oL[1], orgRoot, `Z-${region.name}`, `${region.name} ${oL[1].levelName}`, region.cities[0].center);
    const rStates: HierarchyNode[] = [];
    for (const city of region.cities) {
      const cNode = addNode('ORG_REPORTING', oL[2], rNode, `A-${city.city}`, `${city.city} ${oL[2].levelName}`, city.center);
      let sNode = stateNodes.get(city.state);
      if (!sNode) {
        sNode = addNode('TERRITORY', tL[1], terrRoot, `ST-${city.state}`, city.state, city.center);
        stateNodes.set(city.state, sNode);
      }
      if (!rStates.includes(sNode)) rStates.push(sNode);
      const ctNode = addNode('TERRITORY', tL[2], sNode, `CT-${city.city}`, city.city, city.center, { boundary: { type: 'CIRCLE', center: [city.center.lat, city.center.lng], radiusM: 22000 } });
      const cityEntry = { node: cNode, terr: ctNode, city, beats: [] as BeatSlot[] };
      for (const loc of city.localities) {
        const center = offsetM(city.center, loc.dN * 1000, loc.dE * 1000);
        const bNode = addNode('ORG_REPORTING', oL[3], cNode, `B-${city.city}-${loc.name}`, `${loc.name} ${oL[3].levelName}`, center);
        const tbNode = addNode('TERRITORY', tL[3], ctNode, `BT-${city.city}-${loc.name}`, loc.name, center, { boundary: { type: 'POLYGON', points: polygonAround(center, 2300, 7, rng.next) } });
        const slot: BeatSlot = { orgNode: bNode, terrNode: tbNode, city, center };
        beats.push(slot);
        cityEntry.beats.push(slot);
      }
      cityNodes.push(cityEntry);
    }
    regionNodes.push({ node: rNode, states: rStates });
  }

  /* ------------------------------------------------ employees & assignments */
  const employees: Employee[] = [];
  const assignments: NodeAssignment[] = [];
  const usedNames = new Set<string>([tenant.orgAdmin.name]);
  const usedMobiles = new Set<string>([tenant.orgAdmin.mobile]);
  const domain = `${slugify(firstWord).replace(/_/g, '')}.co.in`;
  const mkEmp = (o: {
    name?: string;
    email?: string;
    mobile?: string;
    designation: string;
    department?: string;
    grade: string;
    roleIds: string[];
    workMode: Employee['workMode'];
    orgNodeId?: string | null;
    territoryNodeIds?: string[];
    city: string;
    joinedDaysAgo: number;
    status?: Employee['status'];
  }): Employee => {
    let name = o.name;
    while (!name || (usedNames.has(name) && !o.name)) name = personName(rng);
    usedNames.add(name);
    let mobile = o.mobile;
    while (!mobile || (usedMobiles.has(mobile) && !o.mobile)) mobile = `9${rng.int(100000000, 999999999)}`;
    usedMobiles.add(mobile);
    const seq = employees.length + 1;
    const e: Employee = {
      id: `emp_${seq}`,
      employeeCode: `${empPrefix}${String(1000 + seq)}`,
      fullName: name,
      mobile,
      email: o.email ?? `${slugify(name).replace(/_/g, '.')}@${domain}`,
      designation: o.designation,
      department: o.department ?? department,
      grade: o.grade,
      roleIds: o.roleIds,
      orgNodeId: o.orgNodeId ?? null,
      territoryNodeIds: o.territoryNodeIds ?? [],
      status: o.status ?? 'ACTIVE',
      workMode: o.workMode,
      shiftId: o.workMode === 'OFFICE' ? 'shift_office' : 'shift_field',
      city: o.city,
      joinedOn: addDays(today, -o.joinedDaysAgo),
      policyOverride: {},
      language: rng.chance(0.2) ? 'hi' : 'en',
      quietHours: { enabled: rng.chance(0.3), start: '21:00', end: '07:00' },
      customData: { bloodGroup: rng.pick(['A+', 'B+', 'O+', 'AB+', 'O-']), vehicle: o.workMode === 'OFFICE' ? 'None' : rng.pick(['Two-wheeler', 'Two-wheeler', 'Car']) },
      history: [],
      leaveBalances: { CL: rng.int(2, 9), SL: rng.int(3, 10), EL: rng.int(5, 18), LWP: 0 },
    };
    employees.push(e);
    return e;
  };
  const assign = (node: HierarchyNode, emp: Employee, roleId: string, fromDaysAgo: number, toDaysAgo: number | null = null, isPrimary = true, note?: string) => {
    assignments.push({
      id: nid('asg'),
      nodeId: node.id,
      userId: emp.id,
      roleId,
      isPrimary,
      effectiveFrom: atTime(addDays(today, -fromDaysAgo), '09:00'),
      effectiveTo: toDaysAgo === null ? null : atTime(addDays(today, -toDaysAgo), '09:00'),
      assignedBy: tenant.orgAdmin.name,
      note,
    });
  };

  const orgAdmin =
    profile === 'EMPTY'
      ? mkEmp({
          name: tenant.orgAdmin.name,
          email: tenant.orgAdmin.email,
          mobile: tenant.orgAdmin.mobile,
          designation: 'Organization Admin',
          department: 'Administration',
          grade: 'G5',
          roleIds: ['role_org_admin'],
          workMode: 'OFFICE',
          city: 'Head office',
          joinedDaysAgo: 0,
        })
      : mkEmp({
          name: tenant.orgAdmin.name,
          email: tenant.orgAdmin.email,
          mobile: tenant.orgAdmin.mobile,
          designation: 'Head – Sales Operations',
          department: 'Operations',
          grade: 'G5',
          roleIds: ['role_org_admin'],
          workMode: 'OFFICE',
          city: firstCenter ? (regions[0]?.cities[0]?.city ?? 'Pune') : 'Pune',
          joinedDaysAgo: 420,
        });
  let finance: Employee | undefined;
  const regionMgrs: Employee[] = [];
  const cityMgrs: Employee[] = [];
  const execs: Employee[] = [];
  if (profile !== 'EMPTY') {
    mkEmp({ designation: 'HR Manager', department: 'Human Resources', grade: 'G4', roleIds: ['role_hr_admin'], workMode: 'OFFICE', city: regions[0].cities[0].city, joinedDaysAgo: 400 });
    finance = mkEmp({ designation: 'Finance Manager', department: 'Finance', grade: 'G4', roleIds: ['role_finance'], workMode: 'OFFICE', city: regions[0].cities[0].city, joinedDaysAgo: 390 });
    mkEmp({ designation: 'MIS Analyst', department: 'Sales Operations', grade: 'G2', roleIds: ['role_mis'], workMode: 'OFFICE', city: regions[0].cities[0].city, joinedDaysAgo: 210 });
    const headRole = tplRole(0)!;
    const head = mkEmp({
      designation: headRole.name,
      grade: 'G5',
      roleIds: [headRole.id],
      workMode: 'HYBRID',
      orgNodeId: orgRoot.id,
      territoryNodeIds: [terrRoot.id],
      city: regions[0].cities[0].city,
      joinedDaysAgo: 415,
    });
    assign(orgRoot, head, headRole.id, 415);
    regionNodes.forEach((r, ri) => {
      const role = tplRole(1)!;
      const m = mkEmp({
        designation: role.name,
        grade: 'G4',
        roleIds: [role.id],
        workMode: 'FIELD',
        orgNodeId: r.node.id,
        territoryNodeIds: r.states.map((s) => s.id),
        city: regions[ri].cities[0].city,
        joinedDaysAgo: 380 - ri * 20,
      });
      assign(r.node, m, role.id, 380 - ri * 20);
      regionMgrs.push(m);
    });
    cityNodes.forEach((c, ci) => {
      const role = tplRole(2)!;
      const m = mkEmp({
        designation: role.name,
        grade: 'G3',
        roleIds: [role.id],
        workMode: 'FIELD',
        orgNodeId: c.node.id,
        territoryNodeIds: [c.terr.id],
        city: c.city.city,
        joinedDaysAgo: 330 - ci * 12,
      });
      if (ci === 1 && cityNodes.length > 2) {
        // Historical move: this manager ran another area until 120 days ago (effective-dated history).
        assign(cityNodes[2].node, m, role.id, 330 - ci * 12, 120, true, 'Transferred');
        assign(c.node, m, role.id, 120);
        m.history.push({ id: nid('hist'), at: atTime(addDays(today, -120), '09:00'), field: 'NODE', from: cityNodes[2].node.name, to: c.node.name, by: orgAdmin.fullName });
      } else {
        assign(c.node, m, role.id, 330 - ci * 12);
      }
      cityMgrs.push(m);
      for (const b of c.beats) b.managerId = m.id;
    });
    beats.forEach((b, bi) => {
      const role = tplRole(3)!;
      const e = mkEmp({
        designation: role.name,
        grade: rng.chance(0.6) ? 'G1' : 'G2',
        roleIds: [role.id],
        workMode: 'FIELD',
        orgNodeId: b.orgNode.id,
        territoryNodeIds: [b.terrNode.id],
        city: b.city.city,
        joinedDaysAgo: rng.int(60, 360),
      });
      if (bi === 3 && beats.length > 5) {
        assign(beats[5].orgNode, e, role.id, 300, 60, true, 'Beat swap');
        assign(b.orgNode, e, role.id, 60);
        e.history.push({ id: nid('hist'), at: atTime(addDays(today, -60), '09:00'), field: 'TERRITORY', from: beats[5].terrNode.name, to: b.terrNode.name, by: orgAdmin.fullName });
      } else {
        assign(b.orgNode, e, role.id, Math.min(360, daysSince(e.joinedOn, today)));
      }
      b.execId = e.id;
      execs.push(e);
    });
    if (execs[2]) execs[2].policyOverride = { attendance: { offlineAllowed: true }, gps: { periodicMinutes: 30 } };
    const sp = tplRole(4);
    if (sp) mkEmp({ designation: sp.name, grade: 'G2', roleIds: [sp.id], workMode: 'FIELD', territoryNodeIds: [regionNodes[0].states[0].id], city: regions[0].cities[0].city, joinedDaysAgo: 150 });
    // A former employee (effective-dated assignment closed 45 days ago) and a pending invite.
    const exRole = tplRole(3)!;
    const ex = mkEmp({ designation: exRole.name, grade: 'G1', roleIds: [exRole.id], workMode: 'FIELD', city: beats[0].city.city, joinedDaysAgo: 400, status: 'INACTIVE' });
    ex.deactivatedOn = addDays(today, -45);
    assign(beats[0].orgNode, ex, exRole.id, 400, 46, true, 'Resigned');
    ex.history.push({ id: nid('hist'), at: atTime(addDays(today, -45), '18:00'), field: 'STATUS', from: 'ACTIVE', to: 'INACTIVE', by: orgAdmin.fullName });
    mkEmp({ designation: exRole.name, grade: 'G1', roleIds: [exRole.id], workMode: 'FIELD', city: beats[1].city.city, joinedDaysAgo: 2, status: 'INVITED' });
  }

  /* ------------------------------------------------ devices */
  const devices: Device[] = [];
  employees.forEach((e, i) => {
    // A freshly onboarded organization has no bound phones yet — they appear when people first sign in on the app.
    if (profile === 'EMPTY' || e.status === 'INVITED' || (e.workMode === 'OFFICE' && e.id !== orgAdmin.id)) return;
    const m = rng.pick(DEVICE_MODELS);
    const outdated = i % 11 === 7;
    devices.push({
      id: nid('dev'),
      employeeId: e.id,
      deviceName: `${e.fullName.split(' ')[0]}'s ${m.model.split(' ')[0]}`,
      model: m.model,
      os: m.os,
      osVersion: m.osVersion,
      appVersion: outdated ? '2.5.0' : m.os === 'IOS' ? rng.pick(['2.8.0', '2.8.0', '2.7.2']) : rng.pick(['2.8.1', '2.8.1', '2.8.1', '2.6.3']),
      boundAt: atTime(addDays(e.joinedOn, 1), '10:00'),
      lastSeenAt: e.status === 'INACTIVE' ? atTime(addDays(today, -45), '18:10') : addMinutes(now().toISOString(), -rng.int(2, 300)),
      status: e.status === 'INACTIVE' ? 'REVOKED' : 'ACTIVE',
      ...(e.status === 'INACTIVE' ? { wipedAt: atTime(addDays(today, -45), '18:10') } : {}),
      isPrimary: true,
      mockLocationDetected: false,
      rooted: false,
      biometricEnabled: rng.chance(0.7),
    });
  });
  const mockEmp = execs[4] ?? execs[0];
  if (mockEmp) {
    const d = devices.find((x) => x.employeeId === mockEmp.id);
    if (d) d.mockLocationDetected = true;
  }
  if (execs[6]) {
    const d = devices.find((x) => x.employeeId === execs[6].id);
    if (d) {
      d.status = 'REVOKED';
      devices.push({
        ...d,
        id: nid('dev'),
        status: 'ACTIVE',
        deviceName: `${execs[6].fullName.split(' ')[0]}'s new phone`,
        model: 'Samsung Galaxy A35',
        osVersion: 'Android 14',
        appVersion: '2.8.1',
        boundAt: atTime(addDays(today, -12), '11:00'),
        rooted: false,
      });
    }
  }
  // P11-C51: two phones that report their send queue (the others are older apps: not known), so that the exit and
  // transfer texts about unsent work can be seen in the demo
  if (execs[2]) {
    const d = devices.find((x) => x.employeeId === execs[2].id && x.status === 'ACTIVE');
    if (d) d.unsent = { operations: 3, files: 1, oldestAt: atTime(addDays(today, -1), '17:40'), reportedAt: d.lastSeenAt };
  }
  if (execs[3]) {
    const d = devices.find((x) => x.employeeId === execs[3].id && x.status === 'ACTIVE');
    if (d) d.unsent = { operations: 0, files: 0, oldestAt: null, reportedAt: d.lastSeenAt };
  }
  if (execs[8]) {
    const d = devices.find((x) => x.employeeId === execs[8].id);
    if (d) d.rooted = true;
  }

  /* ------------------------------------------------ customers */
  const custEntity = structuredClone(bp.entities.find((e) => e.isSystem)!);
  const visitForm = bp.forms.find((f) => f.purpose === 'VISIT');
  const customers: Customer[] = [];
  const perBeat = profile === 'FULL' ? 12 : 8;
  const custPrefix =
    terminology.customer
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'CUS';
  const refs: Record<string, string[]> = { customer: [] };
  beats.forEach((b) => {
    for (let i = 0; i < perBeat; i++) {
      const type = rng.weighted(bp.customerTypes.map((t, ti) => [t, ti === 0 ? 5 : 2] as const));
      const category = rng.weighted([
        ['A', 2],
        ['B', 3.5],
        ['C', 4.5],
      ] as const) as CustomerClass;
      const loc = offsetM(b.center, rng.int(-1700, 1700), rng.int(-1700, 1700));
      const seq = customers.length + 1;
      const base = { type, category };
      const c: Customer = {
        id: `cus_${seq}`,
        code: `${custPrefix}-${b.city.city.slice(0, 3).toUpperCase()}-${String(seq).padStart(4, '0')}`,
        name: customerName(rng, bp.code, type),
        type,
        category,
        contactPerson: personName(rng),
        phone: `9${rng.int(100000000, 999999999)}`,
        address: `${rng.int(1, 220)}, ${rng.pick(['Main Road', 'Station Road', 'Market Yard', 'MG Road', 'Link Road', 'Industrial Area', 'Ring Road'])}, ${b.terrNode.name}`,
        city: b.city.city,
        pincode: `${b.city.pin}${String(rng.int(1, 99)).padStart(2, '0')}`,
        territoryNodeId: b.terrNode.id,
        location: loc,
        geofenceRadiusM: 200,
        status: 'ACTIVE',
        ownerUserId: b.execId ?? null,
        source: rng.chance(0.7) ? 'IMPORT' : 'WEB',
        createdAt: atTime(addDays(today, -rng.int(90, 400)), '11:00'),
        createdBy: orgAdmin.id,
        data: fillValues(custEntity.fields, rng, today, refs, base),
      };
      delete c.data.type;
      delete c.data.category;
      customers.push(c);
      refs.customer.push(c.id);
    }
  });
  if (customers.length > 10) customers[customers.length - 3].status = 'INACTIVE';

  /* ------------------------------------------------ dynamic entity records */
  const records: EntityRecord[] = [];
  if (profile !== 'EMPTY') {
    const ordered = bp.entities
      .filter((e) => !e.isSystem)
      .sort(
        (a, b) => a.fields.filter((f) => f.type === 'reference' && f.referenceEntity !== 'customer').length - b.fields.filter((f) => f.type === 'reference' && f.referenceEntity !== 'customer').length,
      );
    for (const ent of ordered) {
      refs[ent.key] = [];
      const wfDef = bp.workflows.find((w) => w.key === ent.workflowKey);
      const count = profile === 'FULL' ? (ent.key === 'order' ? 28 : 16) : 10;
      for (let i = 0; i < count; i++) {
        const cust = rng.pick(customers);
        const seed: Record<string, unknown> = {};
        for (const f of ent.fields) {
          if (f.type === 'reference' && f.referenceEntity === 'customer') seed[f.key] = cust.id;
          if (f.key === 'order_no' || f.key === 'wo_no' || f.key === 'invoice_no') seed[f.key] = `${{ order_no: 'SO', wo_no: 'WO', invoice_no: 'INV' }[f.key]}-${24000 + records.length + i}`;
          if (f.key === 'loan_account_no') seed[f.key] = `LAN${String(880000 + records.length * 7 + i * 13).padStart(8, '0')}`;
          if (f.key === 'name' && ent.key === 'distributor') seed[f.key] = `${cust.city} ${rng.pick(['Distributors', 'Agencies', 'Supply Co.'])}`;
          if (f.key === 'city') seed[f.key] = cust.city;
          if (f.key === 'brand') seed[f.key] = ['Cardiomax 10', 'Glucofit SR', 'Neurovit Plus', 'Paedikof Syrup', 'Osteocal D3', 'Dermasoft Gel'][i % 6];
        }
        const status = wfDef ? rng.weighted(wfDef.states.map((s, si) => [s.key, si === 0 ? 2 : s.isFinal ? 2.5 : 1.5] as const)) : 'ACTIVE';
        const rec: EntityRecord = {
          id: nid('rec'),
          entityKey: ent.key,
          nodeId: cust.territoryNodeId,
          ownerUserId: cust.ownerUserId,
          status,
          data: coherentCollection(fillValues(ent.fields, rng, today, refs, seed), rng, today),
          location: ent.hasLocation ? offsetM(cust.location, rng.int(-50, 50), rng.int(-50, 50)) : undefined,
          createdAt: atTime(addDays(today, -rng.int(0, 60)), hm(rng.int(600, 1080))),
          updatedAt: atTime(addDays(today, -rng.int(0, 10)), hm(rng.int(600, 1080))),
        };
        records.push(rec);
        refs[ent.key].push(rec.id);
      }
    }
  }

  /* ------------------------------------------------ leave (approved history) */
  const leaves: LeaveRequest[] = [];
  const activeStaff = employees.filter((e) => e.status === 'ACTIVE');
  const leaveSet = new Set<string>(); // empId|date
  const addLeave = (emp: Employee, from: string, to: string, status: LeaveRequest['status'], typeCode: string, reason: string, appliedDaysAgo: number) => {
    const days = dateRange(from, to).filter((d) => dayOfWeek(d) !== 0 && !holidaySet.has(d)).length;
    const lv: LeaveRequest = { id: nid('lv'), employeeId: emp.id, typeCode, from, to, days, halfDay: false, reason, status, appliedAt: atTime(addDays(today, -appliedDaysAgo), '10:30') };
    leaves.push(lv);
    if (status === 'APPROVED') for (const d of dateRange(from, to)) leaveSet.add(`${emp.id}|${d}`);
    return lv;
  };
  const delegatingMgr = cityMgrs[2];
  if (profile !== 'EMPTY') {
    execs.slice(0, 5).forEach((e, i) => {
      const start = addDays(today, -rng.int(5, 26));
      addLeave(e, start, addDays(start, i % 3), 'APPROVED', rng.pick(['CL', 'SL', 'EL']), rng.pick(['Family function', 'Fever', 'Personal work', 'Medical appointment']), daysSince(start, today) + 3);
    });
    if (delegatingMgr) addLeave(delegatingMgr, addDays(today, -1), addDays(today, 2), 'APPROVED', 'EL', 'Annual family vacation', 10);
  }

  /* ------------------------------------------------ attendance (30 days) */
  const attendance: AttendanceRecord[] = [];
  const attOf = new Map<string, AttendanceRecord>();
  const days30 = dateRange(addDays(today, -29), today);
  for (const e of activeStaff) {
    if (profile === 'EMPTY') break;
    for (const d of days30) {
      if (d < e.joinedOn) continue;
      const dow = dayOfWeek(d);
      const isOffice = e.workMode === 'OFFICE';
      const base: AttendanceRecord = { id: nid('att'), employeeId: e.id, date: d, shiftId: e.shiftId, status: 'PRESENT', mode: isOffice ? 'OFFICE' : 'FIELD' };
      if (dow === 0 || (isOffice && dow === 6)) base.status = 'WEEKLY_OFF';
      else if (holidaySet.has(d)) base.status = 'HOLIDAY';
      else if (leaveSet.has(`${e.id}|${d}`)) base.status = 'ON_LEAVE';
      else {
        const isToday = d === today;
        const roll = rng.weighted([
          ['PRESENT', 82],
          ['LATE', 9],
          ['HALF_DAY', 3],
          ['ABSENT', 3],
          ['MISSED_PUNCH', isToday ? 0 : 3],
        ] as const);
        const shiftStart = isOffice ? 9 * 60 : 9 * 60 + 30;
        if (isToday && rng.chance(0.06)) {
          // not checked in yet today
          continue;
        }
        base.status = roll;
        if (roll !== 'ABSENT') {
          const late = roll === 'LATE';
          const inMin = shiftStart + (late ? rng.int(20, 70) : rng.int(-12, 6));
          const loc = e.territoryNodeIds.length ? nodes.find((n) => n.id === e.territoryNodeIds[0])?.center : firstCenter;
          base.checkIn = {
            at: atTime(d, hm(inMin)),
            location: loc ? offsetM(loc, rng.int(-400, 400), rng.int(-400, 400)) : undefined,
            selfie: true,
            geofenceOk: rng.chance(0.95),
            distanceM: rng.int(20, 260),
            mockDetected: e.id === mockEmp?.id && rng.chance(0.3),
            source: 'MOBILE',
          };
          if (late) base.lateMinutes = inMin - shiftStart;
          const outMin = roll === 'HALF_DAY' ? 13 * 60 + rng.int(20, 50) : (isOffice ? 18 * 60 : 18 * 60 + 30) + rng.int(-25, 55);
          if (roll !== 'MISSED_PUNCH' && !(isToday && outMin / 60 > effH) && !(isToday && roll !== 'HALF_DAY')) {
            const auto = !isToday && rng.chance(0.03);
            base.checkOut = { at: atTime(d, auto ? '22:00' : hm(outMin)), location: base.checkIn.location, selfie: false, geofenceOk: true, source: auto ? 'AUTO' : 'MOBILE' };
            base.autoCheckout = auto;
            base.workMinutes = (auto ? 22 * 60 : outMin) - inMin;
            if (!auto && outMin < (isOffice ? 18 * 60 : 18 * 60 + 30) && roll !== 'HALF_DAY') base.earlyMinutes = (isOffice ? 18 * 60 : 18 * 60 + 30) - outMin;
          }
          if (isToday && base.checkIn && !base.checkOut && roll === 'HALF_DAY') base.status = 'PRESENT';
        }
      }
      attendance.push(base);
      attOf.set(`${e.id}|${d}`, base);
    }
  }

  /* ------------------------------------------------ beat plans & visits */
  const beatPlans: BeatPlan[] = [];
  const visits: Visit[] = [];
  const outcomes = bp.visitOutcomes;
  const curWeek = startOfWeek(today);
  const weeks = [addDays(curWeek, -7), curWeek, addDays(curWeek, 7)];
  const workDays = (from: string) => dateRange(from, addDays(from, 5)).filter((d) => dayOfWeek(d) !== 0 && !holidaySet.has(d));
  const hasOrders = ['FMCG', 'DDM'].includes(bp.code);
  const productiveOutcome = (o: string) => /order|collection|booked|received/i.test(o);
  for (const b of beats) {
    const exec = employees.find((e) => e.id === b.execId);
    if (!exec || exec.status !== 'ACTIVE') continue;
    const mine = customers.filter((c) => c.ownerUserId === exec.id && c.status === 'ACTIVE');
    if (mine.length === 0) continue;
    let ptr = rng.int(0, mine.length - 1);
    weeks.forEach((ws0, wi) => {
      const planDays = workDays(ws0);
      const stops: BeatStop[] = [];
      for (const d of planDays) {
        const n = rng.int(4, 5);
        for (let i = 0; i < n; i++) {
          const c = mine[ptr++ % mine.length];
          const start = 10 * 60 + i * 75;
          stops.push({
            id: nid('stp'),
            customerId: c.id,
            date: d,
            sequence: i + 1,
            windowStart: hm(start),
            windowEnd: hm(start + 60),
            priority: c.category === 'A' ? 'HIGH' : c.category === 'B' ? 'MEDIUM' : 'LOW',
            purpose: rng.pick(['Order booking', 'Relationship call', 'Collection', 'Merchandising', 'Follow-up']),
            status: 'PLANNED',
          });
        }
      }
      let status: BeatPlan['status'] =
        wi === 0
          ? 'COMPLETED'
          : wi === 1
            ? 'IN_PROGRESS'
            : rng.weighted([
                ['SUBMITTED', 45],
                ['DRAFT', 35],
                ['APPROVED', 12],
                ['REJECTED', 8],
              ] as const);
      if (profile === 'MEDIUM' && wi === 2 && status === 'REJECTED') status = 'SUBMITTED';
      const plan: BeatPlan = {
        id: nid('bp'),
        code: `BP-${String(2400 + beatPlans.length)}`,
        name: `${b.terrNode.name} ${terminology.beat} · week of ${ws0.slice(8, 10)}/${ws0.slice(5, 7)}`,
        employeeId: exec.id,
        period: 'WEEKLY',
        recurrence: 'WEEKLY',
        startDate: planDays[0] ?? ws0,
        endDate: planDays[planDays.length - 1] ?? addDays(ws0, 5),
        status,
        stops,
        createdBy: exec.id,
        createdAt: atTime(addDays(ws0, -3), '16:20'),
        submittedAt: status === 'DRAFT' ? undefined : notAfterNow(atTime(addDays(ws0, -2), '17:05')),
        approvedAt: ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(status) ? atTime(addDays(ws0, -1), '11:40') : undefined,
        lockAt: atTime(addDays(ws0, -1), DEFAULT_POLICIES.beat.lockTime),
        history: [{ at: atTime(addDays(ws0, -3), '16:20'), actor: exec.fullName, text: 'Plan created' }],
      };
      beatPlans.push(plan);
      if (wi === 2) return;
      // Visits for executed weeks
      const byDate = new Map<string, BeatStop[]>();
      for (const s of stops) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
      for (const [d, dayStops] of byDate) {
        if (d > today) continue;
        const att = attOf.get(`${exec.id}|${d}`);
        const absent = !att || ['ABSENT', 'ON_LEAVE'].includes(att.status) || !att.checkIn;
        const isToday = d === today;
        const doneToday = isToday ? clamp(Math.floor((effH - 10) / 1.25) + 1, 0, dayStops.length) : dayStops.length;
        dayStops.forEach((s, i) => {
          const cust = customers.find((c) => c.id === s.customerId)!;
          if (isToday && i >= doneToday) {
            if (i === doneToday && !absent && rng.chance(0.45) && 10 + i * 1.25 < effH) {
              const v = mkVisit(cust, exec, d, s, plan, 'IN_PROGRESS', 10 * 60 + i * 75 + rng.int(0, 12));
              s.visitId = v.id;
            }
            return;
          }
          if (absent || (att?.status === 'HALF_DAY' && i >= 2) || rng.chance(0.12)) {
            s.status = 'MISSED';
            const v = mkVisit(cust, exec, d, s, plan, 'MISSED', 0);
            v.missedReason = absent ? (att?.status === 'ON_LEAVE' ? 'Employee on approved leave' : 'Employee absent') : rng.pick(MISSED_REASONS);
            s.visitId = v.id;
            return;
          }
          s.status = 'VISITED';
          const v = mkVisit(cust, exec, d, s, plan, 'COMPLETED', 10 * 60 + i * 75 + rng.int(-10, 20));
          s.visitId = v.id;
        });
        // Unplanned visit now and then
        if (!absent && !isToday && rng.chance(0.25)) {
          const extra = mine.find((c) => !dayStops.some((s) => s.customerId === c.id));
          if (extra) mkVisit(extra, exec, d, undefined, undefined, 'COMPLETED', 16 * 60 + rng.int(0, 60));
        }
      }
    });
  }
  function mkVisit(cust: Customer, exec: Employee, d: string, stop: BeatStop | undefined, plan: BeatPlan | undefined, status: Visit['status'], startMin: number): Visit {
    const radius = DEFAULT_POLICIES.visit.radiusM;
    const far = status !== 'MISSED' && rng.chance(0.08);
    const dist = far ? rng.int(radius + 20, 650) : rng.int(8, 160);
    const dur = rng.int(12, 42);
    const outcome = status === 'COMPLETED' ? rng.weighted(outcomes.map((o, i) => [o, i === 0 ? 5 : i < 3 ? 3 : 1] as const)) : undefined;
    const formValues = status === 'COMPLETED' && visitForm ? fillValues(visitForm.fields, rng, today, refs) : undefined;
    const orderValue = hasOrders && outcome && productiveOutcome(outcome) ? Math.round(rng.int(15, 360) * 100) : undefined;
    if (formValues && orderValue && 'order_value' in (formValues ?? {})) formValues.order_value = orderValue;
    const mgr = employees.find((e) => e.id === beats.find((b) => b.execId === exec.id)?.managerId);
    const v: Visit = {
      id: nid('vis'),
      code: `VS-${String(50000 + visits.length)}`,
      customerId: cust.id,
      employeeId: exec.id,
      beatPlanId: plan?.id,
      stopId: stop?.id,
      planned: !!stop,
      date: d,
      checkInAt: status === 'MISSED' ? undefined : atTime(d, hm(startMin)),
      checkOutAt: status === 'COMPLETED' ? atTime(d, hm(startMin + dur)) : undefined,
      durationMin: status === 'COMPLETED' ? dur : undefined,
      distanceFromCustomerM: status === 'MISSED' ? undefined : dist,
      withinRadius: status === 'MISSED' ? undefined : dist <= radius,
      flagged: far,
      flagReason: far ? `Checked in ${dist} m from ${terminology.customer.toLowerCase()} (radius ${radius} m)` : undefined,
      status,
      outcome,
      notes: status === 'COMPLETED' ? rng.pick(['Good discussion.', 'Shared new scheme details.', 'Requested follow-up next week.', 'All okay.', '']) : undefined,
      formKey: status === 'COMPLETED' ? visitForm?.key : undefined,
      formData: formValues,
      photos: status === 'COMPLETED' ? rng.int(1, 3) : 0,
      signature: status === 'COMPLETED' && rng.chance(0.6),
      documents: 0,
      orderValue,
      followUp: status === 'COMPLETED' && rng.chance(0.15) ? { date: addDays(d, rng.int(2, 7)), note: 'Follow up on pending order / issue' } : undefined,
      jointWithUserId: status === 'COMPLETED' && mgr && rng.chance(0.06) ? mgr.id : undefined,
      location: status === 'MISSED' ? undefined : offsetM(cust.location, dist * 0.7, dist * 0.7),
      mockLocation: exec.id === mockEmp?.id && far,
      source: 'MOBILE',
    };
    visits.push(v);
    if (status === 'COMPLETED' && (!cust.lastVisitAt || cust.lastVisitAt < v.checkInAt!)) cust.lastVisitAt = v.checkInAt;
    return v;
  }
  // Plan templates
  if (beats[0]?.execId && profile !== 'EMPTY') {
    const src = beatPlans.find((p) => p.employeeId === beats[0].execId && p.status === 'COMPLETED');
    if (src) {
      beatPlans.push({
        ...structuredClone(src),
        id: nid('bp'),
        code: `BP-T${beatPlans.length}`,
        name: `Template · ${beats[0].terrNode.name} 6-day ${terminology.beat.toLowerCase()}`,
        status: 'DRAFT',
        isTemplate: true,
        stops: src.stops.map((s) => ({ ...s, id: nid('stp'), status: 'PLANNED', visitId: undefined })),
        history: [{ at: createdAt, actor: orgAdmin.fullName, text: 'Saved as template' }],
      });
    }
  }

  /* ------------------------------------------------ corrections */
  const corrections: Workspace['corrections'] = [];
  for (const a of attendance.filter((x) => x.status === 'MISSED_PUNCH' && x.date >= addDays(today, -6)).slice(0, profile === 'FULL' ? 5 : 2)) {
    corrections.push({
      id: nid('cor'),
      employeeId: a.employeeId,
      date: a.date,
      punchType: 'CHECK_OUT',
      requestedOut: atTime(a.date, hm(18 * 60 + 30 + rng.int(0, 40))),
      reason: rng.pick(['Phone battery died before check-out', 'App crashed at day end', 'Forgot to check out after last visit']),
      status: 'PENDING',
      appliedAt: atTime(addDays(a.date, 1), '09:45'),
    });
  }

  /* ------------------------------------------------ tasks */
  const tasks: Task[] = [];
  const taskTitles: [string, string][] = [
    ['tc_display', 'Refresh display at {c}'],
    ['tc_collection', 'Collect pending payment from {c}'],
    ['tc_complaint', 'Resolve complaint raised by {c}'],
    ['tc_audit', 'Stock audit at {c}'],
    ['tc_kyc', 'Update KYC details for {c}'],
    ['tc_training', 'Complete product training module'],
  ];
  const taskCount = profile === 'FULL' ? 46 : profile === 'MEDIUM' ? 22 : 0;
  for (let i = 0; i < taskCount; i++) {
    const exec = rng.pick(execs);
    if (!exec) break;
    const slot = beats.find((b) => b.execId === exec.id);
    const creator = slot?.managerId ?? orgAdmin.id;
    const cust = rng.pick(customers.filter((c) => c.ownerUserId === exec.id).concat(customers.slice(0, 1)));
    const [cat, tpl] = rng.pick(taskTitles);
    const status = rng.weighted([
      ['OPEN', 20],
      ['ACCEPTED', 10],
      ['IN_PROGRESS', 20],
      ['SUBMITTED', 15],
      ['CLOSED', 28],
      ['RETURNED', 7],
    ] as const);
    const created = atTime(addDays(today, -rng.int(1, 14)), hm(rng.int(560, 1080)));
    const due = addDays(created.slice(0, 10), rng.int(1, 9));
    const t: Task = {
      id: nid('tsk'),
      code: `TK-${String(3100 + i)}`,
      title: tpl.replace('{c}', cust.name),
      description: rng.pick(['Please complete and attach evidence.', 'Customer escalated to the area office.', 'Required for month-end review.', 'Coordinate with distributor if needed.']),
      categoryId: cat,
      assigneeId: exec.id,
      createdBy: creator,
      priority: rng.weighted([
        ['URGENT', 1],
        ['HIGH', 3],
        ['MEDIUM', 5],
        ['LOW', 2],
      ] as const),
      dueDate: due,
      status,
      link: cat === 'tc_training' ? undefined : { type: 'CUSTOMER', id: cust.id, label: cust.name },
      createdAt: created,
      updatedAt: addMinutes(created, rng.int(60, 3000)),
      evidence: {
        photos: ['SUBMITTED', 'CLOSED'].includes(status) ? rng.int(1, 3) : 0,
        signature: false,
        comment: ['SUBMITTED', 'CLOSED', 'RETURNED'].includes(status) ? 'Done as requested.' : undefined,
      },
      activity: [{ id: nid('act'), at: created, actorId: creator, type: 'CREATE', text: 'Task created and assigned' }],
    };
    if (status !== 'OPEN') t.activity.push({ id: nid('act'), at: addMinutes(created, 90), actorId: exec.id, type: 'STATUS', text: 'Accepted' });
    if (['IN_PROGRESS', 'SUBMITTED', 'CLOSED', 'RETURNED'].includes(status)) t.activity.push({ id: nid('act'), at: addMinutes(created, 300), actorId: exec.id, type: 'STATUS', text: 'Started' });
    if (['SUBMITTED', 'CLOSED', 'RETURNED'].includes(status))
      t.activity.push({ id: nid('act'), at: addMinutes(created, 900), actorId: exec.id, type: 'EVIDENCE', text: `Submitted with ${t.evidence.photos} photo(s)` });
    if (status === 'RETURNED')
      t.activity.push({ id: nid('act'), at: addMinutes(created, 1300), actorId: creator, type: 'RETURN', text: 'Returned: photo does not show the full shelf — please redo.' });
    if (status === 'CLOSED') t.activity.push({ id: nid('act'), at: addMinutes(created, 1500), actorId: creator, type: 'STATUS', text: 'Closed' });
    tasks.push(t);
  }
  // Team task fan-out (one group)
  if (cityMgrs[0] && profile !== 'EMPTY') {
    const team = beats
      .filter((b) => b.managerId === cityMgrs[0].id)
      .map((b) => b.execId)
      .filter(Boolean) as string[];
    const groupId = nid('grp');
    team.forEach((uid2, i) => {
      tasks.push({
        id: nid('tsk'),
        code: `TK-${String(3200 + i)}`,
        title: 'Monthly scheme briefing to top-10 customers',
        description: 'Brief the new monthly scheme and capture feedback.',
        categoryId: 'tc_training',
        assigneeId: uid2,
        groupId,
        createdBy: cityMgrs[0].id,
        priority: 'MEDIUM',
        dueDate: addDays(today, 3),
        status: i === 0 ? 'IN_PROGRESS' : 'OPEN',
        createdAt: atTime(addDays(today, -1), '09:15'),
        updatedAt: atTime(addDays(today, -1), '09:15'),
        evidence: { photos: 0, signature: false },
        activity: [{ id: nid('act'), at: atTime(addDays(today, -1), '09:15'), actorId: cityMgrs[0].id, type: 'CREATE', text: 'Assigned to team (fan-out)' }],
      });
    });
  }

  /* ------------------------------------------------ expenses */
  const claims: ExpenseClaim[] = [];
  const policyFor = (g: string) => EXPENSE_POLICIES.find((p) => p.grade === g) ?? EXPENSE_POLICIES[0];
  const monthStart = today.slice(0, 8) + '01';
  const prevMonthStart = addDays(monthStart, -1).slice(0, 8) + '01';
  const mkItems = (e: Employee, from: string, to: string): ExpenseItem[] => {
    const pol = policyFor(e.grade);
    const items: ExpenseItem[] = [];
    const daysW = dateRange(from, to)
      .filter((d) => dayOfWeek(d) !== 0 && !holidaySet.has(d))
      .slice(-6);
    const car = e.customData.vehicle === 'Car';
    for (const d of daysW) {
      const gpsKm = rng.int(18, 66);
      const inflated = rng.chance(0.1);
      const claimedKm = gpsKm + (inflated ? rng.int(9, 22) : rng.int(0, 2));
      const rate = car ? pol.ratePerKmCar : pol.ratePerKmBike;
      items.push({
        id: nid('exi'),
        type: 'TA',
        date: d,
        amount: Math.round(claimedKm * rate),
        description: `Local conveyance (${car ? 'car' : 'two-wheeler'})`,
        travelMode: car ? 'CAR' : 'BIKE',
        claimedKm,
        gpsKm,
        receipt: false,
        violation: inflated,
        violationNote: inflated ? `Claimed ${claimedKm} km vs GPS ${gpsKm} km` : undefined,
      });
      items.push({ id: nid('exi'), type: 'DA', date: d, amount: pol.daPerDay, description: 'Daily allowance', receipt: false, limit: pol.daPerDay, violation: false });
      if (rng.chance(0.18)) {
        const amt = rng.int(250, Math.round(pol.clientMealCap * 1.4));
        const receipt = amt > pol.receiptAbove ? rng.chance(0.9) : rng.chance(0.4);
        const over = amt > pol.clientMealCap;
        items.push({
          id: nid('exi'),
          type: 'CLIENT_MEAL',
          date: d,
          amount: amt,
          description: 'Client lunch',
          receipt,
          receiptName: receipt ? `meal_${d}.jpg` : undefined,
          limit: pol.clientMealCap,
          violation: over || (!receipt && amt > pol.receiptAbove),
          violationNote: over ? `Above cap ₹${pol.clientMealCap}` : !receipt && amt > pol.receiptAbove ? `Receipt missing above ₹${pol.receiptAbove}` : undefined,
        });
      }
      if (rng.chance(0.12))
        items.push({
          id: nid('exi'),
          type: 'MISC',
          date: d,
          amount: rng.int(40, 280),
          description: rng.pick(['Parking', 'Printouts', 'Courier']),
          receipt: rng.chance(0.5),
          limit: pol.miscCap,
          violation: false,
        });
    }
    if (e.grade >= 'G3' && rng.chance(0.5) && daysW[0]) {
      const amt = Math.round(pol.lodgingPerNight * rng.float(0.8, 1.25));
      items.push({
        id: nid('exi'),
        type: 'LODGING',
        date: daysW[0],
        amount: amt,
        description: 'Outstation stay',
        receipt: true,
        receiptName: `hotel_${daysW[0]}.pdf`,
        limit: pol.lodgingPerNight,
        violation: amt > pol.lodgingPerNight,
        violationNote: amt > pol.lodgingPerNight ? `Above cap ₹${pol.lodgingPerNight}/night` : undefined,
      });
      items.push({
        id: nid('exi'),
        type: 'FUEL',
        date: daysW[0],
        amount: rng.int(600, 1800),
        description: 'Fuel for outstation travel',
        receipt: true,
        receiptName: `fuel_${daysW[0]}.jpg`,
        violation: false,
      });
    }
    return items;
  };
  const claimants = profile === 'EMPTY' ? [] : activeStaff.filter((e) => e.workMode !== 'OFFICE' && e.id !== orgAdmin.id);
  for (const e of claimants) {
    const prevItems = mkItems(e, prevMonthStart, addDays(prevMonthStart, 14));
    const prevTotal = prevItems.reduce((s, i) => s + i.amount, 0);
    const prevStatus = rng.chance(0.65) ? 'PAID' : 'APPROVED';
    claims.push({
      id: nid('clm'),
      claimNo: `EXP-${String(7000 + claims.length)}`,
      employeeId: e.id,
      title: `Field expenses ${prevMonthStart.slice(8)}–15 ${monthLabel(prevMonthStart)}`,
      periodFrom: prevMonthStart,
      periodTo: addDays(prevMonthStart, 14),
      items: prevItems,
      total: prevTotal,
      status: prevStatus,
      createdAt: atTime(addDays(prevMonthStart, 15), '18:00'),
      submittedAt: atTime(addDays(prevMonthStart, 15), '18:10'),
      paidAt: prevStatus === 'PAID' ? atTime(addDays(prevMonthStart, 24), '12:00') : undefined,
      exportedAt: prevStatus === 'PAID' ? atTime(addDays(prevMonthStart, 23), '16:00') : undefined,
      history: [{ at: atTime(addDays(prevMonthStart, 15), '18:10'), actor: e.fullName, text: 'Submitted' }],
    });
    const end = addDays(today, -1) < monthStart ? monthStart : addDays(today, -1);
    const curItems = mkItems(e, monthStart, end);
    if (curItems.length === 0) continue;
    const curTotal = curItems.reduce((s, i) => s + i.amount, 0);
    const curStatus = rng.weighted([
      ['SUBMITTED', 55],
      ['DRAFT', 25],
      ['RETURNED', 7],
      ['APPROVED', 13],
    ] as const);
    claims.push({
      id: nid('clm'),
      claimNo: `EXP-${String(7000 + claims.length)}`,
      employeeId: e.id,
      title: `Field expenses ${monthLabel(monthStart)}`,
      periodFrom: monthStart,
      periodTo: end,
      items: curItems,
      total: curTotal,
      status: curStatus,
      createdAt: notAfterNow(atTime(end, '19:00'), 60),
      submittedAt: curStatus === 'DRAFT' ? undefined : notAfterNow(atTime(end, '19:20')),
      history: [{ at: notAfterNow(atTime(end, '19:00'), 60), actor: e.fullName, text: 'Draft created' }],
    });
  }

  /* ------------------------------------------------ targets */
  const targets: Workspace['targets'] = [];
  if (['FMCG', 'DDM', 'PHARMA'].includes(bp.code)) {
    const dom = Number(today.slice(8, 10));
    for (const e of execs.filter((x) => x.status === 'ACTIVE')) {
      const tgt = rng.int(25, 60) * 10000;
      targets.push({ employeeId: e.id, month: prevMonthStart.slice(0, 7), target: tgt, achieved: Math.round(tgt * rng.float(0.72, 1.14)) });
      targets.push({ employeeId: e.id, month: today.slice(0, 7), target: tgt, achieved: Math.round(tgt * (dom / 30) * rng.float(0.7, 1.15)) });
    }
  }

  /* ------------------------------------------------ live locations & geofence events */
  const live: LiveLocation[] = [];
  const geofenceEvents: Workspace['geofenceEvents'] = [];
  for (const e of activeStaff.filter((x) => x.workMode !== 'OFFICE')) {
    const att = attOf.get(`${e.id}|${today}`);
    const todays = visits.filter((v) => v.employeeId === e.id && v.date === today && v.checkInAt).sort((a, b) => (a.checkInAt! < b.checkInAt! ? 1 : -1));
    const last = todays[0];
    const lastCust = last ? customers.find((c) => c.id === last.customerId) : undefined;
    const base = lastCust?.location ?? nodes.find((n) => n.id === e.territoryNodeIds[0])?.center ?? firstCenter;
    const pos = offsetM(base, rng.int(-600, 600), rng.int(-600, 600));
    const tracking = !!att?.checkIn && !att.checkOut;
    const status = !tracking
      ? 'NOT_TRACKING'
      : rng.weighted([
          ['LIVE', 70],
          ['STALE', 18],
          ['OFFLINE', 12],
        ] as const);
    live.push({
      employeeId: e.id,
      lat: pos.lat,
      lng: pos.lng,
      lastPingAt: status === 'OFFLINE' ? addMinutes(now().toISOString(), -rng.int(70, 200)) : tracking ? now().toISOString() : atTime(addDays(today, -1), '18:45'),
      battery: rng.int(14, 96),
      accuracyM: rng.int(5, 40),
      speedKmh: status === 'LIVE' ? rng.pick([0, 0, 12, 18, 26, 34]) : 0,
      status,
      mockDetected: e.id === mockEmp?.id,
      gpsEnabled: status !== 'OFFLINE' || rng.chance(0.5),
      activity: !tracking ? 'Not on duty' : last?.status === 'IN_PROGRESS' ? `At ${lastCust?.name}` : rng.pick(['Travelling', 'Travelling', 'Idle']),
    });
    for (const v of todays) {
      const c = customers.find((x) => x.id === v.customerId)!;
      geofenceEvents.push({ id: nid('gf'), employeeId: e.id, type: 'ENTER', targetType: 'CUSTOMER', targetName: c.name, at: addMinutes(v.checkInAt!, -2), location: c.location });
      if (v.checkOutAt) geofenceEvents.push({ id: nid('gf'), employeeId: e.id, type: 'EXIT', targetType: 'CUSTOMER', targetName: c.name, at: addMinutes(v.checkOutAt, 1), location: c.location });
    }
  }
  if (execs[1] && profile !== 'EMPTY') {
    const terr = nodes.find((n) => n.id === execs[1].territoryNodeIds[0]);
    if (terr?.center)
      geofenceEvents.push({
        id: nid('gf'),
        employeeId: execs[1].id,
        type: 'EXIT',
        targetType: 'TERRITORY',
        targetName: terr.name,
        at: atTime(today, '12:48'),
        location: offsetM(terr.center, 3200, 2600),
      });
  }
  geofenceEvents.sort((a, b) => (a.at < b.at ? 1 : -1));

  /* ------------------------------------------------ assemble workspace */
  const entities = structuredClone(bp.entities);
  const custEntityLive = entities.find((e) => e.isSystem);
  if (custEntityLive) {
    const typeField = custEntityLive.fields.find((f) => f.key === 'type');
    if (typeField) typeField.options = [...bp.customerTypes];
  }
  const ws: Workspace = {
    tenantId: tenant.id,
    demoDate: today,
    profile,
    company: {
      legalName: tenant.legalName,
      displayName: tenant.name,
      gstin: `27AA${empPrefix}${rng.int(1000, 9999)}Q1Z${rng.int(1, 9)}`,
      pan: `AA${empPrefix}${rng.int(1000, 9999)}Q`,
      cin: `U${rng.int(10000, 99999)}MH20${rng.int(10, 22)}PTC${rng.int(100000, 999999)}`,
      address: `${rng.int(2, 18)}th Floor, ${rng.pick(['Business Bay', 'Trade Centre', 'Corporate Avenue'])}, ${regions[0]?.cities[0]?.city ?? 'Pune'}`,
      city: regions[0]?.cities[0]?.city ?? 'Pune',
      state: regions[0]?.cities[0]?.state ?? 'Maharashtra',
      country: tenant.country,
      phone: `+91 20 ${rng.int(4000, 7999)} ${rng.int(1000, 9999)}`,
      email: `info@${domain}`,
      website: `https://www.${domain}`,
      fiscalYearStart: 'April',
      employeeIdPrefix: empPrefix,
    },
    localization: { timezone: tenant.timezone, language: 'en', languagesEnabled: ['en', 'hi', 'mr'], currency: tenant.currency, distanceUnit: 'KM', dateFormat: 'DD MMM YYYY' },
    terminology,
    policies: structuredClone(DEFAULT_POLICIES),
    shifts: [
      { id: 'shift_field', name: 'Field shift', start: '09:30', end: '18:30', graceMin: 15, breakMin: 60, weeklyOffs: [0], appliesTo: 'FIELD' },
      { id: 'shift_office', name: 'Office shift', start: '09:00', end: '18:00', graceMin: 10, breakMin: 60, weeklyOffs: [0, 6], appliesTo: 'OFFICE' },
    ],
    holidays,
    officeLocations: regions.flatMap((r) => r.cities.slice(0, 1)).map((c, i) => ({ id: `ofc_${i + 1}`, name: `${c.city} office`, location: offsetM(c.center, 300, 200), radiusM: 150 })),
    roles,
    employees,
    devices,
    importJobs:
      profile === 'EMPTY'
        ? []
        : [
            {
              id: 'imp_1',
              fileName: 'employees_initial_load.xlsx',
              at: atTime(addDays(today, -410), '15:00'),
              by: orgAdmin.fullName,
              totalRows: employees.length - 2,
              created: employees.length - 2,
              updated: 0,
              failed: 0,
              status: 'COMPLETED',
            },
            {
              id: 'imp_2',
              fileName: 'new_joiners_oct.csv',
              at: atTime(addDays(today, -52), '12:30'),
              by: employees[1]?.fullName ?? orgAdmin.fullName,
              totalRows: 6,
              created: 4,
              updated: 1,
              failed: 1,
              status: 'COMPLETED_WITH_ERRORS',
            },
          ],
    levels,
    nodes,
    assignments,
    restructureLog: [
      {
        id: 'rst_seed_1',
        at: createdAt,
        actor: tenant.orgAdmin.name,
        treeKey: 'ORG_REPORTING',
        op: 'ADD_LEVEL',
        summary: `Initial ${oL.length}-level reporting tree created from blueprint`,
        affectedNodes: nodes.filter((n) => n.treeKey === 'ORG_REPORTING').length,
        closureRowsRebuilt: 0,
        configVersion: 2,
      },
      {
        id: 'rst_seed_2',
        at: createdAt,
        actor: tenant.orgAdmin.name,
        treeKey: 'TERRITORY',
        op: 'ADD_LEVEL',
        summary: `Territory tree with ${tL.length} levels and PostGIS boundaries imported`,
        affectedNodes: nodes.filter((n) => n.treeKey === 'TERRITORY').length,
        closureRowsRebuilt: 0,
        configVersion: 3,
      },
    ],
    entities,
    records,
    forms: structuredClone(bp.forms),
    workflows: [...coreWorkflows(), ...structuredClone(bp.workflows)],
    approvalRules: defaultApprovalRules(finance ? 'role_finance' : 'role_org_admin'),
    kpis: [...CORE_KPIS, ...bp.kpis],
    customers,
    customerTypes: [...bp.customerTypes],
    visitNorms: { A: 4, B: 2, C: 1 },
    visitOutcomes: [...bp.visitOutcomes],
    missedReasons: [...MISSED_REASONS],
    beatPlans,
    visits,
    taskCategories: structuredClone(TASK_CATEGORIES),
    tasks,
    attendance,
    leaveTypes: structuredClone(LEAVE_TYPES),
    leaves,
    corrections,
    live,
    geofenceEvents,
    expensePolicies: structuredClone(EXPENSE_POLICIES),
    claims,
    targets,
    approvals: [],
    delegations:
      delegatingMgr && regionMgrs[0]
        ? [{ id: 'dlg_1', fromUserId: delegatingMgr.id, toUserId: regionMgrs[0].id, startsOn: addDays(today, -1), endsOn: addDays(today, 2), types: 'ALL', reason: 'On approved leave', active: true }]
        : [],
    notifications: [],
    notificationEvents: structuredClone(NOTIFICATION_EVENTS),
    channels: structuredClone(DEFAULT_CHANNELS),
    webhooks: [],
    deliveries: [],
    apiKeys: [],
    audit: [],
    configVersion: 1,
    snapshots: [],
    savedReports: [],
    exports: [],
  };

  /* ------------------------------------------------ approvals through the real engine */
  const settle = (req: ApprovalRequest, outcome: 'APPROVED' | 'REJECTED', upto = req.steps.length, comment?: string) => {
    let t = req.createdAt;
    const n = Math.min(upto, req.steps.length);
    for (let i = 0; i < n; i++) {
      const s = req.steps[i];
      t = addMinutes(t, rng.int(45, 540));
      const dec = outcome === 'REJECTED' && i === n - 1 ? 'REJECTED' : 'APPROVED';
      s.decisions.push({ userId: s.approverIds[0], decision: dec, comment: dec === 'REJECTED' ? comment : undefined, at: t });
      s.status = dec;
      req.history.push({
        at: t,
        actor: employees.find((e) => e.id === s.approverIds[0])?.fullName ?? 'Approver',
        text: `${dec === 'APPROVED' ? 'Approved' : 'Rejected'} at level ${s.levelNo}${comment && dec === 'REJECTED' ? ` — “${comment}”` : ''}`,
      });
    }
    if (outcome === 'REJECTED' || n >= req.steps.length) {
      req.status = outcome;
    } else {
      req.currentStep = n;
      req.steps[n].status = 'PENDING';
      req.steps[n].dueAt = addMinutes(t, req.steps[n].slaHours * 60);
    }
    req.updatedAt = t;
  };
  if (profile !== 'EMPTY') {
    // Leave: historical approvals + pending requests
    for (const lv of leaves) {
      const req = createApproval(ws, {
        type: 'LEAVE',
        refId: lv.id,
        title: `${lv.days} day(s) ${LEAVE_TYPES.find((t) => t.code === lv.typeCode)?.name}`,
        summary: `${lv.from} → ${lv.to} · ${lv.reason}`,
        requesterId: lv.employeeId,
        context: { days: lv.days, leaveType: lv.typeCode },
        createdAt: lv.appliedAt,
      });
      lv.approvalRequestId = req.id;
      settle(req, 'APPROVED');
    }
    const pendingLeaves: [Employee | undefined, number, number, string, string][] = [
      [execs[3], 4, 5, 'CL', 'Sister’s wedding'],
      [execs[7], 9, 13, 'EL', 'Hometown visit'],
      [cityMgrs[0], 6, 6, 'SL', 'Dental procedure'],
      [execs[10], 2, 2, 'CL', 'Personal work'],
    ];
    for (const [emp, a, b2, type, reason] of pendingLeaves) {
      if (!emp) continue;
      const lv = addLeave(emp, addDays(today, a), addDays(today, b2), 'PENDING', type, reason, 0);
      lv.appliedAt = addMinutes(now().toISOString(), -rng.int(60, 1500));
      const req = createApproval(ws, {
        type: 'LEAVE',
        refId: lv.id,
        title: `${lv.days} day(s) ${LEAVE_TYPES.find((t) => t.code === type)?.name}`,
        summary: `${lv.from} → ${lv.to} · ${reason}`,
        requesterId: emp.id,
        context: { days: lv.days, leaveType: type },
        createdAt: lv.appliedAt,
      });
      lv.approvalRequestId = req.id;
      if (lv.days > 3 && rng.chance(0.5)) settle(req, 'APPROVED', 1);
    }
    if (execs[5]) {
      const lv = addLeave(execs[5], addDays(today, -8), addDays(today, -7), 'REJECTED', 'CL', 'Personal work', 12);
      const req = createApproval(ws, {
        type: 'LEAVE',
        refId: lv.id,
        title: '2 day(s) Casual leave',
        summary: `${lv.from} → ${lv.to}`,
        requesterId: execs[5].id,
        context: { days: 2, leaveType: 'CL' },
        createdAt: lv.appliedAt,
      });
      lv.approvalRequestId = req.id;
      settle(req, 'REJECTED', 1, 'Month-end closing week — please reschedule.');
    }
    for (const c of corrections) {
      const req = createApproval(ws, {
        type: 'ATTENDANCE_CORRECTION',
        refId: c.id,
        title: `Missed check-out on ${c.date}`,
        summary: c.reason,
        requesterId: c.employeeId,
        context: { daysAgo: daysSince(c.date, today) },
        createdAt: c.appliedAt,
      });
      c.approvalRequestId = req.id;
    }
    // Mobile-onboarded customers pending verification (one is a fuzzy duplicate)
    const onboarders = execs.slice(0, 3);
    onboarders.forEach((e, i) => {
      const owned = customers.filter((c) => c.ownerUserId === e.id);
      const twin = owned[0];
      const slot = beats.find((b) => b.execId === e.id);
      if (!slot || !twin) return;
      const dup = i === 1;
      const type = bp.customerTypes[0];
      const seq = customers.length + 1;
      const c: Customer = {
        id: `cus_${seq}`,
        code: `${custPrefix}-${slot.city.city.slice(0, 3).toUpperCase()}-${String(seq).padStart(4, '0')}`,
        name: dup ? twin.name.replace(/Stores|Medicals|Traders/, (m) => m.slice(0, -1)) + ' ' : customerName(rng, bp.code, type),
        type,
        category: i === 0 ? 'A' : 'B',
        contactPerson: personName(rng),
        phone: dup ? twin.phone : `9${rng.int(100000000, 999999999)}`,
        address: `Near ${rng.pick(['bus stop', 'temple', 'market'])}, ${slot.terrNode.name}`,
        city: slot.city.city,
        pincode: `${slot.city.pin}${String(rng.int(1, 99)).padStart(2, '0')}`,
        territoryNodeId: slot.terrNode.id,
        location: dup ? offsetM(twin.location, 60, 40) : offsetM(slot.center, rng.int(-900, 900), rng.int(-900, 900)),
        geofenceRadiusM: 200,
        status: 'PENDING_VERIFICATION',
        ownerUserId: e.id,
        source: 'MOBILE',
        createdAt: addMinutes(now().toISOString(), -rng.int(90, 2400)),
        createdBy: e.id,
        data: fillValues(custEntity.fields, rng, today, refs, { type, category: i === 0 ? 'A' : 'B' }),
        duplicateOfId: dup ? twin.id : undefined,
      };
      c.name = c.name.trim();
      delete c.data.type;
      delete c.data.category;
      customers.push(c);
      const req = createApproval(ws, {
        type: 'CUSTOMER_ONBOARDING',
        refId: c.id,
        title: `New ${terminology.customer.toLowerCase()}: ${c.name}`,
        summary: `${c.type} · Class ${c.category} · added from mobile with GPS + photo${dup ? ' · possible duplicate' : ''}`,
        requesterId: e.id,
        context: { category: c.category, customerType: c.type },
        createdAt: c.createdAt,
      });
      void req;
    });
    for (const cl of claims) {
      if (cl.status === 'DRAFT') continue;
      const emp = employees.find((e) => e.id === cl.employeeId)!;
      const violations = cl.items.filter((i) => i.violation).length;
      const req = createApproval(ws, {
        type: 'EXPENSE',
        refId: cl.id,
        title: `${cl.claimNo} · ${cl.title}`,
        summary: `${cl.items.length} items${violations ? ` · ${violations} policy flag(s)` : ''}`,
        requesterId: cl.employeeId,
        amount: cl.total,
        context: { violations, grade: emp.grade },
        createdAt: cl.submittedAt ?? cl.createdAt,
      });
      cl.approvalRequestId = req.id;
      if (cl.status === 'APPROVED' || cl.status === 'PAID') {
        settle(req, 'APPROVED');
        cl.history.push({ at: req.updatedAt, actor: 'Approvers', text: 'Approved at all levels' });
        if (cl.status === 'PAID') cl.history.push({ at: cl.paidAt!, actor: finance?.fullName ?? 'Finance', text: 'Marked paid (payroll export)' });
      } else if (cl.status === 'RETURNED') {
        req.steps[0].decisions.push({ userId: req.steps[0].approverIds[0], decision: 'RETURNED', comment: 'Attach fuel receipts and correct km for 2 days.', at: addMinutes(req.createdAt, 300) });
        req.steps[0].status = 'RETURNED';
        req.status = 'RETURNED';
        req.history.push({ at: addMinutes(req.createdAt, 300), actor: 'Approver', text: 'Returned at level 1 — “Attach fuel receipts and correct km for 2 days.”' });
        cl.history.push({ at: addMinutes(req.createdAt, 300), actor: 'Approver', text: 'Returned for correction' });
      } else if (req.steps.length > 1 && rng.chance(0.4)) {
        settle(req, 'APPROVED', 1);
      }
    }
    // Orders awaiting approval (FMCG-style entity)
    for (const rec of records.filter((r) => r.entityKey === 'order' && r.status === 'SUBMITTED').slice(0, 6)) {
      const amount = Number(rec.data.order_value ?? 0);
      createApproval(ws, {
        type: 'ORDER',
        refId: rec.id,
        title: `Order ${String(rec.data.order_no ?? '')}`,
        summary: `Value ₹${amount.toLocaleString('en-IN')}`,
        requesterId: rec.ownerUserId ?? execs[0].id,
        amount,
        createdAt: atTime(addDays(today, -rng.int(0, 2)), hm(rng.int(600, 1000))),
      });
    }
  }

  /* ------------------------------------------------ notifications, integrations, audit, versions */
  if (profile !== 'EMPTY') {
    for (const e of execs.slice(0, 12)) {
      const t = tasks.find((x) => x.assigneeId === e.id && x.status === 'OPEN');
      if (t) notify(ws, [e.id], { title: 'New task assigned', body: t.title, eventKey: 'task.assigned', module: 'Tasks', link: 'tasks', at: t.createdAt });
      const r = tasks.find((x) => x.assigneeId === e.id && x.status === 'RETURNED');
      if (r) notify(ws, [e.id], { title: 'Task returned for rework', body: r.title, eventKey: 'task.returned', module: 'Tasks', link: 'tasks', priority: 'HIGH', at: r.updatedAt });
      notify(ws, [e.id], {
        title: `${terminology.beatPlan} lock reminder`,
        body: `Submit next week’s ${terminology.beatPlan.toLowerCase()} before ${DEFAULT_POLICIES.beat.lockTime} today.`,
        eventKey: 'beat_plan.locked',
        module: 'Beat plans',
        link: 'beat-plan',
        at: atTime(today, '10:00'),
      });
    }
    if (mockEmp)
      notify(ws, [orgAdmin.id, ...(beats.find((b) => b.execId === mockEmp.id)?.managerId ? [beats.find((b) => b.execId === mockEmp.id)!.managerId!] : [])], {
        title: 'Mock location detected',
        body: `${mockEmp.fullName}: fake-GPS provider detected on device`,
        eventKey: 'gps.mock_location',
        module: 'Security',
        link: 'devices',
        priority: 'HIGH',
        mandatory: true,
        at: atTime(today, '11:12'),
      });
    if (execs[1])
      notify(ws, [orgAdmin.id, cityMgrs[0]?.id ?? orgAdmin.id], {
        title: 'Geofence exit',
        body: `${execs[1].fullName} left assigned territory at 12:48`,
        eventKey: 'geofence.exit',
        module: 'GPS',
        link: 'tracking',
        priority: 'HIGH',
        at: atTime(today, '12:49'),
      });
    notify(ws, [orgAdmin.id], {
      title: 'Usage at 82% of user quota',
      body: 'Active users are approaching your plan limit. Contact Sumago to upgrade.',
      eventKey: 'quota.threshold',
      module: 'Platform',
      link: 'settings',
      at: atTime(addDays(today, -2), '09:00'),
    });
    for (const n of ws.notifications) if (n.at < atTime(addDays(today, -1), '00:00')) n.read = true;

    const ago = (d: number, t: string) => atTime(addDays(today, -d), t);
    ws.webhooks = [
      {
        id: 'wh_1',
        name: 'ERP order sync',
        eventKeys: ['order.approved', 'visit.completed'],
        targetUrl: 'https://erp.example-client.com/hooks/beatplan',
        secretPreview: 'whsec_••••••8f2a',
        active: true,
        createdAt: ago(200, '11:00'),
        maxAttempts: 6,
        lastDeliveryAt: ago(0, '12:05'),
        successRate: 98.6,
      },
      {
        id: 'wh_2',
        name: 'Payroll claims export',
        eventKeys: ['expense.approved'],
        targetUrl: 'https://payroll.example.com/api/claims',
        secretPreview: 'whsec_••••••19cd',
        active: true,
        createdAt: ago(150, '15:30'),
        maxAttempts: 6,
        lastDeliveryAt: ago(1, '18:30'),
        successRate: 91.2,
      },
      {
        id: 'wh_3',
        name: 'Data lake (paused)',
        eventKeys: ['attendance.marked', 'visit.completed'],
        targetUrl: 'https://ingest.example-lake.io/v1/events',
        secretPreview: 'whsec_••••••77b0',
        active: false,
        createdAt: ago(90, '10:00'),
        maxAttempts: 4,
        lastDeliveryAt: ago(12, '09:00'),
        successRate: 72.4,
      },
    ];
    for (let i = 0; i < 26; i++) {
      const wh = ws.webhooks[i % 3 === 2 ? 1 : 0];
      const fail = i % 9 === 4;
      const retry = i % 13 === 6;
      const ev = rng.pick(wh.eventKeys);
      ws.deliveries.push({
        id: nid('dlv'),
        webhookId: wh.id,
        eventKey: ev,
        at: addMinutes(nowISO(), -(20 + i * 95)),
        status: fail ? 'FAILED' : retry ? 'RETRYING' : 'SUCCESS',
        httpStatus: fail ? 503 : retry ? 429 : 200,
        attempt: fail ? 6 : retry ? 2 : 1,
        durationMs: rng.int(90, fail ? 30000 : 900),
        payload: JSON.stringify({ event: ev, tenant: tenant.code, id: `evt_${rng.int(100000, 999999)}`, occurred_at: addMinutes(nowISO(), -(20 + i * 95)) }),
        signature: `sha256=${rng.int(10 ** 8, 10 ** 9 - 1).toString(16)}…`,
      });
    }
    ws.apiKeys = [
      {
        id: 'key_1',
        name: 'SAP connector (prod)',
        prefix: 'bp_live_7Hq2',
        scopes: ['visits:read', 'orders:read', 'customers:read', 'customers:write'],
        createdAt: ago(240, '10:00'),
        createdBy: orgAdmin.fullName,
        lastUsedAt: ago(0, '11:58'),
        expiresAt: addDays(today, 125),
        status: 'ACTIVE',
        callsThisMonth: 48210,
      },
      {
        id: 'key_2',
        name: 'BI dashboard (read-only)',
        prefix: 'bp_live_Lm9x',
        scopes: ['reports:read', 'kpis:read'],
        createdAt: ago(120, '16:00'),
        createdBy: orgAdmin.fullName,
        lastUsedAt: ago(1, '07:00'),
        status: 'ACTIVE',
        callsThisMonth: 3120,
      },
      {
        id: 'key_3',
        name: 'Old Tally sync',
        prefix: 'bp_live_Qa1c',
        scopes: ['expenses:read'],
        createdAt: ago(380, '12:00'),
        createdBy: orgAdmin.fullName,
        lastUsedAt: ago(95, '10:00'),
        status: 'REVOKED',
        callsThisMonth: 0,
      },
    ];
    ws.savedReports = [
      {
        id: 'sr_1',
        name: 'Weekly visit summary by area',
        dataset: 'visits',
        columns: ['date', 'employee', 'customer', 'status', 'durationMin', 'outcome'],
        filters: [{ id: 'f1', column: 'status', operator: 'eq', value: 'COMPLETED' }],
        groupBy: 'employee',
        sort: { column: 'date', dir: 'desc' },
        createdBy: orgAdmin.id,
        createdAt: ago(30, '10:00'),
        shared: true,
      },
      {
        id: 'sr_2',
        name: 'Late arrivals this month',
        dataset: 'attendance',
        columns: ['date', 'employee', 'status', 'checkIn', 'lateMinutes'],
        filters: [{ id: 'f1', column: 'status', operator: 'eq', value: 'LATE' }],
        sort: { column: 'lateMinutes', dir: 'desc' },
        createdBy: employees[1]?.id ?? orgAdmin.id,
        createdAt: ago(12, '10:00'),
        shared: false,
      },
      {
        id: 'sr_3',
        name: 'Claims with policy flags',
        dataset: 'claims',
        columns: ['claimNo', 'employee', 'total', 'status', 'violations'],
        filters: [{ id: 'f1', column: 'violations', operator: 'gt', value: '0' }],
        createdBy: finance?.id ?? orgAdmin.id,
        createdAt: ago(6, '10:00'),
        shared: true,
      },
    ];
    ws.exports = [
      { id: 'exp_1', reportName: 'RPT-01 Daily Attendance Register', format: 'XLSX', requestedBy: orgAdmin.fullName, at: ago(0, '09:10'), status: 'READY', rows: 312, sizeKb: 84 },
      { id: 'exp_2', reportName: 'RPT-18 Expense Claims Register', format: 'CSV', requestedBy: finance?.fullName ?? orgAdmin.fullName, at: ago(1, '17:40'), status: 'READY', rows: 58, sizeKb: 12 },
      { id: 'exp_3', reportName: 'RPT-06 Beat Plan Adherence', format: 'PDF', requestedBy: orgAdmin.fullName, at: ago(3, '11:00'), status: 'READY', rows: 120, sizeKb: 210 },
    ];
    const actors = [orgAdmin, employees[1], finance ?? orgAdmin, cityMgrs[0] ?? orgAdmin];
    const auditSeed: [number, string, string, string, string, unknown, unknown][] = [
      [0, 'auth.login', 'Authentication', 'Web portal', 'session', null, { method: 'OTP', mfa: true }],
      [0, 'approval.decided', 'Approvals', 'APR-1012', 'approval', { status: 'PENDING' }, { status: 'APPROVED' }],
      [1, 'report.exported', 'Reports', 'RPT-18 Expense Claims Register (CSV)', 'export', null, { rows: 58 }],
      [2, 'policy.updated', 'Organization', 'Visit policy', 'policy', { 'visit.radiusM': 150 }, { 'visit.radiusM': 200 }],
      [3, 'form.published', 'Form Builder', visitForm?.name ?? 'Visit form', 'form', { version: 3 }, { version: 4 }],
      [4, 'role.updated', 'Roles', tplRole(2)?.name ?? 'Manager', 'role', { permissions: 41 }, { permissions: 43 }],
      [5, 'device.revoked', 'Devices', execs[6]?.fullName ?? 'Employee', 'device', { status: 'ACTIVE' }, { status: 'REVOKED', wipe: true }],
      [6, 'hierarchy.node_added', 'Hierarchy', beats[2]?.orgNode.name ?? 'Node', 'node', null, { parent: cityNodes[0]?.node.name }],
      [8, 'employee.imported', 'Employees', 'new_joiners_oct.csv', 'import', null, { created: 4, updated: 1, failed: 1 }],
      [9, 'webhook.updated', 'Integrations', 'Data lake (paused)', 'webhook', { active: true }, { active: false }],
      [11, 'workflow.updated', 'Workflow Builder', 'Task lifecycle', 'workflow', { returnRequiresComment: false }, { returnRequiresComment: true }],
      [14, 'apikey.created', 'Integrations', 'BI dashboard (read-only)', 'apikey', null, { scopes: ['reports:read', 'kpis:read'] }],
      [20, 'approval_rule.updated', 'Approval Rules', 'High-value claims (> ₹5,000)', 'rule', { levels: 2 }, { levels: 3 }],
      [26, 'terminology.updated', 'Organization', 'customer', 'terminology', { customer: 'Customer' }, { customer: terminology.customer }],
    ];
    ws.audit = auditSeed.map(([d, action, module, target, , before, after], i) => {
      const a = actors[i % actors.length];
      return {
        id: `aud_${i + 1}`,
        at: ago(d, hm(rng.int(560, 1100))),
        actorId: a.id,
        actorName: a.fullName,
        actorType: 'TENANT_USER',
        tenantId: tenant.id,
        module,
        action,
        target,
        before: before ?? undefined,
        after: after ?? undefined,
        ip: `49.36.${rng.int(10, 250)}.${rng.int(2, 250)}`,
        deviceId: i % 3 === 0 ? `WEB-CHROME-${rng.int(1000, 9999)}` : `WEB-EDGE-${rng.int(1000, 9999)}`,
      } satisfies AuditEntry;
    });
    ws.audit.push({
      id: 'aud_sys_1',
      at: ago(15, '02:00'),
      actorId: 'system',
      actorName: 'Sumago Support (read-only)',
      actorType: 'PLATFORM',
      tenantId: tenant.id,
      module: 'Support access',
      action: 'support.session_started',
      target: 'Ticket SUP-4471',
      after: { durationMinutes: 30, accessLevel: 'READ_ONLY' },
      ip: '13.232.10.4',
      deviceId: 'PLATFORM-CONSOLE',
      reason: 'Investigating sync conflict report',
    });
    ws.audit.sort((a, b) => (a.at < b.at ? 1 : -1));
  }

  // Version history: earlier versions keep metadata only; the last three carry full snapshots for diff & rollback.
  const finalBundle = snapshotBundle(ws);
  if (profile === 'EMPTY') {
    ws.configVersion = 1;
    ws.snapshots = [{ version: 1, at: nowSafe(), by: 'Super Admin', area: 'BLUEPRINT', summary: `${bp.name} blueprint v${bp.version} applied at onboarding`, data: finalBundle }];
  } else {
    const history: [string, Workspace['snapshots'][number]['area'], string][] = [
      ['Super Admin', 'BLUEPRINT', `${bp.name} blueprint v${bp.version} applied at onboarding`],
      [tenant.orgAdmin.name, 'HIERARCHY', 'Reporting tree created (4 levels)'],
      [tenant.orgAdmin.name, 'HIERARCHY', 'Territory tree & boundaries imported'],
      [tenant.orgAdmin.name, 'ROLES', 'Created HR Admin, Finance Manager and MIS Analyst roles'],
      [tenant.orgAdmin.name, 'TERMINOLOGY', 'Terminology customised'],
      [tenant.orgAdmin.name, 'POLICIES', 'GPS mode set to periodic (15 min)'],
      [tenant.orgAdmin.name, 'APPROVALS', 'Expense rules: added > ₹5,000 high-value route'],
      [tenant.orgAdmin.name, 'FORMS', `${visitForm?.name ?? 'Visit form'} v2 published`],
      [tenant.orgAdmin.name, 'CALENDAR', 'Holiday list uploaded (CSV)'],
      [tenant.orgAdmin.name, 'WORKFLOWS', 'Task return now requires a comment'],
      [tenant.orgAdmin.name, 'ROLES', 'Field role: GPS override to live (120 s)'],
    ];
    const v22 = structuredClone(finalBundle);
    v22.policies.visit.radiusM = 150;
    const v23 = structuredClone(finalBundle);
    const vf = v23.forms.find((f) => f.purpose === 'VISIT');
    if (vf) vf.fields = vf.fields.slice(0, Math.max(1, vf.fields.length - 1));
    ws.snapshots = history.map((h, i) => ({ version: i + 1, at: atTime(addDays(today, -400 + i * 30), '12:00'), by: h[0], area: h[1], summary: h[2], data: null }));
    ws.snapshots.push({ version: 12, at: atTime(addDays(today, -40), '12:00'), by: tenant.orgAdmin.name, area: 'POLICIES', summary: 'Visit check-in radius set to 150 m', data: v22 });
    ws.snapshots.push({
      version: 13,
      at: atTime(addDays(today, -2), '15:20'),
      by: tenant.orgAdmin.name,
      area: 'POLICIES',
      summary: 'Visit check-in radius widened to 200 m',
      data: { ...v23, forms: v22.forms.map((f) => (f.purpose === 'VISIT' ? (vf ?? f) : f)) },
    });
    ws.snapshots.push({
      version: 14,
      at: atTime(addDays(today, -1), '11:05'),
      by: tenant.orgAdmin.name,
      area: 'FORMS',
      summary: `${visitForm?.name ?? 'Visit form'}: added “${visitForm?.fields[visitForm.fields.length - 1]?.label ?? 'field'}”`,
      data: finalBundle,
    });
    ws.snapshots.reverse();
    ws.configVersion = 14;
  }
  clampFutureEvents(ws);
  return ws;
}

/** Timestamp fields that are deadlines or schedules, which may legitimately lie in the future. */
const FUTURE_OK = new Set(['lockAt', 'dueAt', 'expiresAt', 'trialEndsAt', 'startsAt', 'endsAt']);

/**
 * The generator schedules some of today's activity at fixed clock times and dates next week's plans
 * from "last Friday", so — depending on the time and weekday the demo is opened — a few past-event
 * timestamps can land after the demo clock's "now". Pull those back to just before now, keeping
 * their relative order (monotonic mapping), so nothing reads as having happened in the future.
 */
function clampFutureEvents(ws: Workspace): void {
  const nowMs = now().getTime();
  const nowIso = new Date(nowMs).toISOString();
  const pull = (iso: string) => {
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t) || t <= nowMs) return iso;
    return new Date(nowMs - 120_000 + 60_000 * (1 - Math.exp(-(t - nowMs) / 21_600_000))).toISOString();
  };
  const walk = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) {
      for (const v of o) walk(v);
      return;
    }
    const rec = o as Record<string, unknown>;
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v === 'string') {
        if ((k === 'at' || k.endsWith('At') || k === 'occurred_at') && !FUTURE_OK.has(k) && v.length > 10 && v > nowIso) rec[k] = pull(v);
      } else if (v && typeof v === 'object' && k !== 'snapshots') walk(v);
    }
    if (typeof rec.checkInAt === 'string' && typeof rec.checkOutAt === 'string' && rec.checkOutAt < rec.checkInAt) rec.checkOutAt = rec.checkInAt;
  };
  walk(ws);
}

function daysSince(fromISO: string, toISO: string): number {
  return Math.max(0, Math.round((new Date(toISO).getTime() - new Date(fromISO).getTime()) / 86400000));
}

function monthLabel(dateISO: string): string {
  return new Date(dateISO + 'T00:00:00').toLocaleString('en-IN', { month: 'short', year: 'numeric' });
}

function nowSafe() {
  return now().toISOString();
}
