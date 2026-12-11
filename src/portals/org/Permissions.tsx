import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Check, ChevronDown, ChevronRight, Eye, Info, KeyRound, Lock, LockKeyhole, Minus, Plus, RotateCcw, Save, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react';
import type { DataScope, Role, Terminology, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { broadestScope, isOrgAdmin, permissionsOfRoles, SCOPE_META, scopedCustomerIds, scopedEmployeeIds, userRoles } from '@/lib/rbac';
import { activeAssignments, nodeById } from '@/lib/hierarchy';
import { mutateWs, useWorkspace, useWriteBlock } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { personasOf, usePerms, useTerm } from '@/hooks';
import { EMP_NAV, entityNavGroup, MGR_NAV, navLabel, ORG_NAV, type NavGroup, type NavItem } from '@/app/nav';
import { Badge, Button, Callout, PageHeader, Panel, SearchInput, Segmented, Select, Switch, Tabs } from '@/components/ui';
import { permissionCatalogue, type PermGroupView } from '@/features/rbac/shared';
import { ScopeBadge } from './Roles';

type Draft = Record<string, Set<string>>;

const toSets = (roles: Role[]): Draft => Object.fromEntries(roles.map((r) => [r.id, new Set(r.permissions)]));
const sameSet = (a: Set<string> | undefined, b: Set<string> | undefined) => {
  if (!a || !b) return a === b;
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
};

export default function PermissionsPage() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const canManage = perms.has('role.record.manage') && !block;

  /* ---------------- draft matrix ---------------- */
  const saved = useMemo(() => toSets(ws.roles), [ws.roles]);
  const prevSaved = useRef(saved);
  const [draft, setDraft] = useState<Draft>(() => toSets(ws.roles));
  useEffect(() => {
    // Saved state changed (save, new role…): keep unsaved edits, refresh untouched roles.
    setDraft((prev) => {
      const next: Draft = {};
      for (const r of ws.roles) {
        const p = prev[r.id];
        next[r.id] = p && !sameSet(p, prevSaved.current[r.id]) ? p : new Set(saved[r.id]);
      }
      return next;
    });
    prevSaved.current = saved;
  }, [saved, ws.roles]);

  const changedRoles = ws.roles.filter((r) => !sameSet(draft[r.id], saved[r.id]));
  const diffOf = (id: string) => {
    const d = draft[id] ?? new Set<string>();
    const s = saved[id] ?? new Set<string>();
    let add = 0;
    let rem = 0;
    for (const x of d) if (!s.has(x)) add++;
    for (const x of s) if (!d.has(x)) rem++;
    return { add, rem };
  };

  const toggle = (roleId: string, keys: string[], on: boolean) =>
    setDraft((prev) => {
      const set = new Set(prev[roleId]);
      for (const k of keys) {
        if (on) set.add(k);
        else set.delete(k);
      }
      return { ...prev, [roleId]: set };
    });

  const save = () => {
    const summary = changedRoles.map((r) => `${r.name} (+${diffOf(r.id).add}/−${diffOf(r.id).rem})`).join(', ');
    const ok = mutateWs(
      (d) => {
        for (const r of changedRoles) {
          const role = d.roles.find((x) => x.id === r.id);
          if (role) role.permissions = Array.from(draft[r.id]).sort();
        }
      },
      {
        config: { area: 'ROLES', summary: `Updated permissions: ${summary}` },
        audit: { module: 'Roles', action: 'role.permissions_updated', target: changedRoles.map((r) => r.name).join(', '), before: Object.fromEntries(changedRoles.map((r) => [r.name, saved[r.id].size])), after: Object.fromEntries(changedRoles.map((r) => [r.name, draft[r.id].size])) },
      },
    );
    if (ok) toast.success('Permissions saved', `${changedRoles.length} role(s) updated. Menus and actions change for their holders immediately.`);
  };
  const discard = () => setDraft(toSets(ws.roles));

  /* ---------------- matrix view state ---------------- */
  const catalogue = useMemo(() => permissionCatalogue(ws), [ws]);
  const requestedRole = params.get('role');
  const [focus, setFocus] = useState<string>(() => {
    if (requestedRole && ws.roles.some((r) => r.id === requestedRole)) return requestedRole;
    if (typeof window !== 'undefined' && window.innerWidth < 768) return ws.roles.find((r) => !r.isSystem && r.isActive)?.id ?? 'ALL';
    return 'ALL';
  });
  const [showInactive, setShowInactive] = useState(false);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'changed' | 'sensitive'>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const columns = ws.roles.filter((r) => (focus === 'ALL' ? r.isActive || showInactive : r.id === focus));
  const visibleGroups = catalogue
    .map((g) => ({
      ...g,
      perms: g.perms.filter((p) => {
        if (q && !`${p.label} ${p.key}`.toLowerCase().includes(q.toLowerCase()) && !g.label.toLowerCase().includes(q.toLowerCase())) return false;
        if (filter === 'sensitive' && !p.sensitive) return false;
        if (filter === 'changed' && !columns.some((r) => (draft[r.id]?.has(p.key) ?? false) !== (saved[r.id]?.has(p.key) ?? false))) return false;
        return true;
      }),
    }))
    .filter((g) => g.perms.length > 0);

  return (
    <>
      <PageHeader
        icon={KeyRound}
        title="Permissions"
        description="Granular module · entity · action permissions per role, including permissions generated for your dynamic entities. Unsaved changes are previewed live in “Simulate access” before you save."
        breadcrumbs={[{ label: 'Roles', to: '/org/roles' }, { label: 'Permissions' }]}
        actions={
          <Button icon={ShieldCheck} onClick={() => navigate('/org/roles')}>
            Manage roles
          </Button>
        }
      />
      {block && <Callout tone="warning" className="mb-4" title="Read-only">{block}</Callout>}
      {!perms.has('role.record.manage') && (
        <Callout tone="neutral" className="mb-4" title="View only">
          Editing requires <span className="font-mono">role.record.manage</span>. You can still simulate access.
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel
          className="min-w-0"
          title="Permission matrix"
          description={`${catalogue.reduce((n, g) => n + g.perms.length, 0)} permissions in ${catalogue.length} groups · ${catalogue.filter((g) => g.dynamic).length} dynamic entity group(s)`}
          bodyClassName="flex flex-col"
          actions={
            <Select
              selectSize="sm"
              className="w-52"
              value={focus}
              onChange={setFocus}
              options={[{ value: 'ALL', label: 'All roles (columns)' }, ...ws.roles.map((r) => ({ value: r.id, label: `Only: ${r.name}${r.isActive ? '' : ' (inactive)'}` }))]}
            />
          }
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <SearchInput value={q} onChange={setQ} placeholder="Search permissions…" className="min-w-[180px] flex-1" />
            <Segmented size="sm" value={filter} onChange={setFilter} options={[{ key: 'all', label: 'All' }, { key: 'changed', label: 'Changed' }, { key: 'sensitive', label: 'Sensitive' }]} />
            {focus === 'ALL' && <Switch size="sm" checked={showInactive} onChange={setShowInactive} label={<span className="text-xs font-normal text-ink-2">Inactive roles</span>} />}
          </div>
          <div className="max-h-[68vh] min-h-[320px] overflow-auto">
            <table className="w-full border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr>
                  <th className="sticky top-0 left-0 z-30 min-w-[170px] border-b sm:min-w-[230px] border-line bg-slate-50 px-3 py-2 text-left text-xs font-medium text-ink-3">Permission</th>
                  {columns.map((r) => {
                    const changed = changedRoles.some((c) => c.id === r.id);
                    return (
                      <th key={r.id} className={cn('sticky top-0 z-20 w-[84px] min-w-[84px] border-b sm:w-[104px] sm:min-w-[104px] border-l border-line bg-slate-50 px-2 py-2 text-center align-bottom', !r.isActive && 'opacity-60')}>
                        <button type="button" onClick={() => setFocus(focus === r.id ? 'ALL' : r.id)} className="flex w-full flex-col items-center gap-1" title={focus === r.id ? 'Show all roles' : `Focus on ${r.name}`}>
                          <span className="flex max-w-full items-center gap-1">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                            <span className="truncate text-xs font-semibold text-ink">{r.name}</span>
                            {r.isSystem && <Lock size={10} className="shrink-0 text-ink-3" />}
                          </span>
                          <span className="text-[10px] text-ink-3">{SCOPE_META[r.dataScope].label}</span>
                          <span className={cn('rounded px-1 text-[10px] tabular', changed ? 'bg-amber-100 text-amber-800' : 'bg-white text-ink-3 ring-1 ring-line')}>
                            {draft[r.id]?.size ?? 0}
                            {changed && ` · +${diffOf(r.id).add}/−${diffOf(r.id).rem}`}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visibleGroups.map((g) => (
                  <GroupRows
                    key={g.key}
                    group={g}
                    columns={columns}
                    draft={draft}
                    saved={saved}
                    collapsed={collapsed.has(g.key) && !q}
                    onCollapse={() =>
                      setCollapsed((c) => {
                        const n = new Set(c);
                        if (n.has(g.key)) n.delete(g.key);
                        else n.add(g.key);
                        return n;
                      })
                    }
                    canEdit={canManage}
                    onToggle={toggle}
                  />
                ))}
                {visibleGroups.length === 0 && (
                  <tr>
                    <td colSpan={columns.length + 1} className="px-4 py-10 text-center text-[13px] text-ink-3">
                      {filter === 'changed' ? 'No unsaved changes.' : 'No permission matches.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className={cn('flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5', changedRoles.length ? 'bg-amber-50/70' : 'bg-slate-50/60')}>
            {changedRoles.length ? (
              <span className="min-w-0 flex-1 text-xs text-amber-900">
                <span className="font-semibold">Unsaved:</span> {changedRoles.map((r) => `${r.name} (+${diffOf(r.id).add}/−${diffOf(r.id).rem})`).join(' · ')}
              </span>
            ) : (
              <span className="flex-1 text-xs text-ink-3">Click a cell to grant or revoke; click a group row checkbox to toggle the whole group for a role.</span>
            )}
            <Button size="sm" icon={RotateCcw} onClick={discard} disabled={!changedRoles.length}>
              Discard
            </Button>
            <Button size="sm" variant="primary" icon={Save} onClick={save} disabled={!changedRoles.length || !canManage}>
              Save changes
            </Button>
          </div>
        </Panel>

        <SimulatePanel ws={ws} draft={draft} saved={saved} preferRole={focus !== 'ALL' ? focus : requestedRole} />
      </div>

      <Panel className="mt-4" title="How effective access is computed">
        <div className="grid grid-cols-1 gap-4 px-4 py-3 text-[13px] text-ink-2 md:grid-cols-2 xl:grid-cols-4">
          <Explain n={1} title="Union of roles">Every role on the employee record plus every role granted through an active node assignment. A permission granted by any one role is granted.</Explain>
          <Explain n={2} title="Broadest scope">Data scope precedence: Own → Territory subtree → Reporting subtree → Organization. Scopes combine — the person sees the union of the records each scope reveals.</Explain>
          <Explain n={3} title="Inactive roles grant nothing">Deactivating a role removes its permissions from all holders at once; assignments stay so it can be reactivated.</Explain>
          <Explain n={4} title="Org Admin is a system role">It always has full access within Super Admin quotas and cannot be edited or deactivated.</Explain>
        </div>
      </Panel>
    </>
  );
}

function Explain({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{n}</span>
      <div>
        <div className="font-medium text-ink">{title}</div>
        <p className="text-xs text-ink-3">{children}</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ matrix rows */

function GroupRows({ group, columns, draft, saved, collapsed, onCollapse, canEdit, onToggle }: { group: PermGroupView; columns: Role[]; draft: Draft; saved: Draft; collapsed: boolean; onCollapse: () => void; canEdit: boolean; onToggle: (roleId: string, keys: string[], on: boolean) => void }) {
  const keys = group.perms.map((p) => p.key);
  return (
    <>
      <tr>
        <td className="sticky left-0 z-10 border-b border-line bg-slate-100/90 px-3 py-1.5">
          <button type="button" onClick={onCollapse} className="flex w-full items-center gap-1.5 text-left">
            {collapsed ? <ChevronRight size={14} className="text-ink-3" /> : <ChevronDown size={14} className="text-ink-3" />}
            <span className="text-xs font-semibold text-ink">{group.label}</span>
            <span className={cn('rounded px-1 text-[10px]', group.dynamic ? 'bg-violet-100 text-violet-700' : 'bg-white text-ink-3 ring-1 ring-line')}>{group.module}</span>
          </button>
        </td>
        {columns.map((r) => {
          const set = draft[r.id] ?? new Set<string>();
          const n = keys.filter((k) => set.has(k)).length;
          const locked = r.isSystem || !canEdit;
          return (
            <td key={r.id} className="border-b border-l border-line bg-slate-100/90 px-2 py-1.5 text-center">
              <span className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  aria-label={`${group.label} for ${r.name}`}
                  checked={n === keys.length}
                  ref={(el) => {
                    if (el) el.indeterminate = n > 0 && n < keys.length;
                  }}
                  disabled={locked}
                  onChange={() => onToggle(r.id, keys, n !== keys.length)}
                  className="h-3.5 w-3.5 accent-[var(--brand)] disabled:opacity-50"
                />
                <span className="text-[10px] text-ink-3 tabular">
                  {n}/{keys.length}
                </span>
              </span>
            </td>
          );
        })}
      </tr>
      {!collapsed &&
        group.perms.map((p) => (
          <tr key={p.key} className="group">
            <td className="sticky left-0 z-10 border-b border-line bg-surface px-3 py-1.5 group-hover:bg-slate-50">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] leading-snug text-ink">{p.label}</span>
                {p.sensitive && <span title="Sensitive permission"><LockKeyhole size={11} className="shrink-0 text-amber-600" /></span>}
              </div>
              <div className="font-mono text-[10px] break-all text-ink-4">{p.key}</div>
            </td>
            {columns.map((r) => {
              const on = draft[r.id]?.has(p.key) ?? false;
              const was = saved[r.id]?.has(p.key) ?? false;
              const locked = r.isSystem || !canEdit;
              return (
                <td key={r.id} className="border-b border-l border-line px-2 py-1.5 text-center group-hover:bg-slate-50">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`${p.label} — ${r.name}`}
                    disabled={locked}
                    onClick={() => onToggle(r.id, [p.key], !on)}
                    title={r.isSystem ? 'System role — always full access' : on !== was ? (on ? 'Will be granted (unsaved)' : 'Will be revoked (unsaved)') : undefined}
                    className={cn(
                      'inline-flex h-5 w-5 items-center justify-center rounded border transition-colors',
                      on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line-strong bg-surface text-transparent hover:border-brand-400',
                      on !== was && 'ring-2 ring-amber-400 ring-offset-1',
                      locked && 'cursor-not-allowed opacity-60',
                    )}
                  >
                    {r.isSystem ? <Lock size={10} /> : on ? <Check size={13} /> : null}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
    </>
  );
}

/* ------------------------------------------------------------------ simulate access */

interface ActionDef {
  label: (t: Terminology) => string;
  perm: string;
}

const ACTIONS: ActionDef[] = [
  { label: (t) => `Create ${t.customer.toLowerCase()}`, perm: 'customer.record.create' },
  { label: (t) => `Verify ${t.customer.toLowerCase()}`, perm: 'customer.record.verify' },
  { label: (t) => `Approve ${t.beatPlan.toLowerCase()}`, perm: 'bpl.plan.approve' },
  { label: (t) => `Unplanned ${t.visit.toLowerCase()}`, perm: 'visit.unplanned.create' },
  { label: (t) => `Assign ${t.task.toLowerCase()}`, perm: 'task.record.create' },
  { label: () => 'Approve claims', perm: 'exp.claim.approve' },
  { label: () => 'Export report', perm: 'report.export.run' },
  { label: () => 'Restructure hierarchy', perm: 'hierarchy.restructure.execute' },
  { label: () => 'Manage roles', perm: 'role.record.manage' },
  { label: () => 'Wipe device', perm: 'device.record.wipe' },
  { label: () => 'Roll back config', perm: 'config.version.rollback' },
  { label: () => 'Manage webhooks', perm: 'integration.webhook.manage' },
];

const PORTALS: { key: string; label: string; perm: string }[] = [
  { key: 'org', label: 'Org portal', perm: 'portal.org.access' },
  { key: 'mgr', label: 'Manager', perm: 'portal.manager.access' },
  { key: 'emp', label: 'Employee web', perm: 'portal.employee.access' },
  { key: 'mob', label: 'Mobile app', perm: 'portal.mobile.access' },
];

const PORTAL_PERM = { org: 'portal.org.access', mgr: 'portal.manager.access', emp: 'portal.employee.access' } as const;

function withDraft(ws: Workspace, draft: Draft, userId: string, whatIf: string[] | null): Workspace {
  return {
    ...ws,
    roles: ws.roles.map((r) => ({ ...r, permissions: Array.from(draft[r.id] ?? []) })),
    employees: whatIf ? ws.employees.map((e) => (e.id === userId ? { ...e, roleIds: whatIf } : e)) : ws.employees,
  };
}

function SimulatePanel({ ws, draft, saved, preferRole }: { ws: Workspace; draft: Draft; saved: Draft; preferRole: string | null }) {
  const term = useTerm();
  const personas = useMemo(() => personasOf(ws), [ws]);
  const pickDefault = () => {
    if (preferRole) {
      const holder = ws.employees.find((e) => e.status === 'ACTIVE' && (e.roleIds.includes(preferRole) || activeAssignments(ws).some((a) => a.userId === e.id && a.roleId === preferRole)));
      if (holder) return holder.id;
    }
    return personas.find((p) => p.suggestedPortal === 'MANAGER')?.userId ?? personas[0]?.userId ?? ws.employees[0]?.id ?? '';
  };
  const [userId, setUserId] = useState(pickDefault);
  useEffect(() => {
    if (preferRole) setUserId(pickDefault());
  }, [preferRole]); // eslint-disable-line react-hooks/exhaustive-deps
  const emp = ws.employees.find((e) => e.id === userId);
  const [whatIf, setWhatIf] = useState<string[] | null>(null);
  useEffect(() => setWhatIf(null), [userId]);
  const [portalTab, setPortalTab] = useState<'org' | 'mgr' | 'emp'>('org');
  const [showHidden, setShowHidden] = useState(true);

  const directRoleIds = whatIf ?? emp?.roleIds ?? [];
  const nodeRoles = activeAssignments(ws).filter((a) => a.userId === userId);

  const sim = useMemo(() => {
    const draftWs = withDraft(ws, draft, userId, whatIf);
    const savedWs = withDraft(ws, saved, userId, whatIf);
    const roles = userRoles(draftWs, userId);
    const admin = isOrgAdmin(draftWs, userId);
    const set = permissionsOfRoles(roles);
    const savedSet = permissionsOfRoles(userRoles(savedWs, userId));
    return {
      roles,
      admin,
      set,
      has: (p: string) => admin || set.has(p),
      savedHas: (p: string) => admin || savedSet.has(p),
      scope: broadestScope(roles) as DataScope,
      scopes: Array.from(new Set(roles.map((r) => r.dataScope))),
    };
  }, [ws, draft, saved, userId, whatIf]);

  const counts = useMemo(() => {
    const w = withDraft(ws, saved, userId, whatIf);
    return { employees: scopedEmployeeIds(w, userId).size, customers: scopedCustomerIds(w, userId).size };
  }, [ws, saved, userId, whatIf]);

  const orgGroups = useMemo(() => {
    const rec = entityNavGroup(ws.entities);
    if (!rec) return ORG_NAV;
    const idx = ORG_NAV.findIndex((g) => g.label === 'Customers & territory');
    return [...ORG_NAV.slice(0, idx + 1), rec, ...ORG_NAV.slice(idx + 1)];
  }, [ws.entities]);
  const navFor = { org: orgGroups, mgr: MGR_NAV, emp: EMP_NAV }[portalTab];
  const portalPerm = PORTAL_PERM[portalTab];
  const visibleOf = (i: NavItem, has: (p: string) => boolean) => !i.perm || (Array.isArray(i.perm) ? i.perm.some(has) : has(i.perm));
  // A menu item is reachable only if the portal itself is open to the user and the item's permission is held.
  const countVisible = (groups: NavGroup[], has: (p: string) => boolean, portal: keyof typeof PORTAL_PERM) => (has(PORTAL_PERM[portal]) ? groups.reduce((n, g) => n + g.items.filter((i) => visibleOf(i, has)).length, 0) : 0);

  const grantedBy = (perm: string) => sim.roles.filter((r) => draft[r.id]?.has(perm)).map((r) => r.name);
  const catalogue = permissionCatalogue(ws);

  const toggleWhatIf = (roleId: string) => {
    const cur = whatIf ?? emp?.roleIds ?? [];
    setWhatIf(cur.includes(roleId) ? cur.filter((r) => r !== roleId) : [...cur, roleId]);
  };

  return (
    <div className="space-y-4 xl:sticky xl:top-0 xl:self-start">
      <Panel
        title={
          <span className="inline-flex items-center gap-2">
            <Eye size={15} className="text-ink-3" /> Simulate access
          </span>
        }
        description="Live preview using the unsaved matrix."
      >
        <div className="space-y-3 px-4 py-3">
          <Select value={userId} onChange={setUserId} options={ws.employees.filter((e) => e.status === 'ACTIVE').map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} />
          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-medium text-ink-2">
              <span>Roles (click to try a what-if)</span>
              {whatIf && (
                <button type="button" onClick={() => setWhatIf(null)} className="text-brand-700 hover:underline">
                  Reset to actual
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {ws.roles
                .filter((r) => r.isActive)
                .map((r) => {
                  const on = directRoleIds.includes(r.id);
                  const viaNode = nodeRoles.filter((a) => a.roleId === r.id);
                  if (!on && !viaNode.length && !whatIf) return null;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => !viaNode.length && toggleWhatIf(r.id)}
                      title={viaNode.length ? `Granted through node: ${viaNode.map((a) => nodeById(ws, a.nodeId)?.name).join(', ')} — end the assignment to remove it` : on ? 'Remove (what-if)' : 'Add (what-if)'}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs ring-1 ring-inset',
                        on || viaNode.length ? 'bg-brand-50 text-brand-800 ring-brand-200' : 'bg-surface text-ink-3 ring-line hover:text-ink',
                        viaNode.length && 'cursor-default',
                      )}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: r.color }} />
                      {r.name}
                      {viaNode.length > 0 && <span className="text-[10px] text-ink-3">via node</span>}
                      {!viaNode.length && (on ? <X size={10} /> : <Plus size={10} />)}
                    </button>
                  );
                })}
            </div>
            {!whatIf && (
              <button type="button" onClick={() => setWhatIf(emp?.roleIds ?? [])} className="mt-1 inline-flex items-center gap-1 text-xs text-brand-700 hover:underline">
                <Sparkles size={11} /> Try other role combinations
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-ink-3">Broadest scope</div>
              <div className="mt-0.5">
                <ScopeBadge scope={sim.scope} />
              </div>
              {sim.scopes.length > 1 && <div className="mt-1 text-[10px] text-ink-3">Union of {sim.scopes.map((s) => SCOPE_META[s].label).join(' + ')}</div>}
            </div>
            <div className="rounded-lg bg-slate-50 px-2.5 py-2">
              <div className="text-[11px] text-ink-3">Visible records</div>
              <div className="text-xs text-ink">
                <span className="tabular font-semibold">{counts.employees}</span>/{ws.employees.length} {term.employees.toLowerCase()}
              </div>
              <div className="text-xs text-ink">
                <span className="tabular font-semibold">{counts.customers}</span>/{ws.customers.length} {term.customers.toLowerCase()}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {PORTALS.map((p) => {
              const on = sim.has(p.perm);
              const changed = on !== sim.savedHas(p.perm);
              return (
                <div key={p.key} className={cn('flex items-center justify-between rounded-md border px-2 py-1 text-xs', on ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-line bg-surface text-ink-3', changed && 'ring-2 ring-amber-300')}>
                  {p.label}
                  {on ? <Check size={12} /> : <Lock size={11} />}
                </div>
              );
            })}
          </div>
          {sim.admin && <Callout tone="info">Org Admin (system role): every menu and action is available.</Callout>}
        </div>
      </Panel>

      <Panel
        title="Menu preview"
        description="Generated from the portal navigation + effective permissions."
        actions={<Switch size="sm" checked={showHidden} onChange={setShowHidden} label={<span className="text-xs font-normal text-ink-2">Hidden</span>} />}
      >
        <div className="px-4 pt-2">
          <Tabs
            size="sm"
            value={portalTab}
            onChange={setPortalTab}
            items={[
              { key: 'org', label: 'Org', count: countVisible(orgGroups, sim.has, 'org') },
              { key: 'mgr', label: 'Manager', count: countVisible(MGR_NAV, sim.has, 'mgr') },
              { key: 'emp', label: 'Employee', count: countVisible(EMP_NAV, sim.has, 'emp') },
            ]}
          />
        </div>
        <div className="max-h-[360px] overflow-y-auto px-4 py-3">
          {!sim.has(portalPerm) && (
            <Callout tone="warning" className="mb-2">
              No <span className="font-mono">{portalPerm}</span> — this portal is not available to the user at all.
            </Callout>
          )}
          <div className={cn(!sim.has(portalPerm) && 'opacity-50')}>
            {navFor.map((g) => {
              const portalNow = sim.has(portalPerm);
              const portalWas = sim.savedHas(portalPerm);
              const items = g.items.map((i) => ({ i, ok: visibleOf(i, sim.has), vis: portalNow && visibleOf(i, sim.has), was: portalWas && visibleOf(i, sim.savedHas) }));
              const shown = items.filter((x) => x.ok || showHidden || x.was);
              if (!shown.length) return null;
              return (
                <div key={g.label} className="mb-2.5">
                  <div className="mb-0.5 text-[10px] font-semibold tracking-wide text-ink-4 uppercase">{g.label}</div>
                  {shown.map(({ i, ok, vis, was }) => (
                    <div key={i.key} className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 text-[13px]', ok ? 'text-ink' : 'text-ink-4', vis !== was && (vis ? 'bg-emerald-50' : 'bg-red-50'))}>
                      <i.icon size={14} className="shrink-0" />
                      <span className={cn('min-w-0 flex-1 truncate', !ok && 'line-through')}>{navLabel(i, term)}</span>
                      {vis !== was ? (
                        <Badge tone={vis ? 'green' : 'red'} icon={vis ? <Plus size={10} /> : <Minus size={10} />}>
                          {vis ? 'appears' : 'disappears'}
                        </Badge>
                      ) : !ok ? (
                        <Lock size={11} className="shrink-0" />
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </Panel>

      <Panel title="Available actions" description="Buttons enable or disable from the same permission check.">
        <div className="flex flex-wrap gap-1.5 px-4 py-3">
          {ACTIONS.map((a) => {
            const on = sim.has(a.perm);
            const changed = on !== sim.savedHas(a.perm);
            return (
              <Button
                key={a.perm}
                size="xs"
                variant={on ? 'subtle' : 'secondary'}
                icon={on ? undefined : Lock}
                disabled={!on}
                title={on ? `Allowed by ${a.perm}` : `Requires ${a.perm}`}
                className={cn(changed && 'ring-2 ring-amber-400')}
                onClick={() => toast.info('Allowed', `${a.label(term)} — preview only, nothing is executed.`)}
              >
                {a.label(term)}
              </Button>
            );
          })}
        </div>
      </Panel>

      <Panel title="Effective permissions" description={sim.admin ? 'All permissions (Org Admin).' : `${sim.set.size} granted · hover a role chip to see which role grants it.`}>
        <div className="max-h-[300px] overflow-y-auto px-4 py-2">
          {sim.admin ? (
            <p className="py-2 text-xs text-ink-3">The Org Admin system role bypasses the matrix.</p>
          ) : sim.set.size === 0 ? (
            <p className="py-2 text-xs text-ink-3">No permissions — the user cannot open any portal.</p>
          ) : (
            catalogue.map((g) => {
              const got = g.perms.filter((p) => sim.set.has(p.key));
              if (!got.length) return null;
              return (
                <details key={g.key} className="border-b border-line py-1.5 last:border-0">
                  <summary className="flex cursor-pointer items-center justify-between text-xs font-medium text-ink">
                    {g.label}
                    <span className="text-ink-3 tabular">
                      {got.length}/{g.perms.length}
                    </span>
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {got.map((p) => (
                      <li key={p.key} className="flex flex-wrap items-center gap-1 text-xs text-ink-2">
                        <span className="min-w-0 flex-1">{p.label}</span>
                        {grantedBy(p.key).map((n) => (
                          <span key={n} className="rounded bg-slate-100 px-1 text-[10px] text-ink-3">
                            {n}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })
          )}
        </div>
      </Panel>

      {emp && (
        <p className="flex items-start gap-1.5 px-1 text-[11px] text-ink-3">
          <Info size={12} className="mt-0.5 shrink-0" />
          <span>
            <UserRound size={11} className="mr-0.5 inline" />
            {emp.fullName}: what-if roles and unsaved matrix changes are only a preview — nothing changes for the real user until you save.
          </span>
        </p>
      )}
    </div>
  );
}
