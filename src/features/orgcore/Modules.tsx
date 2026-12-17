/**
 * Organization → Settings → Modules (PHASE7_CONTRACT §11.9.2, OA-25). Every catalogue module with whether the
 * subscription includes it and whether the organization has it switched on. Switching needs `org.module.manage` and a
 * reason; a module outside the subscription can never be switched on (403 MODULE_NOT_ENABLED NOT_IN_SUBSCRIPTION).
 * Switching off hides the module and deletes nothing. Per-module settings are the organization policy fields of the
 * module's sections (server data, rendered with the policy editor's input) and also need `org.policy.manage`.
 */
import { useMemo, useState } from 'react';
import { Info, Package, RotateCcw, Save, ToggleRight } from 'lucide-react';
import { t } from '@/i18n';
import { usePerms } from '@/hooks';
import { Badge, Button, Callout, Card, EmptyState, PageHeader, Switch } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { isApiError } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { PolicyInput } from '@/features/rbac/PolicyInput';
import { toFieldMeta, type P4PolicyField } from '@/features/rbac/policy';
import { policyValueError, usePolicyText } from '@/features/rbac/policyText';
import { invalidateStudio, labelOf, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { modulesApi } from './api';
import type { OrgModule } from './schemas';
import { useOrgFormat } from './ui';

/** A 409 VERSION_CONFLICT / stale policy version: the list is reloaded so the next try uses the current version. */
const isConflict = (e: unknown) => isApiError(e) && e.code === 'CONFLICT';

/** Standalone page for the `org-modules` menu item (/org/settings/modules). */
export default function ModulesPage() {
  return (
    <>
      <PageHeader title={t('p7.mod.title')} icon={ToggleRight} description={t('p7.mod.description')} />
      <ModulesPanel />
    </>
  );
}

export function ModulesPanel() {
  const perms = usePerms();
  const canView = perms.has('org.module.manage') || perms.has('org.profile.view');
  const canManage = perms.has('org.module.manage');
  const canSettings = canManage && perms.has('org.policy.manage');
  const res = useStudioCached('p7-modules', () => modulesApi.list(), canView);
  const [switching, setSwitching] = useState<OrgModule | null>(null);
  if (!canView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'org.module.manage' } }} />;
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const { modules, subscriptionActive, policyVersion } = res.data;
  const reload = () => {
    invalidateStudio();
    res.reload();
  };
  return (
    <div className="space-y-3" data-testid="p7-modules">
      {!subscriptionActive && (
        <Callout tone="warning" title={t('p7.mod.subInactive')}>
          {t('p7.mod.subInactiveBody')}
        </Callout>
      )}
      {!canManage && (
        <Callout tone="info" icon={Info}>
          {t('p7.mod.readOnly')}
        </Callout>
      )}
      {!modules.length ? (
        <EmptyState icon={Package} title={t('p7.mod.empty')} />
      ) : (
        modules.map((m) => <ModuleCard key={m.key} m={m} subscriptionActive={subscriptionActive} policyVersion={policyVersion} canManage={canManage} canSettings={canSettings} onSwitch={() => setSwitching(m)} onSaved={reload} />)
      )}
      {switching && (
        <ReasonDialog
          open
          title={switching.enabled ? t('p7.mod.offTitle', { name: labelOf(switching.labels, switching.key) }) : t('p7.mod.onTitle', { name: labelOf(switching.labels, switching.key) })}
          description={switching.enabled ? t('p7.mod.offBody') : t('p7.mod.onBody')}
          confirmLabel={switching.enabled ? t('p7.mod.switchOff') : t('p7.mod.switchOn')}
          tone={switching.enabled ? 'danger' : 'primary'}
          onClose={() => setSwitching(null)}
          onConfirm={async (reason) => {
            try {
              await modulesApi.update(switching.key, { enabled: !switching.enabled, version: switching.version, reason });
            } catch (e) {
              if (isConflict(e)) reload();
              throw e;
            }
            setSwitching(null);
            reload();
            toast.success(switching.enabled ? t('p7.mod.switchedOff', { name: labelOf(switching.labels, switching.key) }) : t('p7.mod.switchedOn', { name: labelOf(switching.labels, switching.key) }));
          }}
        />
      )}
    </div>
  );
}

