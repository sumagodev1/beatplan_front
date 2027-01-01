/**
 * Web form renderer (PHASE6_CONTRACT §3, §7): renders every field type of the shared engine. Visibility, required,
 * read-only, calculated values and validation all come from the engine's `evaluate` — the renderer has no rules of its
 * own. Paths follow the engine (`key`, repeat rows `key.<row>.<child>`); errors are translated from
 * `form.error.<CODE>[.<kind>]`. Option sources (`master:<list>`, `entity:<key>`) load through `/lookups/:source`.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { LocateFixed, Minus, Plus, Star } from 'lucide-react';
import { getLocale, hasMessage, t, type MessageKey } from '@/i18n';
import { Button, Callout, Checkbox, Field as FieldBox, IconButton, Input, MultiSelect, Radio, Select, Spinner, Textarea } from '@/components/ui';
import { cn, uuid } from '@/lib/utils';
import { useServerAuthz, type ServerAuthz } from '@/store/serverMe';
import { getOrgTimeZone, orgDayOf, orgInputToInstant, orgInstantToInput } from '@/lib/time';
import { unfinished, unfinishedPaths, unfinishedText } from './unfinished';
import { TypedDateInput } from './TypedDateInput';
import { currencySymbol } from '@/lib/format';
import { cachedOptions, useOptionEpoch } from './optionCache';
import { FileField, SignatureField, UploadStatusContext, type UploadBlocker } from './FileFields';
import { FORM_FILE_PURPOSE } from './uploads';
import { buildContextData, evaluate, labelIn, optionSource, type EngineContext, type ExprContextData, type Evaluation, type Field, type FieldError, type FieldOption, type FormSchema, type Labels } from './engine';

export type Values = Record<string, unknown>;
export interface ResolvedOption {
  value: string;
  label: string;
  color?: string | null;
  parent?: string | null;
}
/** Loads the options of a source (`master:<list>` / `entity:<key>`); the renderer caches per source. */
export type OptionLoader = (source: string) => Promise<ResolvedOption[]>;

export interface FormRendererProps {
  schema: FormSchema;
  values: Values;
  onChange: (values: Values) => void;
  /**
   * Extra engine context (`$ctx` data, today). `today` defaults to the organization's calendar day (orgDayOf — the
   * server evaluates `today` in the tenant's time zone, §11.8.1 / §11.9.4).
   */
  context?: Omit<EngineContext, 'optionsFor'>;
  loadOptions?: OptionLoader;
  /** Show every error (after a submit attempt); otherwise only touched fields show theirs. */
  showAllErrors?: boolean;
  /** Errors returned by the server for this form (paths without the `data.` prefix). */
  serverErrors?: FieldError[];
  disabled?: boolean;
  /** Narrow single-column layout (phone preview). */
  compact?: boolean;
  idPrefix?: string;
  onEvaluate?: (ev: Evaluation) => void;
  /**
   * Fields the server locked on this record (§11.8.2 `EntityRecord.lockedFields`, `'*'` = all): shown read-only with
   * a "locked after approval" hint.
   */
  lockedFields?: readonly string[];
  /**
   * §11.9.3 the entity's auto-numbered field: the server assigns it on create, so it is shown read-only ("assigned
   * automatically") and never typed.
   */
  autoNumberField?: string | null;
  /**
   * Phase 6 review H2: read-only review of stored values (the approval drawer). Every field with a stored value is
   * shown even when the reviewer's own `$ctx` would hide it (marked "hidden when filling"), calculated fields show the
   * stored value (never recomputed), option fields show the label as text, and no validation errors are shown.
   */
  reviewMode?: boolean;
  /** Review mode: places were left out of these values (`positionsHidden`), and an empty place cannot be told from one left out: it says both. */
  placesHidden?: boolean;
  /** Phase 10 §8.1: file purpose of photo / file / signature uploads (default FORM_FILE, what the forms service references). */
  uploadPurpose?: string;
  /**
   * UI review H1: fields with unfinished uploads (running, failed, a drawn signature not saved), in form order. Screens
   * block Save / Submit while the list is not empty (useUploadGuard).
   */
  onPendingChange?: (blockers: UploadBlocker[]) => void;
}

