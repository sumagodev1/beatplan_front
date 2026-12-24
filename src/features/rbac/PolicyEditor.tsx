/**
 * Policy editor for the three levels of PHASE4_CONTRACT §6:
 *  - `org`: the organization's values (unset paths fall back to the platform default; PUT replaces them),
 *  - `override`: a role's or an employee's partial overrides (each path either inherits or is set here).
 * Sections and fields are built from the server's field definitions (GET /admin/policies → fields).
 *
 * The draft is a patch (path → value / UNSET) over the loaded document, so a reload after 409 VERSION_CONFLICT rebases
 * the user's own edits on the other admin's version instead of sending stale values back. Values are validated inline
 * with the server's rules (no clamping); Save waits until every value is valid. Organization-only fields
 * (`orgOnly`, e.g. the override-layer switches) are shown at the organization level only.
 */
import { useMemo, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { isApiError } from '@/features/platform/errors';
import {
  applyPolicyPatch,
  changedPaths,
  defaultPolicy,
  flattenPolicy,
  isFuturePolicyField,
  sectionsOf,
  toFieldMeta,
  unflattenPolicy,
  UNSET,
  type OverrideLayer,
  type P4PolicyField,
  type PolicyPatch,
} from './policy';
import { REASON_MIN, type PolicyDoc, type PolicyField } from './schemas';
import { PolicySourceBadge } from './PolicySource';
import { PolicyInput } from './PolicyInput';
import { policyValueError, usePolicyText } from './policyText';
import { usePolicyFields } from './hooks';

export interface InheritedValue {
  value: unknown;
  source: string;
}

export function PolicyEditor({
  mode,
  subject = 'role',
  load,
  save,
  inherited,
  canEdit,
  deps,
  testId,
  roleNames,
}: {
  mode: 'org' | 'override';
  /** Whose overrides (`override` mode): the checkbox reads "Set for this role / person". */
  subject?: 'role' | 'person';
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
  const [patch, setPatch] = useState<PolicyPatch>({});
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const text = usePolicyText();
  const loadedFields = doc.data?.fields;
  const shared = usePolicyFields(mode !== 'org');
  // Organization-only fields (the override-layer switches) are never part of a role / employee override.
  const fields: P4PolicyField[] = useMemo(() => {
    const all = loadedFields ? loadedFields.map(toFieldMeta) : shared;
    return mode === 'override' ? all.filter((f) => !f.orgOnly) : all;
  }, [loadedFields, shared, mode]);
  const saved = useMemo(() => flattenPolicy(doc.data?.policy), [doc.data]);
  const current = useMemo(() => applyPolicyPatch(saved, patch), [saved, patch]);
  const defaults = useMemo(() => flattenPolicy(defaultPolicy(fields)), [fields]);
  const changed = useMemo(() => changedPaths(saved, current), [saved, current]);
  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of fields)
      if (f.path in current) {
        const e = policyValueError(f, current[f.path]);
        if (e) out[f.path] = e;
      }
    return out;
  }, [fields, current]);
  const invalidCount = Object.keys(errors).length;

  if (doc.error && !doc.data) return <ErrorState error={doc.error} onRetry={doc.reload} />;
  if (!doc.data) return <LoadingState />;

  const set = (path: string, v: unknown) => setPatch((p) => ({ ...p, [path]: v }));
  const unset = (path: string) => setPatch((p) => ({ ...p, [path]: UNSET }));
  const fallback = (path: string): InheritedValue => inherited?.(path) ?? { value: defaults[path], source: 'DEFAULT' };
  const sourceText = (source: string) => <PolicySourceBadge source={source} roleNames={roleNames} />;

  return (
    <div data-testid={testId}>
      {stale && (
        <Callout tone="warning" className="my-2" title={t('rbac.policy.stale.title')}>
          <span data-testid="policy-stale">{t('rbac.policy.stale.body')}</span>
        </Callout>
      )}
      {sectionsOf(fields).map((section) => (
        <section key={section} className="border-b border-line py-3 last:border-0" data-testid={`policy-section-${section}`}>
          <h3 className="px-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{text.section(section)}</h3>
          <div className="divide-y divide-line/60">
            {fields
              .filter((f) => f.section === section)
              .map((f) => {
                const isSet = f.path in current;
                const inh = fallback(f.path);
                const label = text.field(f);
                const future = isFuturePolicyField(f);
                const error = errors[f.path];
                const errorId = `${testId}-err-${f.path.replace(/\./g, '-')}`;
                return (
                  <div key={f.path} className="px-1 py-2 text-[13px]" data-testid={`policy-row-${f.path}`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-ink-2">
                          {label}
                          {future && (
                            <span className="ml-2" data-testid="policy-future">
                              <Badge tone="neutral">{t('rbac.policy.comingLater')}</Badge>
                            </span>
                          )}
                        </div>
                        {text.hint(f.path) && (
                          <p className="mt-0.5 text-xs text-ink-3" data-testid="policy-hint">
                            {text.hint(f.path)}
                          </p>
                        )}
                        {mode === 'override' && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3" data-testid="policy-inherits">
                            {t('rbac.policy.inheritsFrom', { value: text.value(f, inh.value) })} {sourceText(inh.source)}
                          </div>
                        )}
                      </div>
                      {mode === 'override' && (
                        <Checkbox
                          checked={isSet}
                          disabled={!canEdit || future}
                          onChange={(on) => (on ? set(f.path, inh.value ?? defaults[f.path]) : unset(f.path))}
                          label={subject === 'person' ? t('rbac.policy.setForPerson') : t('rbac.policy.setForRole')}
                          aria-label={`${subject === 'person' ? t('rbac.policy.setForPerson') : t('rbac.policy.setForRole')}: ${label}`}
                        />
                      )}
                      {(mode === 'org' || isSet) && (
                        <PolicyInput
                          meta={f}
                          value={isSet ? current[f.path] : defaults[f.path]}
                          onChange={(v) => set(f.path, v)}
                          disabled={!canEdit || future}
                          ariaLabel={label}
                          error={error}
                          errorId={errorId}
                          optionLabel={text.option}
                        />
                      )}
                      {mode === 'org' && (
                        <span className="flex w-[200px] items-center justify-end gap-1.5">
                          <PolicySourceBadge source={isSet ? 'ORG' : 'DEFAULT'} />
                          {isSet && canEdit && (
                            <Button size="xs" variant="ghost" icon={RotateCcw} onClick={() => unset(f.path)} aria-label={t('rbac.policy.resetField', { name: label })}>
                              {t('rbac.policy.reset')}
                            </Button>
                          )}
                        </span>
                      )}
                    </div>
                    {error && (
                      <p id={errorId} role="alert" className="mt-1 text-right text-xs text-red-700" data-testid="policy-error">
                        {error}
                      </p>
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
            {invalidCount ? <span className="text-red-700">{tn('rbac.policy.invalid', invalidCount)}</span> : changed.length ? tn('rbac.policy.changes', changed.length) : t('rbac.policy.noChanges')}
          </span>
          {changed.length > 0 && (
            <Button variant="ghost" onClick={() => setPatch({})}>
              {t('rbac.discard')}
            </Button>
          )}
          <Button variant="primary" icon={Save} disabled={!changed.length || invalidCount > 0} onClick={() => setSaving(true)}>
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
        onAlreadySaved={() => {
          setStale(false);
          setPatch({});
          doc.reload();
        }}
        onConfirm={async (reason) => {
          try {
            await save({ policy: unflattenPolicy(current), reason, version: doc.data!.version });
          } catch (e) {
            // Someone else saved first: load their version; the patch keeps only this user's edits on top of it.
            if (isApiError(e, 'CONFLICT')) {
              setStale(true);
              doc.reload();
            }
            throw e;
          }
          setSaving(false);
          setStale(false);
          setPatch({});
          doc.reload();
          toast.success(t('rbac.policy.saved'));
        }}
      >
        <ul className="list-disc pl-5 text-[13px] text-ink-2">
          {changed.map((p) => {
            const f = fields.find((x) => x.path === p);
            return (
              <li key={p}>
                {f ? text.field(f) : p}: {text.value(f, saved[p] ?? fallback(p).value)} →{' '}
                {p in current ? text.value(f, current[p]) : mode === 'org' ? t('rbac.policy.default') : t('rbac.policy.inherit')}
              </li>
            );
          })}
        </ul>
      </ReasonDialog>
    </div>
  );
}

/**
 * Shown instead of a role / employee override editor when the organization switched that layer off (Settings →
 * Policies): stored overrides are kept but ignored; a policy manager may still clear them (`{}` is always allowed).
 */
export function LayerOffNotice({
  layer,
  load,
  save,
  canEdit,
  onCleared,
}: {
  layer: OverrideLayer;
  load: () => Promise<PolicyDoc>;
  save: (body: { policy: Record<string, never>; reason: string; version: number }) => Promise<unknown>;
  canEdit: boolean;
  onCleared?: () => void;
}) {
  const doc = useAsync(load, [layer]);
  const [clearing, setClearing] = useState(false);
  const stored = Object.keys(flattenPolicy(doc.data?.policy)).length;
  return (
    <Callout tone="warning" className="my-2" title={t(`rbac.policy.layerOff.${layer}.title`)}>
      <span data-testid={`layer-off-${layer}`}>
        {t(`rbac.policy.layerOff.${layer}`)} {stored > 0 && tn('rbac.policy.layerOff.stored', stored)}
      </span>
      {canEdit && stored > 0 && (
        <div className="mt-2">
          <Button size="sm" icon={RotateCcw} onClick={() => setClearing(true)}>
            {t('rbac.policy.layerOff.clear')}
          </Button>
        </div>
      )}
      <ReasonDialog
        open={clearing}
        title={t('rbac.policy.layerOff.clear')}
        description={tn('rbac.policy.layerOff.clearBody', stored)}
        confirmLabel={t('rbac.policy.layerOff.clear')}
        minReason={REASON_MIN}
        onClose={() => setClearing(false)}
        onAlreadySaved={() => {
          doc.reload();
          onCleared?.();
        }}
        onConfirm={async (reason) => {
          await save({ policy: {}, reason, version: doc.data?.version ?? 0 });
          setClearing(false);
          doc.reload();
          onCleared?.();
          toast.success(t('rbac.policy.saved'));
        }}
      />
    </Callout>
  );
}
