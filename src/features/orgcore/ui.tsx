/**
 * Shared pieces of the Phase 7 screens: permission view of ./perms, master-list selects and labels, territory / person
 * pickers (server search, no sample data), the impact-preview dialog and small formatting helpers.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import type { DownloadResult } from '@/api';
import { platformErrorView } from '@/features/platform/errors';
import { toast } from '@/store/toast';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Dialog, Field, SearchInput, Select } from '@/components/ui';
import { ActionError, saveDownload, useDebounced } from '@/features/platform/ui';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { tenantAuth } from '@/auth';
import { masterOptionsApi } from '@/features/studio/api';
import { labelOf, useStudioCached } from '@/features/studio/hooks';
import { orgAdminApi } from '@/features/platform/api';
import { hierarchyApi } from '@/features/hierarchy/api';
import { TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { confirm } from '@/store/toast';
import { DEFAULT_ORG_FORMAT, formatOrgDate, formatOrgDateTime, formatOrgDistance, formatOrgTime, type OrgFormatPrefs } from '@/lib/orgFormat';
import { orgSettingsApi } from './api';
import { PERMS7, type Perm7 } from './perms';
import type { Impact } from './schemas';

export type P7Perms = Record<Perm7, boolean>;
/** What the caller may do (any-of sets of ./perms); the server stays the judge of every call. */
export function useP7(): P7Perms {
  const p = usePerms();
  return useMemo(() => Object.fromEntries(Object.entries(PERMS7).map(([k, keys]) => [k, keys.some((x) => p.has(x))])) as P7Perms, [p]);
}

/**
 * The organization's date / time / distance formats (Localisation tab) as formatters (UI review M12): every Phase 7
 * screen formats through this one hook. Without settings access (or while loading) the defaults apply.
 */
export function useOrgFormat() {
  const p = useP7();
  const res = useStudioCached('p7-settings', () => orgSettingsApi.get(), p.settingsView);
  const s = res.data;
  // Phase 8 review M7: people without settings access (managers, field users) read the formats on /auth/me.
  const me = tenantAuth.use((x) => x.user?.tenant.formats ?? null);
  return useMemo(() => {
    const f = s ?? null;
    const prefs: OrgFormatPrefs = f
      ? { dateFormat: f.dateFormat, timeFormat: f.timeFormat, distanceUnit: f.distanceUnit, timeZone: f.timezone || null }
      : me
        ? {
            dateFormat: me.dateFormat || DEFAULT_ORG_FORMAT.dateFormat,
            timeFormat: me.timeFormat || DEFAULT_ORG_FORMAT.timeFormat,
            distanceUnit: me.distanceUnit === 'MI' ? 'MI' : 'KM',
            timeZone: me.timezone || null,
          }
        : DEFAULT_ORG_FORMAT;
    return {
      prefs,
      /** ISO 4217 code of the organization, or null while unknown (never invented). */
      currency: (f?.currency || me?.currency || null) as string | null,
      /** BCP 47 locale for numbers: the organization's when set, else its default language with its country. */
      locale: (me?.locale || null) as string | null,
      language: (f?.defaultLanguage || me?.language || null) as string | null,
      date: (v: string | null | undefined) => formatOrgDate(v, prefs),
      time: (v: string | null | undefined) => formatOrgTime(v, prefs),
      dateTime: (v: string | null | undefined) => formatOrgDateTime(v, prefs),
      distance: (m: number | null | undefined) => formatOrgDistance(m, prefs),
    };
  }, [s, me]);
}
export type OrgFormat = ReturnType<typeof useOrgFormat>;

/**
 * Closing a dialog with typed data (Esc, backdrop, Cancel) asks first (UI review M7). Returns the guarded close for
 * the dialog's `onClose` and Cancel button.
 */