function ModuleCard({ m, subscriptionActive, policyVersion, canManage, canSettings, onSwitch, onSaved }: { m: OrgModule; subscriptionActive: boolean; policyVersion: number; canManage: boolean; canSettings: boolean; onSwitch: () => void; onSaved: () => void }) {
  const fmt = useOrgFormat();
  const name = labelOf(m.labels, m.key);
  const [open, setOpen] = useState(false);
  const switchable = canManage && subscriptionActive && m.inSubscription;
  return (
    <Card data-testid={`p7-mod-${m.key}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink-1">{name}</h3>
            <Badge tone={m.inSubscription ? 'blue' : 'neutral'}>{m.inSubscription ? t('p7.mod.inPlan') : t('p7.mod.notInPlan')}</Badge>
            <Badge tone={m.enabled ? 'green' : 'neutral'} dot>
              {m.enabled ? t('p7.mod.on') : t('p7.mod.off')}
            </Badge>
          </div>
          {!m.inSubscription ? (
            <p className="mt-1 text-xs text-ink-3" data-testid="p7-mod-not-in-plan">
              {t('p7.mod.notInPlanHint')}
            </p>
          ) : !m.orgEnabled ? (
            <p className="mt-1 text-xs text-ink-3">{t('p7.mod.offHint')}</p>
          ) : null}
          {m.updatedAt && (
            <p className="mt-1 text-xs text-ink-3">
              {t('p7.mod.lastChange', { when: fmt.dateTime(m.updatedAt), by: m.updatedBy?.name ?? '—' })}
              {m.reason ? ` · ${m.reason}` : ''}
            </p>
          )}
        </div>
        <span data-testid={`p7-mod-switch-${m.key}`}>
          <Switch checked={m.orgEnabled && m.inSubscription} disabled={!switchable} onChange={onSwitch} aria-label={t('p7.mod.switchOf', { name })} />
        </span>
      </div>
      {m.settings.fields.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid={`p7-mod-settings-${m.key}`}>
            {open ? t('p7.mod.hideSettings') : t('p7.mod.showSettings', { n: m.settings.fields.length })}
          </Button>
          {open && <ModuleSettings m={m} policyVersion={policyVersion} canEdit={canSettings} onSaved={onSaved} />}
        </div>
      )}
    </Card>
  );
}

/** The module's organization policy fields; unset fields show the default. Saved with the module and policy versions. */
function ModuleSettings({ m, policyVersion, canEdit, onSaved }: { m: OrgModule; policyVersion: number; canEdit: boolean; onSaved: () => void }) {
  const text = usePolicyText();
  const fields: P4PolicyField[] = useMemo(() => m.settings.fields.map((f) => toFieldMeta({ ...f, kind: f.kind as P4PolicyField['kind'], labels: f.labels, min: f.min ?? null, max: f.max ?? null, unit: f.unit ?? null, default: f.default as never })), [m.settings.fields]);
  const saved = (f: P4PolicyField) => {
    const [section, ...rest] = f.path.split('.');
    return m.settings.values[section]?.[rest.join('.')];
  };
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const value = (f: P4PolicyField) => (f.path in draft ? draft[f.path] : (saved(f) ?? f.default));
  const errors = Object.fromEntries(fields.flatMap((f) => (f.path in draft ? [[f.path, policyValueError(f, draft[f.path])] as const] : [])).filter(([, e]) => e));
  const changed = Object.keys(draft).length;
  return (
    <div className="mt-2 space-y-1" data-testid={`p7-mod-fields-${m.key}`}>
      {!canEdit && <p className="text-xs text-ink-3">{t('p7.mod.settingsReadOnly')}</p>}
      {fields.map((f) => {
        const label = text.field(f);
        const error = errors[f.path] ?? null;
        return (
          <div key={f.path} className="flex flex-wrap items-center gap-3 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1 text-ink-2">{label}</span>
            <PolicyInput meta={f} value={value(f)} onChange={(v) => setDraft((d) => ({ ...d, [f.path]: v }))} disabled={!canEdit} ariaLabel={label} error={error} errorId={`p7-mod-err-${f.path}`} optionLabel={text.option} />
            {error && (
              <p id={`p7-mod-err-${f.path}`} role="alert" className="w-full text-right text-xs text-red-700">
                {error}
              </p>
            )}
          </div>
        );
      })}
      {canEdit && changed > 0 && (
        <div className="flex justify-end gap-2 pt-2">
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setDraft({})}>
            {t('rbac.discard')}
          </Button>
          <Button size="sm" variant="primary" icon={Save} disabled={Object.keys(errors).length > 0} onClick={() => setSaving(true)} data-testid={`p7-mod-save-${m.key}`}>
            {t('p7.mod.saveSettings')}
          </Button>
        </div>
      )}
      <ReasonDialog
        open={saving}
        title={t('p7.mod.saveTitle', { name: labelOf(m.labels, m.key) })}
        confirmLabel={t('p7.mod.saveSettings')}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          const settings: Record<string, Record<string, unknown>> = {};
          for (const [path, v] of Object.entries(draft)) {
            const [section, ...rest] = path.split('.');
            (settings[section] ??= {})[rest.join('.')] = v;
          }
          try {
            await modulesApi.update(m.key, { settings, version: m.version, policyVersion, reason });
          } catch (e) {
            if (isConflict(e)) onSaved();
            throw e;
          }
          setSaving(false);
          setDraft({});
          onSaved();
          toast.success(t('p7.saved'));
        }}
      />
    </div>
  );
}
