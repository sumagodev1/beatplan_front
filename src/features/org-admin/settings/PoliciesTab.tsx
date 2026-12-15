import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Layers, ShieldCheck, UserRound } from 'lucide-react';
import type { PolicySettings, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { countOverrides, DEFAULT_POLICIES, getAt, POLICY_FIELDS, POLICY_SECTIONS, setAt } from '@/lib/policy';
import { userRoles } from '@/lib/rbac';
import { cn } from '@/lib/utils';
import { Badge, Callout, Card, CardHeader, EmptyState, InfoTip, ListRow, Panel, Select } from '@/components/ui';
import { EmployeeCell, RoleChips } from '@/components/domain/Common';
import { EffectivePolicyTable, fmtPolicyValue, PolicyFieldInput } from '../PolicyFields';
import { ReadOnlyNote, SaveBar, same } from './common';

const SECTIONS = Object.keys(POLICY_SECTIONS) as (keyof PolicySettings)[];

/** Fields whose value is ignored under the current draft (keeps the form honest). */
function inactiveReason(p: PolicySettings, path: string): string | null {
  if (path === 'gps.periodicMinutes' && p.gps.mode !== 'PERIODIC') return 'Only used in Periodic mode';
  if (path === 'gps.liveSeconds' && p.gps.mode !== 'LIVE') return 'Only used in Live mode';
  if (path.startsWith('gps.') && path !== 'gps.mode' && p.gps.mode === 'DISABLED') return 'GPS tracking is disabled';
  if ((path === 'attendance.geofenceAnchor' || path === 'attendance.geofenceRadiusM') && !p.attendance.geofenceRequired) return 'Geofence check is off';
  if (path === 'visit.unplannedNeedsApproval' && !p.visit.allowUnplanned) return 'Unplanned visits are not allowed';
  return null;
}

function validatePolicies(p: PolicySettings): string[] {
  const e: string[] = [];
  if (p.attendance.fullDayMinHours <= p.attendance.halfDayMinHours) e.push('Full-day hours must be greater than half-day hours');
  if (p.notification.quietHoursStart === p.notification.quietHoursEnd) e.push('Quiet hours start and end cannot be the same');
  return e;
}

/**
 * Local (sample-workspace) policy sections. Phase 4: the sections of PHASE4_CONTRACT §6 (gps, attendance, visit,
 * device, notification) are edited on the API (features/rbac/PolicyScreens); this editor keeps only the sections a
 * later phase moves to the server (beat plans, customer onboarding) — pass them in `sections`.
 */
export function PoliciesTab({ ws, block, sections = SECTIONS, intro = true }: { ws: Workspace; block: string | null; sections?: (keyof PolicySettings)[]; intro?: boolean }) {
  const [draft, setDraft] = useState<PolicySettings>(ws.policies);
  const dirty = !same(draft, ws.policies);
  const errors = validatePolicies(draft);
  const changed = POLICY_FIELDS.filter((f) => !same(getAt(draft, f.path), getAt(ws.policies, f.path)));

  const overrideCounts = useMemo(() => {
    const m: Record<string, { roles: string[]; employees: number }> = {};
    for (const f of POLICY_FIELDS) m[f.path] = { roles: [], employees: 0 };
    for (const r of ws.roles) for (const f of POLICY_FIELDS) if (getAt(r.policyOverride, f.path) !== undefined) m[f.path].roles.push(r.name);
    for (const e of ws.employees) if (e.status !== 'INACTIVE') for (const f of POLICY_FIELDS) if (getAt(e.policyOverride, f.path) !== undefined) m[f.path].employees++;
    return m;
  }, [ws.roles, ws.employees]);

  const setField = (path: string, v: unknown) =>
    setDraft((d) => {
      const next = structuredClone(d);
      setAt(next as unknown as Record<string, unknown>, path, v);
      return next;
    });

  const save = () => {
    if (errors.length) return toast.error('Fix policy conflicts', errors.join(' · '));
    const before = Object.fromEntries(changed.map((f) => [f.path, getAt(ws.policies, f.path)]));
    const after = Object.fromEntries(changed.map((f) => [f.path, getAt(draft, f.path)]));
    const ok = mutateWs(
      (d) => {
        d.policies = draft;
      },
      {
        audit: { module: 'Settings', action: 'org.policy.updated', target: 'Organization policy defaults', before, after },
        config: { area: 'POLICIES', summary: `Org policy: ${changed.map((f) => `${f.label} ${fmtPolicyValue(f, getAt(ws.policies, f.path))} → ${fmtPolicyValue(f, getAt(draft, f.path))}`).join('; ')}` },
      },
    );
    if (ok) toast.success('Policy defaults saved', 'Role and employee overrides still take precedence where set. Devices pick up changes on next sync.');
  };

  return (
    <>
      <ReadOnlyNote reason={block} />
      {intro && <Callout tone="info" icon={Layers} className="mb-4" title="Org default → Role override → Employee override">
        These are organization defaults. A role can override any field (Roles → Policy), and an individual can override on their profile. The most specific value wins — use the{' '}
        <Link to="/org/settings?tab=effective" className="font-medium text-brand-700 hover:underline">
          Effective policy viewer
        </Link>{' '}
        to see what a person actually gets.
      </Callout>}
      {errors.length > 0 && (
        <Callout tone="danger" className="mb-4">
          {errors.join(' · ')}
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {sections.map((sec) => (
          <Panel key={sec} title={POLICY_SECTIONS[sec]} bodyClassName="p-0">
            <ul className="divide-y divide-line">
              {POLICY_FIELDS.filter((f) => f.section === sec).map((f) => {
                const v = getAt(draft, f.path);
                const def = getAt(DEFAULT_POLICIES, f.path);
                const ov = overrideCounts[f.path];
                const inactive = inactiveReason(draft, f.path);
                const isChanged = !same(v, getAt(ws.policies, f.path));
                return (
                  <li key={f.path} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5', isChanged && 'bg-amber-50/50')}>
                    <div className="min-w-0 flex-1 basis-56">
                      <div className={cn('flex items-center gap-1.5 text-[13px] font-medium', inactive && 'text-ink-3')}>
                        {f.label}
                        {f.hint && <InfoTip>{f.hint}</InfoTip>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-1 text-xs text-ink-3">
                        {inactive && <span>{inactive}</span>}
                        {!same(v, def) && <span>Platform default: {fmtPolicyValue(f, def)}</span>}
                        {ov.roles.length > 0 && (
                          <Badge tone="violet" className="max-w-[220px] truncate">
                            <span className="truncate" title={ov.roles.join(', ')}>
                              Overridden by {ov.roles.length} role{ov.roles.length === 1 ? '' : 's'}
                            </span>
                          </Badge>
                        )}
                        {ov.employees > 0 && (
                          <Badge tone="amber">
                            {ov.employees} employee override{ov.employees === 1 ? '' : 's'}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <PolicyFieldInput meta={f} value={v} onChange={(nv) => setField(f.path, nv)} disabled={!!block} ariaLabel={f.label} />
                  </li>
                );
              })}
            </ul>
          </Panel>
        ))}
      </div>
      <SaveBar dirty={dirty} block={block} onReset={() => setDraft(ws.policies)} onSave={save} saveLabel={changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Save changes'} />
    </>
  );
}

export function EffectivePolicyTab({ ws, visibleIds, userId, onUser }: { ws: Workspace; visibleIds: Set<string>; userId: string | null; onUser: (id: string) => void }) {
  const people = ws.employees.filter((e) => e.status !== 'INACTIVE' && visibleIds.has(e.id)).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const withOverrides = people.filter((e) => countOverrides(e.policyOverride) > 0);
  const rolesWithOverrides = ws.roles.filter((r) => r.isActive && countOverrides(r.policyOverride) > 0);
  const emp = people.find((e) => e.id === userId) ?? withOverrides[0] ?? people[0];
  const roles = emp ? userRoles(ws, emp.id) : [];

  if (!emp) return <EmptyState icon={UserRound} title="No people in your scope" />;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="space-y-4">
        <Card>
          <CardHeader title="Pick a person" icon={UserRound} />
          <Select value={emp.id} onChange={onUser} options={people.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.employeeCode}` }))} />
          <div className="mt-3 rounded-lg border border-line p-3">
            <EmployeeCell ws={ws} id={emp.id} sub="designation" />
            <div className="mt-2">
              <RoleChips ws={ws} employee={emp} max={4} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <Badge tone="violet">{roles.reduce((n, r) => n + countOverrides(r.policyOverride), 0)} role-level fields</Badge>
              <Badge tone="amber">{countOverrides(emp.policyOverride)} personal overrides</Badge>
            </div>
            <Link to={`/org/employees/${emp.id}?tab=policy`} className="mt-3 inline-block text-[13px] font-medium text-brand-700 hover:underline">
              Edit personal overrides →
            </Link>
          </div>
        </Card>
        <Card padded={false}>
          <div className="px-4 pt-4">
            <CardHeader title="People with personal overrides" description={`${withOverrides.length} in your scope`} />
          </div>
          <div className="max-h-64 overflow-y-auto px-2 pb-2">
            {withOverrides.length === 0 && <p className="px-2 pb-2 text-[13px] text-ink-3">Nobody has a personal override.</p>}
            {withOverrides.map((e) => (
              <ListRow key={e.id} title={e.fullName} subtitle={e.designation} right={<Badge tone="amber">{countOverrides(e.policyOverride)}</Badge>} onClick={() => onUser(e.id)} active={e.id === emp.id} />
            ))}
          </div>
        </Card>
        <Card padded={false}>
          <div className="px-4 pt-4">
            <CardHeader title="Roles with overrides" />
          </div>
          <div className="px-2 pb-2">
            {rolesWithOverrides.length === 0 && <p className="px-2 pb-2 text-[13px] text-ink-3">No role overrides — everyone inherits org defaults.</p>}
            {rolesWithOverrides.map((r) => (
              <ListRow key={r.id} title={r.name} subtitle={`${countOverrides(r.policyOverride)} field(s)`} right={<Link to={`/org/roles?id=${r.id}`} className="text-xs font-medium text-brand-700 hover:underline">Open</Link>} />
            ))}
          </div>
        </Card>
      </div>
      <Panel
        className="xl:col-span-2"
        title={
          <span className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-ink-3" /> Effective policy for {emp.fullName}
          </span>
        }
        description="Resolved value and where it comes from. Struck-through values are the org default being overridden."
        bodyClassName="px-3 py-1"
      >
        <EffectivePolicyTable ws={ws} userId={emp.id} />
      </Panel>
    </div>
  );
}