export function useCloseGuard(dirty: boolean, onClose: () => void) {
  const asking = useRef(false);
  return async () => {
    if (!dirty) return onClose();
    if (asking.current) return;
    asking.current = true;
    try {
      const ok = await confirm({ title: t('p7.unsavedDialog.title'), message: t('p7.unsavedDialog.body'), confirmLabel: t('p7.unsavedDialog.discard'), cancelLabel: t('p7.unsavedDialog.keep'), tone: 'danger' });
      if (ok) onClose();
    } finally {
      asking.current = false;
    }
  };
}

/** Active values of a master list (any signed-in user may read them). */
export function useMaster(listKey: string) {
  const res = useStudioCached(`p7-master:${listKey}`, () => masterOptionsApi.values(listKey));
  return useMemo(() => {
    const values = res.data?.values ?? [];
    const options = values.map((v) => ({ value: v.code, label: labelOf(v.labels, v.code) }));
    const labels = new Map(options.map((o) => [o.value, o.label]));
    const colors = new Map(values.map((v) => [v.code, v.color ?? null]));
    const meta = new Map(values.map((v) => [v.code, v.metadata]));
    return {
      options,
      labels,
      colors,
      loading: res.loading && !res.data,
      label: (code: string | null | undefined) => (code ? (labels.get(code) ?? code) : '—'),
      /** `metadata.active` of a value (customer_status: whether the code counts as active); unknown / unset = active. */
      isActive: (code: string | null | undefined) => (code ? meta.get(code)?.active !== false : false),
      /** Values whose `metadata.active` is (not) false. */
      optionsWhere: (active: boolean) => options.filter((o) => (meta.get(o.value)?.active !== false) === active),
      /** The value's `metadata` (e.g. customer_class `visitFrequency`, §11.9.4). */
      metaOf: (code: string | null | undefined) => (code ? (meta.get(code) ?? null) : null),
    };
  }, [res.data, res.loading]);
}

/** A select over a master list (empty = none). */
export function MasterSelect({ listKey, label, value, onChange, testId, error, required, placeholder = '—', hint }: { listKey: string; label: string; value: string | null | undefined; onChange: (v: string | null) => void; testId?: string; error?: string | null; required?: boolean; placeholder?: string; hint?: ReactNode }) {
  const m = useMaster(listKey);
  const opts = value && !m.labels.has(value) ? [...m.options, { value, label: value }] : m.options;
  return (
    <Field label={label} error={error} required={required} hint={hint}>
      <Select value={value ?? ''} onChange={(v) => onChange(v || null)} options={opts} placeholder={placeholder} data-testid={testId} invalid={Boolean(error)} />
    </Field>
  );
}

/** Searchable territory (TERRITORY tree) picker; `name` is shown while the chosen node is not among the results. */
export function TerritorySelect({ label, value, name, onChange, testId, treeKey = TERRITORY_TREE, error, allowNone = true, noneLabel }: { label: string; value: string | null; name?: string | null; onChange: (id: string | null, name: string | null) => void; testId?: string; treeKey?: string; error?: string | null; allowNone?: boolean; /** The empty choice's text (a filter: "All levels"); default "None". */ noneLabel?: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 250);
  const res = useAsync(() => hierarchyApi.nodes(treeKey, { search: dq || undefined, status: 'ACTIVE' }, 1, 50), [treeKey, dq]);
  const opts = (res.data?.rows ?? []).map((n) => ({ value: n.id, label: n.code ? `${n.name} (${n.code})` : n.name }));
  if (value && !opts.some((o) => o.value === value)) opts.unshift({ value, label: name ?? t('p7.selected') });
  return (
    <Field label={label} error={error}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={setQ} placeholder={t('p7.searchTerritory')} className="sm:w-48" />
        <Select
          value={value ?? ''}
          onChange={(v) => onChange(v || null, opts.find((o) => o.value === v)?.label ?? null)}
          options={opts}
          placeholder={allowNone ? (noneLabel ?? t('p7.none')) : t('p7.choose')}
          aria-label={label}
          data-testid={testId}
          invalid={Boolean(error)}
        />
      </div>
    </Field>
  );
}

