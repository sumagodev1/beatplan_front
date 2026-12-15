/**
 * Policy editor for the three levels of PHASE4_CONTRACT §6:
 *  - `org`: the organization's values (unset paths fall back to the platform default; PUT replaces them),
 *  - `override`: a role's or an employee's partial overrides (each path either inherits or is set here).
 * Sections and fields are built from the server's field definitions (GET /admin/policies → fields).
 * Saves the partial policy with a reason and the version it was loaded at (409 VERSION_CONFLICT → reload).
 */
import { useMemo, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { hasMessage, t, tn } from '@/i18n';
import { humanize } from '@/lib/format';
import { useAsync } from '@/auth/hooks';
import { toast } from '@/store/toast';
import { Button, Checkbox } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { PolicyFieldInput } from '@/features/org-admin/PolicyFields';
import { POLICY_SECTIONS, type PolicyFieldMeta } from '@/lib/policy';
import { defaultPolicy, flattenPolicy, sectionsOf, toFieldMeta, unflattenPolicy, type P4PolicyField } from './policy';
import { REASON_MIN, type PolicyDoc, type PolicyField } from './schemas';
import { PolicySourceBadge } from './PolicySource';
import { usePolicyFields } from './hooks';

export function policySectionLabel(section: string): string {
  const k = `rbac.policy.section.${section}`;
  return hasMessage(k) ? t(k) : ((POLICY_SECTIONS as Record<string, string>)[section] ?? humanize(section));
}

export function policyFieldLabel(f: PolicyFieldMeta): string {
  const k = `rbac.policy.f.${f.path}`;
  return hasMessage(k) ? t(k) : f.label;
}

export function fmtValue(f: PolicyFieldMeta | undefined, v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (!f) return String(v);
  if (f.kind === 'bool') return v ? t('rbac.policy.on') : t('rbac.policy.off');
  if (f.kind === 'select') return humanize(String(v));
  if (f.kind === 'number') return `${v}${f.unit ? ` ${f.unit}` : ''}`;
  return String(v);
}

export interface InheritedValue {
  value: unknown;
  source: string;
}

export function PolicyEditor({
  mode,
  load,
  save,
  inherited,
  canEdit,
  deps,
  testId,
  roleNames,
}: {
  mode: 'org' | 'override';
  /** The org document also carries the field definitions (`fields`). */
  load: () => Promise<PolicyDoc & { fields?: PolicyField[] }>;
  save: (body: { policy: ReturnType<typeof unflattenPolicy>; reason: string; version: number }) => Promise<unknown>;
  /** What applies when a path is not set at this level. */
  inherited?: (path: string) => InheritedValue | undefined;
  canEdit: boolean;
  deps: unknown[];
  testId: string;
  roleNames?: Map<string, string>;
}) {
  const doc = useAsync(load, deps);
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [saving, setSaving] = useState(false);
  const loadedFields = doc.data?.fields;
  const shared = usePolicyFields(mode !== 'org');
  const fields: P4PolicyField[] = useMemo(() => (loadedFields ? loadedFields.map(toFieldMeta) : shared), [loadedFields, shared]);
  const saved = useMemo(() => flattenPolicy(doc.data?.policy), [doc.data]);
  const current = draft ?? saved;
  const defaults = useMemo(() => flattenPolicy(defaultPolicy(fields)), [fields]);
  const changed = useMemo(() => {
    const keys = new Set([...Object.keys(saved), ...Object.keys(current)]);
    return [...keys].filter((k) => JSON.stringify(saved[k]) !== JSON.stringify(current[k]));
  }, [saved, current]);

  if (doc.error && !doc.data) return <ErrorState error={doc.error} onRetry={doc.reload} />;
  if (!doc.data) return <LoadingState />;

  const set = (path: string, v: unknown) => setDraft({ ...current, [path]: v });
  const unset = (path: string) => {
    const next = { ...current };
    delete next[path];
    setDraft(next);
  };
  const fallback = (path: string): InheritedValue => inherited?.(path) ?? { value: defaults[path], source: 'DEFAULT' };

  return (
    <div data-testid={testId}>
      {sectionsOf(fields).map((section) => (
        <section key={section} className="border-b border-line py-3 last:border-0" data-testid={`policy-section-${section}`}>
          <h3 className="px-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{policySectionLabel(section)}</h3>
          <div className="divide-y divide-line/60">
            {fields.filter((f) => f.section === section).map((f) => {
              const isSet = f.path in current;
              const inh = fallback(f.path);
              const label = policyFieldLabel(f);
              return (
                <div key={f.path} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 py-2 text-[13px]" data-testid={`policy-row-${f.path}`}>
                  <div className="min-w-0 flex-1">
                    {mode === 'override' ? (
                      <Checkbox checked={isSet} disabled={!canEdit} onChange={(on) => (on ? set(f.path, inh.value ?? defaults[f.path]) : unset(f.path))} label={label} description={!isSet ? t('rbac.policy.inherits', { value: fmtValue(f, inh.value) }) : undefined} />
                    ) : (
                      <span className="text-ink-2">{label}</span>
                    )}
                  </div>
                  {mode === 'org' || isSet ? (
                    <PolicyFieldInput meta={f} value={isSet ? current[f.path] : defaults[f.path]} onChange={(v) => set(f.path, v)} disabled={!canEdit} ariaLabel={label} />
                  ) : (
                    <PolicySourceBadge source={inh.source} roleNames={roleNames} />
                  )}
                  {mode === 'org' && (
                    <span className="flex w-[180px] items-center justify-end gap-1.5">
                      <PolicySourceBadge source={isSet ? 'ORG' : 'DEFAULT'} />
                      {isSet && canEdit && (
                        <Button size="xs" variant="ghost" icon={RotateCcw} onClick={() => unset(f.path)} aria-label={t('rbac.policy.resetField', { name: label })}>
                          {t('rbac.policy.reset')}
                        </Button>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {canEdit && (
        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface/95 px-1 py-3">
          <span className="mr-auto text-[13px] text-ink-3" data-testid="policy-changes">
            {changed.length ? tn('rbac.policy.changes', changed.length) : t('rbac.policy.noChanges')}
          </span>
          {changed.length > 0 && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {t('rbac.discard')}
            </Button>
          )}
          <Button variant="primary" icon={Save} disabled={!changed.length} onClick={() => setSaving(true)}>
            {t('rbac.policy.save')}
          </Button>
        </div>
      )}
      <ReasonDialog
        open={saving}
        title={t('rbac.policy.saveTitle')}
        description={t('rbac.policy.saveBody', { n: changed.length })}
        confirmLabel={t('rbac.policy.save')}
        minReason={REASON_MIN}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          try {
            await save({ policy: unflattenPolicy(current), reason, version: doc.data!.version });
          } catch (e) {
            if ((e as { code?: string }).code === 'CONFLICT') doc.reload();
            throw e;
          }
          setSaving(false);
          setDraft(null);
          doc.reload();
          toast.success(t('rbac.policy.saved'));
        }}
      >
        <ul className="list-disc pl-5 text-[13px] text-ink-2">
          {changed.map((p) => {
            const f = fields.find((x) => x.path === p);
            return (
              <li key={p}>
                {f ? policyFieldLabel(f) : p}: {fmtValue(f, saved[p] ?? fallback(p).value)} → {p in current ? fmtValue(f, current[p]) : t('rbac.policy.inherit')}
              </li>
            );
          })}
        </ul>
      </ReasonDialog>
    </div>
  );
}
