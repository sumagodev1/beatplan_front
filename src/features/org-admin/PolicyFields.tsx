import { useMemo } from 'react';
import type { PolicySettings, Workspace } from '@/types';
import { getAt, mergePolicy, POLICY_FIELDS, POLICY_SECTIONS, resolvePolicy, type PolicyFieldMeta } from '@/lib/policy';
import { userRoles } from '@/lib/rbac';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge, Input, NumberInput, Select, Switch } from '@/components/ui';

export function fmtPolicyValue(meta: PolicyFieldMeta, v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (meta.kind === 'bool') return v ? 'On' : 'Off';
  if (meta.kind === 'select') return humanize(String(v));
  if (meta.kind === 'number') return `${v}${meta.unit ? ` ${meta.unit}` : ''}`;
  return String(v);
}

export function PolicyFieldInput({ meta, value, onChange, disabled, ariaLabel }: { meta: PolicyFieldMeta; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; ariaLabel?: string }) {
  if (meta.kind === 'bool') return <Switch checked={Boolean(value)} onChange={onChange} disabled={disabled} aria-label={ariaLabel} />;
  if (meta.kind === 'select')
    return <Select selectSize="sm" value={String(value ?? '')} onChange={onChange} disabled={disabled} options={(meta.options ?? []).map((o) => ({ value: o, label: humanize(o) }))} className="w-48" aria-label={ariaLabel} />;
  if (meta.kind === 'time') return <Input inputSize="sm" type="time" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="w-32" aria-label={ariaLabel} />;
  return (
    <NumberInput
      value={typeof value === 'number' ? value : value === undefined ? null : Number(value)}
      onChange={(n) => onChange(n === null ? meta.min ?? 0 : meta.min !== undefined || meta.max !== undefined ? Math.min(meta.max ?? Infinity, Math.max(meta.min ?? -Infinity, n)) : n)}
      min={meta.min}
      max={meta.max}
      unit={meta.unit}
      disabled={disabled}
      className="w-36"
      aria-label={ariaLabel}
    />
  );
}

const SOURCE_TONE = { ORG: 'neutral', ROLE: 'violet', EMPLOYEE: 'amber' } as const;

/** Effective Policy Viewer: resolved value per field with where it came from. */
export function EffectivePolicyTable({ ws, userId, sections }: { ws: Workspace; userId: string; sections?: (keyof PolicySettings)[] }) {
  const resolved = useMemo(() => resolvePolicy(ws, userId), [ws, userId]);
  const secs = (sections ?? (Object.keys(POLICY_SECTIONS) as (keyof PolicySettings)[])).filter(Boolean);
  return (
    <div className="divide-y divide-line">
      {secs.map((sec) => (
        <div key={sec} className="py-2">
          <div className="px-1 pb-1 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">{POLICY_SECTIONS[sec]}</div>
          {POLICY_FIELDS.filter((f) => f.section === sec).map((f) => {
            const src = resolved.sources[f.path];
            const orgVal = getAt(ws.policies, f.path);
            const eff = getAt(resolved.effective, f.path);
            return (
              <div key={f.path} className="flex items-center gap-3 px-1 py-1 text-[13px]">
                <span className="min-w-0 flex-1 truncate text-ink-2" title={f.path}>
                  {f.label}
                </span>
                <span className={cn('tabular shrink-0 font-medium', src.source !== 'ORG' && 'text-ink')}>
                  {fmtPolicyValue(f, eff)}
                  {src.source !== 'ORG' && <span className="ml-1.5 text-xs font-normal text-ink-4 line-through">{fmtPolicyValue(f, orgVal)}</span>}
                </span>
                <Badge tone={SOURCE_TONE[src.source]} className="w-[132px] shrink-0 justify-center">
                  {src.label}
                </Badge>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Value a person would get without their own override (Org default → Role overrides). */
export function inheritedPolicy(ws: Workspace, userId: string) {
  const roles = userRoles(ws, userId);
  const value = mergePolicy(ws.policies, ...roles.map((r) => r.policyOverride));
  const sourceOf = (path: string) => {
    let label = 'Org default';
    for (const r of roles) if (getAt(r.policyOverride, path) !== undefined) label = `Role: ${r.name}`;
    return label;
  };
  return { value, sourceOf };
}