const L = (labels: Labels | undefined, fallback = '') => labelIn(labels, getLocale(), fallback);

/** Translated message of an engine error. */
export function errorText(e: FieldError): string {
  const p = (e.params ?? {}) as Record<string, unknown>;
  if (e.code === 'RULE' && p.message) return typeof p.message === 'string' ? p.message : L(p.message as Labels, t('form.error.RULE'));
  const kind = (p.kind ?? p.expected ?? p.reason) as string | undefined;
  const k = kind && hasMessage(`form.error.${e.code}.${kind}`) ? `form.error.${e.code}.${kind}` : `form.error.${e.code}`;
  const vars = Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'string' || typeof v === 'number')) as Record<string, string | number>;
  return hasMessage(k) ? t(k as MessageKey, vars) : t('form.error.UNKNOWN');
}

/** Caches option sources for the lifetime of a renderer. */
function useOptionSources(schema: FormSchema, loadOptions?: OptionLoader) {
  const sources = useMemo(() => {
    const out = new Set<string>();
    const walk = (fs: Field[]) =>
      fs.forEach((f) => {
        const s = optionSource(f);
        if (s) out.add(s);
        if (f.fields) walk(f.fields);
      });
    walk(schema.fields);
    return [...out].sort();
  }, [schema]);
  const [map, setMap] = useState<Record<string, ResolvedOption[] | 'error'>>({});
  const epoch = useOptionEpoch((s) => s.epoch);
  useEffect(() => {
    if (!loadOptions) return;
    let live = true;
    for (const s of sources) {
      cachedOptions(loadOptions, s).then(
        (rows) => live && setMap((m) => ({ ...m, [s]: rows })),
        () => live && setMap((m) => ({ ...m, [s]: 'error' })),
      );
    }
    return () => {
      live = false;
    };
  }, [sources, loadOptions, epoch]);
  return map;
}

/**
 * §11.9.4 the documented `$ctx` of the signed-in person on the web: user id, role keys (`/auth/me`), channel WEB.
 * `context.data` (record state, entity, record id — or a preview's roles / channel) goes on top.
 * The web's `$ctx` (pure, for tests): the server's `exprContext` for the caller — role keys, channel WEB, record parts. */
export function engineContextData(authz: Pick<ServerAuthz, 'userId' | 'roleKeys'> | null, extra?: Record<string, unknown>): Record<string, unknown> {
  return buildContextData({ userId: authz?.userId ?? null, roles: authz?.roleKeys ?? [], channel: 'WEB', ...(extra as Partial<ExprContextData> | undefined) }) as unknown as Record<string, unknown>;
}

/**
 * The engine context the web evaluates with (review H1 / L9): `$ctx` as above and `today` = the organization's
 * calendar day unless the caller passes one — the same day the server's `todayIn(tenant.timezone)` gives.
 */
export function engineContextOf(authz: Pick<ServerAuthz, 'userId' | 'roleKeys'> | null, context?: Omit<EngineContext, 'optionsFor'>, now: Date = new Date()): Omit<EngineContext, 'optionsFor'> {
  return { ...context, today: context?.today ?? orgDayOf(now), data: engineContextData(authz, context?.data) };
}