/** Searchable person picker (active people of the organization). */
export function PersonSelect({ label, value, name, onChange, testId, exclude = [], error, allowNone = true, noneLabel }: { label: string; value: string | null; name?: string | null; onChange: (id: string | null, name: string | null) => void; testId?: string; exclude?: string[]; error?: string | null; allowNone?: boolean; noneLabel?: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 250);
  const res = useAsync(() => orgAdminApi.users({ search: dq || undefined, status: 'ACTIVE', pageSize: 50 }), [dq]);
  const opts = (res.data?.rows ?? []).filter((u) => !exclude.includes(u.id)).map((u) => ({ value: u.id, label: u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name }));
  if (value && !opts.some((o) => o.value === value)) opts.unshift({ value, label: name ?? t('p7.selected') });
  return (
    <Field label={label} error={error}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={setQ} placeholder={t('p7.searchPerson')} className="sm:w-48" />
        <Select
          value={value ?? ''}
          onChange={(v) => onChange(v || null, opts.find((o) => o.value === v)?.label ?? null)}
          options={opts}
          placeholder={allowNone ? (noneLabel ?? t('p7.none')) : t('p7.choose')}
          aria-label={label}
          data-testid={testId}
          invalid={Boolean(error)}
        />
      </div>
    </Field>
  );
}