export function FormRenderer({ schema, values, onChange, context, loadOptions, showAllErrors, serverErrors, disabled, compact, idPrefix = 'f', onEvaluate, lockedFields, autoNumberField, reviewMode, placesHidden, uploadPurpose = FORM_FILE_PURPOSE, onPendingChange }: FormRendererProps) {
  const options = useOptionSources(schema, loadOptions);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const authz = useServerAuthz((s) => s.authz);
  const ctx: EngineContext = useMemo(
    () => ({
      ...engineContextOf(authz, context),
      // Master values are checked only once loaded (undefined = not known here); entity ids are checked by the server.
      optionsFor: (src: string) => {
        const o = options[src];
        return src.startsWith('master:') && Array.isArray(o) ? o.map((x) => x.value) : undefined;
      },
    }),
    [context, options, authz],
  );
  const ev = useMemo(() => evaluate(schema, values, ctx), [schema, values, ctx]);
  useEffect(() => onEvaluate?.(ev), [ev, onEvaluate]);
  const errorsAt = useMemo(() => {
    const m = new Map<string, FieldError[]>();
    for (const e of [...ev.errors, ...(serverErrors ?? [])]) m.set(e.path, [...(m.get(e.path) ?? []), e]);
    return m;
  }, [ev.errors, serverErrors]);
  const formErrors = reviewMode ? [] : [...ev.errors, ...(serverErrors ?? [])].filter((e) => !e.path || !hasField(schema.fields, e.path));
  const touch = (path: string) => setTouched((s) => (s.has(path) ? s : new Set(s).add(path)));

  const locked = useMemo(() => new Set(lockedFields ?? []), [lockedFields]);
  // Latest values for writes that land after other edits (an upload finishing while the user types elsewhere).
  const latest = useRef(values);
  const emit = useRef(onChange);
  useLayoutEffect(() => {
    latest.current = values;
    emit.current = onChange;
  }, [values, onChange]);
  const setAt = useCallback((path: string, v: unknown) => {
    const next = setPath(latest.current, path.split('.'), v);
    latest.current = next;
    emit.current(next);
  }, []);
  // Phase 10 review: an unfinished date of a field a condition hid is dropped — it never leaves the browser, and the
  // field comes back empty instead of stuck on "Enter a complete date".
  useEffect(() => {
    for (const p of unfinishedPaths(values)) if (ev.visible[p] === false) setAt(p, undefined);
  }, [ev.visible, values, setAt]);
  // Unfinished uploads reported by the file fields (H1), passed on in document order.
  const blockers = useRef(new Map<string, UploadBlocker>());
  const pendingCb = useRef(onPendingChange);
  useLayoutEffect(() => {
    pendingCb.current = onPendingChange;
  }, [onPendingChange]);
  const report = useCallback((key: string, b: UploadBlocker | null) => {
    const m = blockers.current;
    if (b) m.set(key, b);
    else if (!m.delete(key)) return;
    // Document order, so the first named field is the first one on screen.
    const at = (k: string) => (typeof document !== 'undefined' ? document.getElementById(`${k}-group`) : null);
    const list = [...m.values()].sort((a, c) => {
      const x = at(a.key);
      const y = at(c.key);
      return x && y ? (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1) : 0;
    });
    pendingCb.current?.(list);
  }, []);
  const env: Env = { uploadPurpose, ev, errorsAt, showAll: Boolean(showAllErrors), touched, touch, options, disabled: Boolean(disabled) || Boolean(reviewMode), idPrefix, values, locked, autoNumberField: autoNumberField ?? null, review: Boolean(reviewMode), placesHidden: Boolean(reviewMode && placesHidden) };
  return (
    <UploadStatusContext.Provider value={report}>
    <SetAtContext.Provider value={setAt}>
    <div className={cn('grid gap-4', !compact && 'sm:grid-cols-2')} data-testid="form-renderer">
      {formErrors.length > 0 && (showAllErrors || serverErrors?.length) ? (
        <Callout tone="danger" className="sm:col-span-2">
          {formErrors.map((e, i) => (
            <div key={i}>{errorText(e)}</div>
          ))}
        </Callout>
      ) : null}
      {renderFields(schema.fields, values, (next) => onChange(next), '', env, compact)}
    </div>
    </SetAtContext.Provider>
    </UploadStatusContext.Provider>
  );
}

function hasField(fields: Field[], path: string): boolean {
  const [head, row, ...rest] = path.split('.');
  const f = fields.find((x) => x.key === head);
  if (!f) return false;
  if (!rest.length || row === undefined) return true;
  return hasField(f.fields ?? [], rest.join('.'));
}

interface Env {
  ev: Evaluation;
  errorsAt: Map<string, FieldError[]>;
  showAll: boolean;
  touched: Set<string>;
  touch: (path: string) => void;
  options: Record<string, ResolvedOption[] | 'error'>;
  disabled: boolean;
  idPrefix: string;
  values: Values;
  locked: ReadonlySet<string>;
  autoNumberField: string | null;
  review: boolean;
  placesHidden: boolean;
  /** File purpose of photo / file / signature uploads (Phase 10 §8.1). */
  uploadPurpose: string;
}
/** Sets the value at an engine path (`key`, `rows.1.photo`) on the form's latest values (uploads end asynchronously). */
const SetAtContext = createContext<(path: string, v: unknown) => void>(() => {});

const hasStored = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

function renderFields(fields: Field[], vals: Values, onChange: (v: Values) => void, base: string, env: Env, compact?: boolean): ReactNode[] {
  return fields.map((f) => {
    const path = base ? `${base}.${f.key}` : f.key;
    // Review mode: a stored value is always shown, also where the reviewer's own `$ctx` hides the field (H2).
    const hiddenForMe = env.ev.visible[path] === false;
    if (hiddenForMe && !(env.review && f.type !== 'section' && hasStored(vals[f.key]))) return null;
    if (f.type === 'section') {
      return (
        <div key={f.key} className={cn('border-b border-line pb-1 pt-2', !compact && 'sm:col-span-2')} data-testid={`section-${f.key}`}>
          <h3 className="text-sm font-semibold text-ink-1">{L(f.labels, f.key)}</h3>
          {f.help && <p className="text-xs text-ink-3">{L(f.help)}</p>}
        </div>
      );
    }
    const wide = ['longtext', 'repeat', 'signature', 'photo', 'file', 'geo'].includes(f.type) || f.ui?.width === 'full';
    return (
      <div key={f.key} className={cn('min-w-0', wide && !compact && 'sm:col-span-2')}>
        <FieldControl f={f} path={path} value={f.type === 'calculated' && !env.review ? env.ev.calculated[path] : vals[f.key]} onChange={(v) => onChange(setValue(vals, f.key, v))} env={env} compact={compact} hiddenForMe={hiddenForMe} />
      </div>
    );
  });
}

/** Immutable set at an engine path; numeric segments index repeat rows. */
function setPath(vals: Values, segs: string[], v: unknown): Values {
  const [head, ...rest] = segs;
  if (!rest.length) return setValue(vals, head, v);
  const rows = Array.isArray(vals[head]) ? [...(vals[head] as Values[])] : [];
  const i = Number(rest[0]);
  if (!Number.isInteger(i) || i < 0 || i >= rows.length) return vals; // the row was removed meanwhile
  rows[i] = setPath(rows[i] ?? {}, rest.slice(1), v);
  return { ...vals, [head]: rows };
}

const setValue = (vals: Values, key: string, v: unknown): Values => {
  const next = { ...vals };
  if (v === undefined) delete next[key];
  else next[key] = v;
  return next;
};