/** Impact preview + confirmation (beats, customer deactivation, bulk reassignment): nothing changes until confirmed. */
export function ImpactDialog({ open, title, impact, loading, error, onClose, onConfirm, confirmLabel, children, testId = 'impact-dialog', visitFate = true }: { open: boolean; title: string; impact: Impact | null; loading?: boolean; error?: unknown; onClose: () => void; onConfirm: () => void; confirmLabel: string; children?: ReactNode; testId?: string; /** Cancelled / kept visit lines (deactivation only; a reassignment cancels nothing). */ visitFate?: boolean }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      icon={AlertTriangle}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={loading} disabled={!impact} data-testid={`${testId}-confirm`}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div data-testid={testId}>
        {!impact ? (
          <p className="text-sm text-ink-3">{t('common.loading')}</p>
        ) : (
          <>
            <ul className="grid gap-2 sm:grid-cols-3" aria-label={t('p7.impact.summary')}>
              <ImpactStat label={t('p7.impact.futureVisits')} value={impact.futureVisits} testId={`${testId}-visits`} />
              <ImpactStat label={t('p7.impact.planItems')} value={impact.planItems} hint={t('p7.impact.planItemsHint')} />
              <ImpactStat label={t('p7.impact.customers')} value={impact.customers} />
            </ul>
            {/* §11.9.5: of the future visits, those a customer deactivation cancels (the rest — in progress or without a cancel step — are kept). */}
            {visitFate && typeof impact.cancellableVisits === 'number' && impact.futureVisits > 0 && (
              <p className="mt-3 text-sm text-ink-2" data-testid={`${testId}-cancellable`}>
                {t('p7.impact.cancellable', { n: impact.cancellableVisits })}
              </p>
            )}
            {/* §11.9.9: open visits this caller's deactivation cannot cancel (no cancel step, permission, guard or scope). */}
            {visitFate && (impact.keptVisits ?? 0) > 0 && (
              <p className="mt-1 text-sm text-amber-800" data-testid={`${testId}-kept`}>
                {t('p7.impact.kept', { n: impact.keptVisits ?? 0 })}
              </p>
            )}
            {impact.futureVisits + impact.planItems > 0 ? <p className="mt-3 text-sm text-amber-800">{t('p7.impact.changesPlanned')}</p> : <p className="mt-3 text-sm text-ink-3">{t('p7.impact.none')}</p>}
            {impact.affected.length > 0 && (
              <ul className="mt-2 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-[13px] text-ink-2" data-testid={`${testId}-affected`}>
                {impact.affected.map((a) => (
                  <li key={`${a.kind}-${a.id}`}>
                    {t(`p7.impact.kind.${a.kind}` as MessageKey) === `p7.impact.kind.${a.kind}` ? a.kind : t(`p7.impact.kind.${a.kind}` as MessageKey)}: {a.label}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {children}
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}
function ImpactStat({ label, value, hint, testId }: { label: string; value: number; hint?: string; testId?: string }) {
  return (
    <li className="rounded-lg border border-line p-2" title={hint}>
      <p className="text-xs text-ink-3">{label}</p>
      <p className="text-lg font-semibold text-ink-1" data-testid={testId}>
        {value}
      </p>
    </li>
  );
}

/**
 * Tone of an employee account status. Account statuses are the platform's fixed sign-in lifecycle (`users.status`,
 * EMPLOYEE_STATUSES), not organization data (DECISIONS_LOG, UI review M14): business statuses — customer status,
 * verification — take their tone from master metadata / workflow category (CodePill).
 */
const ACCOUNT_STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = { ACTIVE: 'green', LOCKED: 'amber', SUSPENDED: 'amber', EXITED: 'red', INACTIVE: 'neutral' };
export function StatusPill({ status }: { status: string }) {
  const tone = ACCOUNT_STATUS_TONE[status] ?? 'neutral';
  const k = `p7.status.${status}` as MessageKey;
  return (
    <Badge tone={tone} dot>
      {t(k) === k ? status : t(k)}
    </Badge>
  );
}

/** A code with server labels (customer status / verification state): the label in the user's language, tone from `active` / workflow category. */
export function CodePill({ code, labels, tone, testId }: { code: string | null | undefined; labels?: Record<string, unknown> | null; tone: 'green' | 'amber' | 'red' | 'neutral'; testId?: string }) {
  if (!code) return null;
  return (
    <span className="inline-flex" data-testid={testId} data-code={code}>
      <Badge tone={tone} dot>
        {labels ? labelOf(labels as Record<string, string>, code) : code}
      </Badge>
    </span>
  );
}
/** customer_verification workflow category → tone (OPEN / IN_PROGRESS amber, DONE green, CANCELLED red). */
/**
 * Workflow categories that mean "waiting for a decision" (code review M4): the verification queue and the 360's
 * verify action go by the state's category, never by a fixed state code (the workflow is tenant data).
 */
export const PENDING_VERIFICATION_CATEGORIES: ReadonlySet<string> = new Set(['OPEN', 'IN_PROGRESS']);
export const isPendingVerification = (category: string | null | undefined) => Boolean(category && PENDING_VERIFICATION_CATEGORIES.has(category));
export const verificationTone = (category: string | null | undefined) => (category === 'DONE' ? 'green' : category === 'CANCELLED' ? 'red' : category ? 'amber' : 'neutral');

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Reads a chosen file: text for CSV / GeoJSON / KML, base64 for XLSX (the server parses it). */
export function readFile(file: File): Promise<{ name: string; text?: string; base64?: string }> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    const xlsx = /\.xlsx$/i.test(file.name);
    r.onerror = () => reject(r.error);
    r.onload = () => {
      if (!xlsx) return resolve({ name: file.name, text: String(r.result ?? '') });
      const s = String(r.result ?? '');
      resolve({ name: file.name, base64: s.slice(s.indexOf(',') + 1) });
    };
    if (xlsx) r.readAsDataURL(file);
    else r.readAsText(file);
  });
}

/** A download button with progress and an error toast (UI review M9): a failed or slow export is never a dead button. */
export function DownloadButton({ run, fileName, label, variant, size, className, testId }: { run: () => Promise<DownloadResult>; fileName: string; label: string; variant?: 'secondary' | 'ghost'; size?: 'sm' | 'xs'; className?: string; testId?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      icon={Download}
      variant={variant}
      size={size}
      className={className}
      loading={busy}
      data-testid={testId}
      onClick={async () => {
        if (busy) return;
        setBusy(true);
        try {
          saveDownload(await run(), fileName);
          toast.success(t('p7.cust.exportDone'));
        } catch (e) {
          const v = platformErrorView(e);
          toast.error(v.title, v.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}