function FieldControl({ f, path, value, onChange, env, compact, hiddenForMe }: { f: Field; path: string; value: unknown; onChange: (v: unknown) => void; env: Env; compact?: boolean; hiddenForMe?: boolean }) {
  const id = `${env.idPrefix}-${path.replace(/\./g, '-')}`;
  const setAt = useContext(SetAtContext);
  const required = Boolean(env.ev.required[path]);
  const isLocked = env.locked.has('*') || env.locked.has(path.split('.')[0]);
  const numbered = env.autoNumberField !== null && path === env.autoNumberField;
  const readOnly = env.disabled || isLocked || numbered || Boolean(env.ev.readOnly[path]) || f.type === 'calculated';
  const errs = env.errorsAt.get(path) ?? [];
  const show = !env.review && (env.showAll || env.touched.has(path) || errs.some((e) => e.code === 'UNIQUE'));
  const error = show && errs.length ? errorText(errs[0]) : null;
  const label = L(f.labels, f.key);
  const hint = [f.help ? L(f.help) : '', isLocked ? t('form.lockedAfterApproval') : '', numbered ? t('an.assigned') : '', hiddenForMe ? t('form.hiddenWhenFilling') : ''].filter(Boolean).join(' ') || undefined;
  const placeholder = f.placeholder ? L(f.placeholder) : undefined;
  const blur = () => env.touch(path);
  const common = { id, disabled: readOnly, onBlur: blur, 'data-testid': `field-${path}`, 'aria-required': required || undefined, invalid: Boolean(error) };

  const src = optionSource(f);
  const loaded = src ? env.options[src] : undefined;
  const opts: ResolvedOption[] = Array.isArray(f.options) ? f.options.map((o: FieldOption) => ({ value: o.value, label: L(o.labels, o.value), color: o.color })) : Array.isArray(loaded) ? loaded : [];
  const optsState = src && !Array.isArray(f.options) ? (loaded === 'error' ? 'error' : loaded ? 'ready' : 'loading') : 'ready';

  let control: ReactNode;
  // Review mode (H2): option fields read as text — the stored value, labelled once the options are known.
  const optionField = ['dropdown', 'radio', 'multiselect', 'lookup'].includes(f.type);
  if (env.review && optionField) {
    const list = Array.isArray(value) ? (value as unknown[]).map(String) : hasStored(value) ? [String(value)] : [];
    return (
      <FieldBox label={<span id={`${id}-label`}>{label}</span>} hint={hint}>
        <p className="min-h-9 py-2 text-sm text-ink-1" id={id} data-testid={`field-${path}`} aria-labelledby={`${id}-label`}>
          {list.map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ') || '—'}
        </p>
      </FieldBox>
    );
  }
  switch (f.type) {
    case 'text':
    case 'qr':
      control = <Input {...common} value={typeof value === 'string' ? value : ''} placeholder={placeholder} maxLength={f.maxLength} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
      break;
    case 'longtext':
      control = <Textarea {...common} rows={compact ? 3 : 4} value={typeof value === 'string' ? value : ''} placeholder={placeholder} maxLength={f.maxLength} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
      break;
    case 'number':
    case 'decimal':
    case 'currency':
      control = (
        <NumberText
          common={common}
          value={value}
          integer={f.type === 'number'}
          step={f.step}
          prefix={f.type === 'currency' ? String(f.ui?.currencySymbol ?? currencySymbol()) || undefined : undefined}
          placeholder={placeholder}
          onChange={onChange}
        />
      );
      break;
    case 'date':
      // A calendar day has no time zone: stored as typed. A day left unfinished (a year still being typed, a cleared
      // segment) is kept as an invalid value, so the normal field error shows and blocks saving.
      control = (
        <TypedDateInput
          {...common}
          type="date"
          value={typeof value === 'string' ? (unfinishedText(value) ?? value) : ''}
          min={typeof f.min === 'string' ? f.min : undefined}
          max={typeof f.max === 'string' ? f.max : undefined}
          onChange={(v) => onChange(v || undefined)}
          onIncomplete={(text) => {
            onChange(unfinished(text));
            blur();
          }}
        />
      );
      break;
    case 'time':
      // A wall-clock time has no time zone: stored as typed.
      control = (
        <Input
          {...common}
          type="time"
          value={typeof value === 'string' ? value : ''}
          min={typeof f.min === 'string' ? f.min : undefined}
          max={typeof f.max === 'string' ? f.max : undefined}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      );
      break;
    case 'datetime':
      control = <DateTimeInput {...common} value={value} min={f.min} max={f.max} onChange={onChange} onSettled={blur} />;
      break;
    case 'dropdown':
      control = <Select {...common} value={typeof value === 'string' ? value : ''} placeholder={optsState === 'loading' ? t('common.loading') : '—'} options={opts.map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => onChange(v || undefined)} />;
      break;
    case 'radio':
      control = (
        <div role="radiogroup" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-x-4 gap-y-1" data-testid={`field-${path}`}>
          {opts.map((o) => (
            <Radio key={o.value} name={id} checked={value === o.value} disabled={readOnly} onChange={() => { onChange(o.value); blur(); }} label={o.label} />
          ))}
        </div>
      );
      break;
    case 'multiselect':
      control = readOnly ? (
        <ReadList values={Array.isArray(value) ? (value as string[]) : []} opts={opts} />
      ) : (
        <div data-testid={`field-${path}`}>
          <MultiSelect aria-label={label} options={opts.map((o) => ({ value: o.value, label: o.label }))} value={Array.isArray(value) ? (value as string[]) : []} onChange={(v) => { onChange(v); blur(); }} />
        </div>
      );
      break;
    case 'checkbox':
      return (
        <div className="pt-1" data-testid={`field-${path}`}>
          <Checkbox checked={value === true} disabled={readOnly} onChange={(c) => { onChange(c); blur(); }} label={`${label}${required ? ' *' : ''}`} description={hint} />
          {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
        </div>
      );
    case 'rating':
      control = <Rating id={id} max={typeof f.max === 'number' ? f.max : 5} value={typeof value === 'number' ? value : 0} disabled={readOnly} label={label} onChange={(v) => { onChange(v || undefined); blur(); }} testId={`field-${path}`} />;
      break;
    case 'lookup':
      if (f.lookup?.multiple)
        control = readOnly ? (
          <ReadList values={Array.isArray(value) ? (value as string[]) : []} opts={opts} />
        ) : (
          <div data-testid={`field-${path}`}>
            <MultiSelect aria-label={label} options={opts.map((o) => ({ value: o.value, label: o.label }))} value={Array.isArray(value) ? (value as string[]) : []} onChange={(v) => { onChange(v); blur(); }} />
          </div>
        );
      else control = <Select {...common} value={typeof value === 'string' ? value : ''} placeholder={optsState === 'loading' ? t('common.loading') : '—'} options={opts.map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => onChange(v || undefined)} />;
      break;
    case 'calculated':
      control = (
        <output id={id} className="block min-h-9 rounded-md border border-dashed border-line bg-surface-2 px-3 py-2 text-sm text-ink-1" data-testid={`field-${path}`} aria-live="polite">
          {value === undefined || value === null ? '—' : String(value)}
        </output>
      );
      break;
    case 'photo':
    case 'file':
      // Phase 10 §8.1: uploads through the files API; an upload ends later, so it writes on the latest values.
      control = <FileField id={id} f={f} value={value} disabled={readOnly} label={label} purposeKey={env.uploadPurpose} required={required} onChange={(v) => { onChange(v); blur(); }} setLatest={(v) => { setAt(path, v); blur(); }} testId={`field-${path}`} />;
      break;
    case 'signature':
      control = <SignatureField id={id} value={typeof value === 'string' ? value : ''} disabled={readOnly} label={label} purposeKey={env.uploadPurpose} required={required} onChange={(v) => { onChange(v); blur(); }} setLatest={(v) => { setAt(path, v); blur(); }} testId={`field-${path}`} />;
      break;
    case 'geo':
      if (env.placesHidden && (value === null || value === undefined)) {
        control = (
          <p id={id} className="text-sm text-ink-2" data-testid={`field-${path}`}>
            {t('p11.place.hiddenField')}
          </p>
        );
        break;
      }
      control = <GeoInput id={id} value={value} disabled={readOnly} onChange={(v) => { onChange(v); blur(); }} testId={`field-${path}`} />;
      break;
    case 'repeat':
      return <Repeat f={f} path={path} value={value} onChange={onChange} env={env} label={label} hint={hint} error={error} required={required} readOnly={readOnly} compact={compact} />;
    default:
      control = <Input {...common} value={value === undefined || value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value || undefined)} />;
  }
  return (
    <FieldBox label={<span id={`${id}-label`}>{label}</span>} htmlFor={['radio', 'multiselect', 'rating', 'photo', 'file', 'signature', 'geo'].includes(f.type) || (f.type === 'lookup' && f.lookup?.multiple) ? undefined : id} required={required} hint={optsState === 'error' ? t('form.optionsFailed') : hint} error={error}>
      {control}
    </FieldBox>
  );
}

function NumberText({ common, value, integer, step, prefix, placeholder, onChange }: { common: Record<string, unknown>; value: unknown; integer: boolean; step?: number; prefix?: string; placeholder?: string; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(typeof value === 'number' ? String(value) : '');
  useEffect(() => {
    if (typeof value === 'number' && Number(text) !== value) setText(String(value));
    if (value === undefined && text !== '' && !Number.isNaN(Number(text))) setText('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const input = (
    <Input
      {...common}
      inputMode={integer ? 'numeric' : 'decimal'}
      value={text}
      step={step}
      placeholder={placeholder}
      className={prefix ? 'pl-7' : undefined}
      onChange={(e) => {
        const s = e.target.value;
        setText(s);
        const n = Number(s);
        onChange(s.trim() === '' ? undefined : Number.isFinite(n) ? n : s);
      }}
    />
  );
  if (!prefix) return input;
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-3" aria-hidden>
        {prefix}
      </span>
      {input}
    </div>
  );
}

function ReadList({ values, opts }: { values: string[]; opts: ResolvedOption[] }) {
  return <p className="text-sm text-ink-1">{values.map((v) => opts.find((o) => o.value === v)?.label ?? v).join(', ') || '—'}</p>;
}

/** Stars as one radio group: one tab stop (roving tabindex), arrow keys / Home / End move and choose. */
function Rating({ id, max, value, disabled, label, onChange, testId }: { id: string; max: number; value: number; disabled: boolean; label: string; onChange: (v: number) => void; testId: string }) {
  const group = useRef<HTMLDivElement>(null);
  const pick = (n: number) => {
    const v = Math.min(max, Math.max(1, n));
    onChange(v);
    requestAnimationFrame(() => group.current?.querySelector<HTMLButtonElement>(`[data-star="${v}"]`)?.focus());
  };
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowUp') pick((value || 0) + 1);
    else if (k === 'ArrowLeft' || k === 'ArrowDown') pick((value || 2) - 1);
    else if (k === 'Home') pick(1);
    else if (k === 'End') pick(max);
    else return;
    e.preventDefault();
  };
  return (
    <div ref={group} role="radiogroup" aria-label={label} className="flex gap-1" id={id} data-testid={testId} onKeyDown={disabled ? undefined : onKey}>
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          data-star={n}
          aria-checked={value === n}
          aria-label={t('form.ratingOf', { n, max })}
          tabIndex={value === n || (!value && n === 1) ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(value === n ? 0 : n)}
          className="rounded p-0.5 text-amber-500 focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-60"
        >
          <Star className={cn('h-5 w-5', n <= value ? 'fill-current' : 'fill-none')} aria-hidden />
        </button>
      ))}
    </div>
  );
}

function GeoInput({ id, value, disabled, onChange, testId }: { id: string; value: unknown; disabled: boolean; onChange: (v: unknown) => void; testId: string }) {
  const v = (value && typeof value === 'object' ? value : {}) as { lat?: number; lng?: number; accuracy?: number };
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const set = (k: 'lat' | 'lng', s: string) => {
    const n = Number(s);
    const next = { ...v, [k]: s.trim() === '' || !Number.isFinite(n) ? undefined : n };
    onChange(next.lat === undefined && next.lng === undefined ? undefined : next);
  };
  return (
    <div className="flex flex-wrap items-end gap-2" data-testid={testId}>
      <FieldBox label={t('form.lat')} htmlFor={`${id}-lat`} className="w-32">
        <Input id={`${id}-lat`} inputMode="decimal" disabled={disabled} value={v.lat ?? ''} onChange={(e) => set('lat', e.target.value)} />
      </FieldBox>
      <FieldBox label={t('form.lng')} htmlFor={`${id}-lng`} className="w-32">
        <Input id={`${id}-lng`} inputMode="decimal" disabled={disabled} value={v.lng ?? ''} onChange={(e) => set('lng', e.target.value)} />
      </FieldBox>
      {!disabled && typeof navigator !== 'undefined' && navigator.geolocation && (
        <Button
          variant="secondary"
          size="sm"
          icon={LocateFixed}
          loading={busy}
          onClick={() => {
            setBusy(true);
            setFailed(false);
            navigator.geolocation.getCurrentPosition(
              (p) => {
                setBusy(false);
                onChange({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
              },
              () => {
                setBusy(false);
                setFailed(true);
              },
              { timeout: 10_000 },
            );
          }}
        >
          {t('form.useLocation')}
        </Button>
      )}
      {failed && <p className="w-full text-xs text-red-700">{t('form.locationFailed')}</p>}
    </div>
  );
}

function Repeat({ f, path, value, onChange, env, label, hint, error, required, readOnly, compact }: { f: Field; path: string; value: unknown; onChange: (v: unknown) => void; env: Env; label: string; hint?: string; error: string | null; required: boolean; readOnly: boolean; compact?: boolean }) {
  const rows = Array.isArray(value) ? (value as Values[]) : [];
  const max = f.maxRows ?? 50;
  // H3: a stable client id per row (React key), so a row's fields — and an upload running in one — stay with that row
  // when an earlier row is removed. The ids are not part of the value; they follow add / remove made here.
  const [ids, setIds] = useState<string[]>(() => rows.map(() => uuid()));
  const rowIds = ids.length === rows.length ? ids : rows.map((_, i) => ids[i] ?? `${path}-${i}`);
  useEffect(() => {
    if (ids.length !== rows.length) setIds((xs) => (xs.length === rows.length ? xs : rows.map((_, i) => xs[i] ?? uuid())));
  }, [ids.length, rows]);
  const removeRow = (i: number) => {
    setIds(rowIds.filter((_, j) => j !== i));
    onChange(rows.filter((_, j) => j !== i));
  };
  const addRow = () => {
    setIds([...rowIds, uuid()]);
    onChange([...rows, {}]);
  };
  return (
    <fieldset className="rounded-lg border border-line p-3" data-testid={`field-${path}`}>
      <legend className="px-1 text-[13px] font-medium text-ink-2">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </legend>
      {hint && <p className="mb-2 text-xs text-ink-3">{hint}</p>}
      {!rows.length && <p className="text-sm text-ink-3">{t('form.noRows')}</p>}
      <ol className="space-y-3">
        {rows.map((row, i) => (
          <li key={rowIds[i]} className="rounded-md bg-surface-2 p-3" aria-label={t('form.rowN', { n: i + 1 })}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-ink-3">{t('form.rowN', { n: i + 1 })}</span>
              {!readOnly && <IconButton icon={Minus} size="sm" label={t('form.removeRow', { n: i + 1 })} onClick={() => removeRow(i)} />}
            </div>
            <div className={cn('grid gap-3', !compact && 'sm:grid-cols-2')}>
              {renderFields(f.fields ?? [], row, (next) => onChange(rows.map((r, j) => (j === i ? next : r))), `${path}.${i}`, env, compact)}
            </div>
          </li>
        ))}
      </ol>
      {!readOnly && rows.length < max && (
        <Button variant="secondary" size="sm" icon={Plus} className="mt-2" onClick={addRow} data-testid={`add-row-${path}`}>
          {t('form.addRow')}
        </Button>
      )}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </fieldset>
  );
}

/** Spinner shown while a schema loads (kept here so screens import one module). */
export function FormLoading() {
  return <Spinner label={t('common.loading')} />;
}

/**
 * A date-time value on the organization's clock (never the browser's, never UTC): the stored instant is shown with
 * orgInstantToInput and what is typed is saved with orgInputToInstant. While a year is typed by keyboard (0002 → 2027)
 * nothing is sent; an untouched field sends nothing, so its stored value (seconds included) is never re-saved; a field
 * the person empties sends `undefined`. Used by the form renderer and the form designer's bounds.
 */
export function DateTimeInput({ value, min, max, onChange, tz, onSettled, ...rest }: Omit<ComponentProps<typeof Input>, 'value' | 'min' | 'max' | 'onChange' | 'type' | 'step'> & {
  value: unknown;
  min?: unknown;
  max?: unknown;
  onChange: (v: string | undefined) => void;
  tz?: string | null;
  /** Called after an unfinished value was kept (blur or Enter), so the field shows its error. */
  onSettled?: () => void;
}) {
  const zone = tz === undefined ? getOrgTimeZone() : tz;
  const shown = unfinishedText(value) ?? orgInstantToInput(value, zone);
  const bound = (b: unknown) => orgInstantToInput(b, zone) || undefined;
  return (
    <TypedDateInput
      {...rest}
      type="datetime-local"
      value={shown}
      step={/T\d{2}:\d{2}:\d{2}/.test(shown) ? 1 : undefined}
      min={bound(min)}
      max={bound(max)}
      onChange={(v) => onChange(v ? (orgInputToInstant(v, zone) ?? unfinished(v)) : undefined)}
      onIncomplete={(text) => {
        onChange(unfinished(text));
        onSettled?.();
      }}
    />
  );
}
