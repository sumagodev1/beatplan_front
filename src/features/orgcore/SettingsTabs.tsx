/**
 * OA-24 / OA-18 Organization settings on the API (PHASE7_CONTRACT §1, shapes §11.1): localisation (languages,
 * currency, date / time format, distance unit, week start, working days, privacy text per language), planning and
 * numbering (planning horizon — stored now, enforced in Phase 8 —, employee ID pattern, boundary vertex limit) and
 * calendars (shifts with grace / break minutes, weekly offs with alternate-week and half-day patterns, holidays —
 * manual and CSV / XLSX import through the shared import framework). Every save is versioned and carries a reason.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { CalendarDays, Plus, Save, Star, Trash2, Upload } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Callout, Card, Checkbox, DataTable, Dialog, EmptyState, Field, Input, NumberInput, Select, Switch, Tabs, Textarea, type Column } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { ReadOnlyHint } from '@/features/rbac/ui';
import { invalidateStudio, labelOf, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { PLATFORM_LANGUAGES, type PlatformLanguage } from '@/i18n/languages';
import { calendarsApi, holidaysApi, orgProfileApi, orgSettingsApi, type OrgProfilePatch, type OrgSettingsPatch } from './api';
import { formatIdPattern, ID_PATTERN_PRESETS, idPatternValid } from './idPattern';
import { DATE_FORMATS, ID_RESETS, ORG_TAX_ID_RE, ISO_DAYS, SAME_DAY, TIME_FORMATS, type Calendar, type Holiday, type OrgSettings, type Shift, type WeeklyOff } from './schemas';
import { MasterSelect, TerritorySelect, useMaster, useP7 } from './ui';
import { ImportWizard } from './ImportCentre';
import { orgDayOf } from '@/lib/time';

export const dayLabel = (d: number) => t(`p7.iso.${d}` as MessageKey);
const LANGS = PLATFORM_LANGUAGES;
const langLabel = (l: string) => t(`p7.lang.${l}` as MessageKey);

const SECTIONS = ['planning', 'employeeId', 'customerCode', 'beatCode', 'geo', 'privacyText'] as const;
/**
 * Unsaved drafts per settings tab (UI review M7): switching tabs unmounts the form, so the draft is kept here and
 * comes back with the tab until it is saved or discarded. Leaving the page (or reloading) with a draft asks first.
 */
const drafts = new Map<string, OrgSettingsPatch>();
const anyDraft = () => [...drafts.values()].some((d) => Object.keys(d).length > 0);
function useLeaveGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [active]);
}

/** Loads the settings and hands a draft to the tab; save asks for a reason and sends only the changed sections. */
function SettingsForm({ testId, children }: { testId: string; children: (s: OrgSettings, set: (p: OrgSettingsPatch) => void) => ReactNode }) {
  const res = useStudioCached('p7-settings', () => orgSettingsApi.get());
  const p = useP7();
  const [draft, setDraftState] = useState<OrgSettingsPatch>(() => drafts.get(testId) ?? {});
  const setDraft = (f: OrgSettingsPatch | ((d: OrgSettingsPatch) => OrgSettingsPatch)) =>
    setDraftState((d) => {
      const next = typeof f === 'function' ? f(d) : f;
      drafts.set(testId, next);
      return next;
    });
  useLeaveGuard(Object.keys(draft).length > 0 || anyDraft());
  const save = useDialog();
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const s = res.data;
  const merged: OrgSettings = {
    ...s,
    ...(draft as Partial<OrgSettings>),
    planning: { ...s.planning, ...draft.planning },
    employeeId: { ...s.employeeId, ...draft.employeeId },
    customerCode: { ...s.customerCode, ...draft.customerCode },
    beatCode: { ...s.beatCode, ...draft.beatCode },
    geo: { ...s.geo, ...draft.geo },
    privacyText: { ...s.privacyText, ...draft.privacyText },
  };
  const set = (patch: OrgSettingsPatch) =>
    setDraft((d) => {
      const next: OrgSettingsPatch = { ...d, ...patch };
      for (const k of SECTIONS) if (patch[k]) (next as Record<string, unknown>)[k] = { ...d[k], ...patch[k] };
      return next;
    });
  const dirty = Object.keys(draft).length > 0;
  return (
    <Card data-testid={testId}>
      {!p.settingsManage && <ReadOnlyHint permission="org.profile.manage" />}
      <fieldset disabled={!p.settingsManage} className="min-w-0 space-y-4">
        {children(merged, set)}
      </fieldset>
      {p.settingsManage && (
        <div className="mt-4 flex items-center justify-end gap-2 border-t border-line pt-3">
          {dirty && <span className="mr-auto text-xs text-amber-800">{t('p7.unsaved')}</span>}
          <Button variant="ghost" disabled={!dirty} onClick={() => setDraft({})}>
            {t('p7.discard')}
          </Button>
          <Button variant="primary" icon={Save} disabled={!dirty} onClick={() => save.open(true)} data-testid={`${testId}-save`}>
            {t('p7.save')}
          </Button>
        </div>
      )}
      <ReasonDialog
        open={save.isOpen}
        title={t('p7.settings.saveTitle')}
        confirmLabel={t('p7.save')}
        onClose={save.close}
        onAlreadySaved={() => {
          setDraft({});
          invalidateStudio();
        }}
        onConfirm={async (reason) => {
          await orgSettingsApi.update({ ...draft, version: s.version, reason });
          save.close();
          setDraft({});
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      />
    </Card>
  );
}

export function LocalisationTab() {
  const [lang, setLang] = useState<PlatformLanguage>('en');
  return (
    <SettingsForm testId="p7-localisation">
      {(s, set) => (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label={t('p7.loc.timezone')} hint={t('p7.loc.timezoneHint')}>
              <Input value={s.timezone} readOnly disabled data-testid="p7-loc-timezone" />
            </Field>
            <Field label={t('p7.loc.currency')} hint={t('p7.loc.currencyHint')}>
              <Input value={s.currency} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} data-testid="p7-loc-currency" />
            </Field>
            <Field label={t('p7.loc.dateFormat')}>
              <Select value={s.dateFormat} onChange={(v) => set({ dateFormat: v })} options={[...DATE_FORMATS]} data-testid="p7-loc-date" />
            </Field>
            <Field label={t('p7.loc.timeFormat')}>
              <Select value={s.timeFormat} onChange={(v) => set({ timeFormat: v })} options={TIME_FORMATS.map((f) => ({ value: f, label: t(f === 'HH:mm' ? 'p7.loc.24h' : 'p7.loc.12h') }))} />
            </Field>
            <Field label={t('p7.loc.distance')}>
              <Select value={s.distanceUnit} onChange={(v) => set({ distanceUnit: v as 'KM' | 'MI' })} options={[{ value: 'KM', label: t('p7.loc.km') }, { value: 'MI', label: t('p7.loc.mi') }]} data-testid="p7-loc-distance" />
            </Field>
            <Field label={t('p7.loc.weekStart')}>
              <Select value={String(s.weekStart)} onChange={(v) => set({ weekStart: Number(v) })} options={ISO_DAYS.map((d) => ({ value: String(d), label: dayLabel(d) }))} />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('p7.loc.languages')}</legend>
            <div className="flex flex-wrap gap-4">
              {LANGS.map((l) => (
                <Checkbox
                  key={l}
                  checked={s.languages.includes(l)}
                  // The last language cannot be unticked; unticking the default moves the default to the first one left (UI review L13).
                  disabled={s.languages.length === 1 && s.languages.includes(l)}
                  onChange={(on) => {
                    const languages = on ? LANGS.filter((x) => x === l || s.languages.includes(x)) : s.languages.filter((x) => x !== l);
                    set(languages.includes(s.defaultLanguage) ? { languages } : { languages, defaultLanguage: languages[0] });
                  }}
                  label={langLabel(l)}
                />
              ))}
            </div>
            <Field label={t('p7.loc.defaultLanguage')} hint={t('p7.loc.defaultLanguageHint')} className="mt-2 max-w-xs">
              <Select value={s.defaultLanguage} onChange={(v) => set({ defaultLanguage: v })} options={s.languages.map((l) => ({ value: l, label: langLabel(l) }))} />
            </Field>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('p7.loc.workingDays')}</legend>
            <p className="mb-2 text-xs text-ink-3">{t('p7.loc.workingDaysHint')}</p>
            <div className="flex flex-wrap gap-4" data-testid="p7-loc-working-days">
              {ISO_DAYS.map((d) => (
                <Checkbox key={d} checked={s.workingDays.includes(d)} onChange={(on) => set({ workingDays: on ? [...s.workingDays, d].sort() : s.workingDays.filter((x) => x !== d) })} label={dayLabel(d)} />
              ))}
            </div>
          </fieldset>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-ink-2" id="p7-privacy-label">
                {t('p7.loc.privacy')}
              </span>
              <Tabs size="sm" value={lang} onChange={setLang} items={LANGS.map((l) => ({ key: l, label: langLabel(l) }))} />
            </div>
            <Textarea aria-labelledby="p7-privacy-label" value={s.privacyText[lang] ?? ''} onChange={(e) => set({ privacyText: { [lang]: e.target.value } })} rows={4} maxLength={5000} data-testid="p7-loc-privacy" />
            <p className="mt-1 text-xs text-ink-3">{t('p7.loc.privacyHint')}</p>
          </div>
        </>
      )}
    </SettingsForm>
  );
}

export function PlanningTab() {
  return (
    <SettingsForm testId="p7-planning">
      {(s, set) => (
        <>
          <h3 className="text-[15px] font-semibold text-ink-1">{t('p7.plan.heading')}</h3>
          <Callout tone="info">{t('p7.plan.note')}</Callout>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label={t('p7.plan.daysAhead')} hint={t('p7.plan.daysAheadHint')}>
              <NumberInput value={s.planning.daysAhead} min={1} max={90} onChange={(v) => set({ planning: { daysAhead: v ?? 1 } })} />
            </Field>
            <Field label={t('p7.plan.lockTime')} hint={t('p7.plan.lockTimeHint')}>
              <Input type="time" value={s.planning.lockTime} onChange={(e) => set({ planning: { lockTime: e.target.value } })} data-testid="p7-plan-lock" />
            </Field>
            <Field label={t('p7.plan.sameDay')}>
              <Select value={s.planning.sameDayChange} onChange={(v) => set({ planning: { sameDayChange: v as OrgSettings['planning']['sameDayChange'] } })} options={SAME_DAY.map((k) => ({ value: k, label: t(`p7.plan.sameDay.${k}` as MessageKey) }))} data-testid="p7-plan-sameday" />
            </Field>
          </div>
          <IdPatternSection kind="employeeId" s={s} set={set} />
          <IdPatternSection kind="customerCode" s={s} set={set} />
          <IdPatternSection kind="beatCode" s={s} set={set} />
          <h3 className="pt-2 text-[15px] font-semibold text-ink-1">{t('p7.geo.heading')}</h3>
          <Field label={t('p7.geo.maxVertices')} hint={t('p7.geo.maxVerticesHint')} className="max-w-xs">
            <NumberInput value={s.geo.maxVertices} min={4} max={20000} step={100} onChange={(v) => set({ geo: { maxVertices: v ?? 4 } })} />
          </Field>
        </>
      )}
    </SettingsForm>
  );
}

type IdKind = 'employeeId' | 'customerCode' | 'beatCode';
const ID_TEXT: Record<IdKind, { heading: MessageKey; enabled: MessageKey; enabledHint: MessageKey }> = {
  employeeId: { heading: 'p7.idgen.heading', enabled: 'p7.idgen.enabled', enabledHint: 'p7.idgen.enabledHint' },
  customerCode: { heading: 'p7.idgen.customerHeading', enabled: 'p7.idgen.customerEnabled', enabledHint: 'p7.idgen.customerEnabledHint' },
  beatCode: { heading: 'p7.idgen.beatHeading', enabled: 'p7.idgen.beatEnabled', enabledHint: 'p7.idgen.beatEnabledHint' },
};
/** The organization's day: the example code shows the date tokens the server will use today. */
const todayIso = () => orgDayOf();
/**
 * One numbering setting (employee ID, customer code, beat code — §11.8.6 adds the beat code): on / off, pattern with
 * ready-made presets, prefix, counter reset, and a live example of the next code (UI review M16). For the employee
 * ID the server's actual next code is shown while the saved pattern is unchanged.
 */
const NEXT_CODE_KEY = { employeeId: 'employeeCode', customerCode: 'customerCode', beatCode: 'beatCode' } as const satisfies Record<IdKind, string>;

function IdPatternSection({ kind, s, set }: { kind: IdKind; s: OrgSettings; set: (p: OrgSettingsPatch) => void }) {
  const cfg = s[kind];
  const text = ID_TEXT[kind];
  const saved = useStudioCached('p7-settings', () => orgSettingsApi.get()).data?.[kind];
  const unchanged = Boolean(saved && saved.pattern === cfg.pattern && (saved.prefix ?? '') === (cfg.prefix ?? '') && saved.reset === cfg.reset);
  // §11.9.7 one read for all three kinds: the code the next employee / customer / beat gets (null when numbering is off).
  const next = useStudioCached('p7-next-codes', () => orgSettingsApi.nextCodes(), cfg.enabled && unchanged);
  const valid = idPatternValid(cfg.pattern);
  const example = valid ? formatIdPattern(cfg.pattern, cfg.prefix, 1, todayIso()).toUpperCase() : null;
  const serverNext = unchanged ? next.data?.[NEXT_CODE_KEY[kind]] : null;
  const patch = (p: Partial<OrgSettings[IdKind]>) => set({ [kind]: p } as OrgSettingsPatch);
  const presetOptions = [...new Set([...ID_PATTERN_PRESETS, cfg.pattern])].map((v) => ({ value: v, label: valid || v !== cfg.pattern ? `${v} → ${formatIdPattern(v, cfg.prefix, 1, todayIso()).toUpperCase()}` : v }));
  return (
    <section className="space-y-3 pt-2" data-testid={`p7-idgen-${kind}`}>
      <h3 className="text-[15px] font-semibold text-ink-1">{t(text.heading)}</h3>
      <Switch checked={cfg.enabled} onChange={(v) => patch({ enabled: v })} label={t(text.enabled)} description={t(text.enabledHint)} />
      <div className="grid gap-3 md:grid-cols-4">
        <Field label={t('p7.idgen.preset')}>
          <Select value={cfg.pattern} onChange={(v) => patch({ pattern: v })} options={presetOptions} data-testid={`p7-idgen-${kind}-preset`} />
        </Field>
        <Field label={t('p7.idgen.pattern')} hint={t('p7.idgen.patternHint')} error={valid ? undefined : t('p7.idgen.patternInvalid')}>
          <Input value={cfg.pattern} maxLength={64} onChange={(e) => patch({ pattern: e.target.value })} data-testid={kind === 'employeeId' ? 'p7-idgen-pattern' : `p7-idgen-${kind}-pattern`} />
        </Field>
        <Field label={t('p7.idgen.prefix')}>
          <Input value={cfg.prefix ?? ''} maxLength={16} onChange={(e) => patch({ prefix: e.target.value || null })} data-testid={`p7-idgen-${kind}-prefix`} />
        </Field>
        <Field label={t('p7.idgen.reset')}>
          <Select value={cfg.reset} onChange={(v) => patch({ reset: v as OrgSettings[IdKind]['reset'] })} options={ID_RESETS.map((k) => ({ value: k, label: t(`p7.idgen.reset.${k}` as MessageKey) }))} />
        </Field>
      </div>
      {example && (
        <p className="text-[13px] text-ink-2" data-testid={`p7-idgen-${kind}-preview`} aria-live="polite">
          {serverNext ? t('p7.idgen.next', { code: serverNext }) : t('p7.idgen.example', { code: example })}
        </p>
      )}
    </section>
  );
}

/* ---------------- calendars ---------------- */
const offLabel = (o: WeeklyOff) => `${o.weeks.length ? t('p7.cal.offWeeks', { day: dayLabel(o.weekday), weeks: o.weeks.join(', ') }) : dayLabel(o.weekday)}${o.halfDay ? ` (${t('p7.cal.half')})` : ''}`;

export function CalendarsTab() {
  const p = useP7();
  const cals = useStudioCached('p7-calendars', () => calendarsApi.list(), p.calendarView);
  const [editing, setEditing] = useState<Calendar | 'new' | null>(null);
  const [shift, setShift] = useState<{ cal: Calendar; shift: Shift | null } | null>(null);
  const [offs, setOffs] = useState<Calendar | null>(null);
  const [year, setYear] = useState(() => Number(orgDayOf().slice(0, 4)));
  if (!p.calendarView) return <Callout tone="warning">{t('p7.cal.denied')}</Callout>;
  if (cals.error && !cals.data) return <ErrorState error={cals.error} onRetry={cals.reload} />;
  if (!cals.data) return <LoadingState />;
  return (
    <div className="space-y-4" data-testid="p7-calendars">
      {!p.calendarManage && <ReadOnlyHint permission="org.calendar.manage" />}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink-1">{t('p7.cal.title')}</h2>
          {p.calendarManage && (
            <Button icon={Plus} onClick={() => setEditing('new')} data-testid="p7-cal-add">
              {t('p7.cal.add')}
            </Button>
          )}
        </div>
        {cals.data.length === 0 ? (
          <EmptyState compact title={t('p7.cal.empty')} />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {cals.data.map((c) => (
              <li key={c.id} className="rounded-xl border border-line p-3" data-testid={`p7-cal-${c.code}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarDays size={16} aria-hidden className="text-brand-700" />
                  <span className="font-semibold text-ink-1">{labelOf(c.labels, c.name)}</span>
                  <span className="font-mono text-xs text-ink-3">{c.code}</span>
                  {c.isDefault && (
                    <Badge tone="green" icon={<Star size={12} aria-hidden />}>
                      {t('p7.cal.default')}
                    </Badge>
                  )}
                  {!c.active && <Badge>{t('p7.inactive')}</Badge>}
                  {p.calendarManage && (
                    <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setEditing(c)} aria-label={t('p7.cal.editOf', { name: c.name })}>
                      {t('p7.edit')}
                    </Button>
                  )}
                </div>
                <ul className="mt-2 space-y-1 text-[13px] text-ink-2">
                  {c.shifts.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2">
                      <span>{t('p7.cal.shiftLine', { name: labelOf(s.labels, s.name), start: s.startTime, end: s.endTime, grace: s.graceMinutes, brk: s.breakMinutes })}</span>
                      {s.isDefault && <Badge tone="blue">{t('p7.cal.defaultShift')}</Badge>}
                      {!s.active && <Badge>{t('p7.inactive')}</Badge>}
                      {p.calendarManage && (
                        <Button size="xs" variant="ghost" onClick={() => setShift({ cal: c, shift: s })} aria-label={t('p7.cal.editShiftOf', { name: s.name })}>
                          {t('p7.edit')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-ink-3">{t('p7.cal.offs', { days: c.weeklyOffs.map(offLabel).join(', ') || t('p7.none') })}</p>
                <p className="text-xs text-ink-3">{t('p7.cal.people', { n: c.employeeOverrides })}</p>
                {p.calendarManage && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="xs" icon={Plus} onClick={() => setShift({ cal: c, shift: null })} data-testid={`p7-cal-${c.code}-add-shift`}>
                      {t('p7.cal.addShift')}
                    </Button>
                    <Button size="xs" onClick={() => setOffs(c)} data-testid={`p7-cal-${c.code}-offs`}>
                      {t('p7.cal.editOffs')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <HolidaysCard year={year} setYear={setYear} calendars={cals.data} canEdit={p.calendarManage} />
      {editing && <CalendarDialog cal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {shift && <ShiftDialog cal={shift.cal} shift={shift.shift} onClose={() => setShift(null)} />}
      {offs && <WeeklyOffsDialog cal={offs} onClose={() => setOffs(null)} />}
    </div>
  );
}

function CalendarDialog({ cal, onClose }: { cal: Calendar | null; onClose: () => void }) {
  const [code, setCode] = useState(cal?.code ?? '');
  const [name, setName] = useState(cal?.name ?? '');
  const [isDefault, setDefault] = useState(cal?.isDefault ?? false);
  const [active, setActive] = useState(cal?.active ?? true);
  const del = useDialog();
  const missing = [!code.trim() && t('p7.code'), !name.trim() && t('p7.name')].filter((x): x is string => Boolean(x));
  return (
    <>
      <ReasonDialog
        open={!del.isOpen}
        title={cal ? t('p7.cal.editOf', { name: cal.name }) : t('p7.cal.add')}
        confirmLabel={t('p7.save')}
        canConfirm={missing.length === 0}
        missing={missing}
        onClose={onClose}
        onConfirm={async (reason) => {
          if (cal) await calendarsApi.update(cal.id, { name, ...(isDefault && !cal.isDefault ? { isDefault: true as const } : {}), ...(active !== cal.active ? { active } : {}), version: cal.version, reason });
          else await calendarsApi.create({ code, name, isDefault, weeklyOffs: [{ weekday: 7, weeks: [], halfDay: false }], reason });
          invalidateStudio();
          toast.success(t('p7.saved'));
          onClose();
        }}
      >
        <div className="space-y-3" data-testid="p7-cal-dialog">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('p7.code')} required hint={cal ? undefined : t('p7.codeHint')}>
              <Input value={code} disabled={Boolean(cal)} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="p7-cal-code" />
            </Field>
            <Field label={t('p7.name')} required>
              <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="p7-cal-name" />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4">
            <Switch checked={isDefault} disabled={cal?.isDefault} onChange={setDefault} label={t('p7.cal.makeDefault')} />
            {cal && <Switch checked={active} disabled={cal.isDefault} onChange={setActive} label={t('p7.active')} />}
          </div>
          {!cal && <p className="text-xs text-ink-3">{t('p7.cal.newHint')}</p>}
          {cal && !cal.isDefault && (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => del.open(true)} data-testid="p7-cal-delete">
              {t('p7.cal.delete')}
            </Button>
          )}
        </div>
      </ReasonDialog>
      {cal && (
        <ReasonDialog
          open={del.isOpen}
          tone="danger"
          title={t('p7.cal.deleteOf', { name: cal.name })}
          description={t('p7.cal.deleteHint')}
          confirmLabel={t('p7.delete')}
          onClose={del.close}
          onConfirm={async (reason) => {
            await calendarsApi.remove(cal.id, { version: cal.version, reason });
            invalidateStudio();
            toast.success(t('p7.deleted'));
            onClose();
          }}
        />
      )}
    </>
  );
}

function ShiftDialog({ cal, shift, onClose }: { cal: Calendar; shift: Shift | null; onClose: () => void }) {
  const [code, setCode] = useState(shift?.code ?? '');
  const [name, setName] = useState(shift?.name ?? '');
  const [startTime, setStart] = useState(shift?.startTime ?? '09:30');
  const [endTime, setEnd] = useState(shift?.endTime ?? '18:30');
  const [grace, setGrace] = useState<number | null>(shift?.graceMinutes ?? 15);
  const [brk, setBrk] = useState<number | null>(shift?.breakMinutes ?? 60);
  const [isDefault, setDefault] = useState(shift?.isDefault ?? false);
  const [active, setActive] = useState(shift?.active ?? true);
  const del = useDialog();
  const missing = [!code.trim() && t('p7.code'), !name.trim() && t('p7.name'), startTime === endTime && t('p7.cal.endDiffers')].filter((x): x is string => Boolean(x));
  return (
    <>
      <ReasonDialog
        open={!del.isOpen}
        title={shift ? t('p7.cal.editShiftOf', { name: shift.name }) : t('p7.cal.addShiftTo', { name: cal.name })}
        confirmLabel={t('p7.save')}
        canConfirm={missing.length === 0}
        missing={missing}
        onClose={onClose}
        onConfirm={async (reason) => {
          const body = { name, startTime, endTime, graceMinutes: grace ?? 0, breakMinutes: brk ?? 0 };
          if (shift) await calendarsApi.updateShift(cal.id, shift.id, { ...body, ...(isDefault && !shift.isDefault ? { isDefault: true as const } : {}), ...(active !== shift.active ? { active } : {}), version: shift.version, reason });
          else await calendarsApi.addShift(cal.id, { code, ...body, isDefault, reason });
          invalidateStudio();
          toast.success(t('p7.saved'));
          onClose();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2" data-testid="p7-shift-dialog">
          <Field label={t('p7.code')} required>
            <Input value={code} disabled={Boolean(shift)} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="p7-shift-code" />
          </Field>
          <Field label={t('p7.name')} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="p7-shift-name" />
          </Field>
          <Field label={t('p7.cal.start')}>
            <Input type="time" value={startTime} onChange={(e) => setStart(e.target.value)} data-testid="p7-shift-start" />
          </Field>
          <Field label={t('p7.cal.end')} hint={endTime < startTime ? t('p7.cal.overnight') : undefined}>
            <Input type="time" value={endTime} onChange={(e) => setEnd(e.target.value)} data-testid="p7-shift-end" />
          </Field>
          <Field label={t('p7.cal.grace')}>
            <NumberInput value={grace} min={0} max={240} onChange={setGrace} unit={t('p7.min')} />
          </Field>
          <Field label={t('p7.cal.break')}>
            <NumberInput value={brk} min={0} max={480} onChange={setBrk} unit={t('p7.min')} />
          </Field>
          <Switch checked={isDefault} disabled={shift?.isDefault} onChange={setDefault} label={t('p7.cal.defaultShift')} />
          {shift && <Switch checked={active} disabled={shift.isDefault} onChange={setActive} label={t('p7.active')} />}
          {shift && !shift.isDefault && (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => del.open(true)} className="justify-self-start">
              {t('p7.cal.deleteShift')}
            </Button>
          )}
        </div>
      </ReasonDialog>
      {shift && (
        <ReasonDialog
          open={del.isOpen}
          tone="danger"
          title={t('p7.cal.deleteShiftOf', { name: shift.name })}
          confirmLabel={t('p7.delete')}
          onClose={del.close}
          onConfirm={async (reason) => {
            await calendarsApi.removeShift(cal.id, shift.id, { version: shift.version, reason });
            invalidateStudio();
            onClose();
          }}
        />
      )}
    </>
  );
}

const WEEK_PATTERNS = [
  { value: '', key: 'p7.cal.everyWeek' },
  { value: '2,4', key: 'p7.cal.weeks24' },
  { value: '1,3', key: 'p7.cal.weeks13' },
  { value: '1,3,5', key: 'p7.cal.weeks135' },
] as const;
function WeeklyOffsDialog({ cal, onClose }: { cal: Calendar; onClose: () => void }) {
  const [offs, setOffs] = useState<WeeklyOff[]>(cal.weeklyOffs);
  const patch = (d: number, p: Partial<WeeklyOff>) => setOffs((l) => l.map((x) => (x.weekday === d ? { ...x, ...p } : x)));
  return (
    <ReasonDialog
      open
      title={t('p7.cal.offsOf', { name: cal.name })}
      confirmLabel={t('p7.save')}
      onClose={onClose}
      onConfirm={async (reason) => {
        await calendarsApi.setWeeklyOffs(cal.id, { items: offs, version: cal.version, reason });
        invalidateStudio();
        toast.success(t('p7.saved'));
        onClose();
      }}
    >
      <p className="mb-2 text-xs text-ink-3">{t('p7.cal.weeklyOffsHint')}</p>
      <div className="space-y-1" data-testid="p7-offs-dialog">
        {ISO_DAYS.map((d) => {
          const o = offs.find((x) => x.weekday === d);
          return (
            <div key={d} className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-2 py-1.5">
              <Checkbox checked={Boolean(o)} onChange={(on) => setOffs((l) => (on ? [...l, { weekday: d, weeks: [], halfDay: false }] : l.filter((x) => x.weekday !== d)))} label={dayLabel(d)} />
              {o && (
                <>
                  <Select
                    selectSize="sm"
                    className="ml-auto w-44"
                    aria-label={t('p7.cal.whichWeeks', { day: dayLabel(d) })}
                    value={o.weeks.join(',')}
                    onChange={(v) => patch(d, { weeks: v ? v.split(',').map(Number) : [] })}
                    options={WEEK_PATTERNS.map((w) => ({ value: w.value, label: t(w.key) }))}
                    data-testid={`p7-offs-${d}-weeks`}
                  />
                  <Checkbox checked={o.halfDay} onChange={(v) => patch(d, { halfDay: v })} label={t('p7.cal.half')} />
                </>
              )}
            </div>
          );
        })}
      </div>
    </ReasonDialog>
  );
}

function HolidaysCard({ year, setYear, calendars, canEdit }: { year: number; setYear: (y: number) => void; calendars: Calendar[]; canEdit: boolean }) {
  const list = useStudioCached(`p7-holidays:${year}`, () => holidaysApi.list({ from: `${year}-01-01`, to: `${year}-12-31` }));
  const types = useMaster('holiday_type');
  const [editing, setEditing] = useState<Holiday | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const del = useDialog<Holiday>();
  const calName = new Map(calendars.map((c) => [c.id, c.name]));
  const cols: Column<Holiday>[] = [
    { key: 'date', header: t('p7.date'), cell: (h) => <span className="font-mono text-[13px]">{h.date}</span> },
    { key: 'name', header: t('p7.name'), cell: (h) => labelOf(h.labels, h.name) },
    { key: 'type', header: t('p7.hol.type'), cell: (h) => types.label(h.typeCode) },
    { key: 'optional', header: t('p7.hol.kind'), cell: (h) => (h.optional ? t('p7.hol.optional') : t('p7.hol.mandatory')), hideBelow: 'md' },
    { key: 'scope', header: t('p7.hol.scope'), cell: (h) => [h.calendarId ? calName.get(h.calendarId) : t('p7.hol.allCalendars'), h.territoryNodeName].filter(Boolean).join(' · '), hideBelow: 'md' },
    {
      key: 'actions',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      sortable: false,
      cell: (h) =>
        canEdit ? (
          <div className="flex gap-1">
            <Button size="xs" variant="ghost" onClick={() => setEditing(h)} aria-label={t('p7.hol.editOf', { name: h.name })}>
              {t('p7.edit')}
            </Button>
            <Button size="xs" variant="ghost" icon={Trash2} onClick={() => del.open(h)} aria-label={t('p7.hol.deleteOf', { name: h.name })} />
          </div>
        ) : null,
    },
  ];
  return (
    <Card data-testid="p7-holidays">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p7.hol.title')}</h2>
        <Select selectSize="sm" className="w-28" aria-label={t('p7.hol.year')} value={String(year)} onChange={(v) => setYear(Number(v))} options={[year - 1, year, year + 1].map(String)} />
        {canEdit && (
          <>
            <Button size="sm" icon={Upload} onClick={() => setImporting(true)} data-testid="p7-hol-import">
              {t('p7.hol.import')}
            </Button>
            <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing('new')} data-testid="p7-hol-add">
              {t('p7.hol.add')}
            </Button>
          </>
        )}
      </div>
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} compact /> : !list.data ? <LoadingState /> : list.data.length === 0 ? <EmptyState compact title={t('p7.hol.empty', { year })} /> : <DataTable rows={list.data} columns={cols} rowKey={(h) => h.id} pageSize={50} />}
      {editing && <HolidayDialog h={editing === 'new' ? null : editing} calendars={calendars} onClose={() => setEditing(null)} />}
      <Dialog open={importing} onClose={() => setImporting(false)} title={t('p7.hol.import')} size="xl">
        <ImportWizard kind="HOLIDAY" testId="p7-hol-importer" />
      </Dialog>
      <ReasonDialog
        open={del.isOpen}
        tone="danger"
        title={t('p7.hol.deleteOf', { name: del.item?.name ?? '' })}
        confirmLabel={t('p7.delete')}
        onClose={del.close}
        onConfirm={async (reason) => {
          await holidaysApi.remove(del.item!.id, { version: del.item!.version, reason });
          del.close();
          invalidateStudio();
          toast.success(t('p7.deleted'));
        }}
      />
    </Card>
  );
}

function HolidayDialog({ h, calendars, onClose }: { h: Holiday | null; calendars: Calendar[]; onClose: () => void }) {
  const [date, setDate] = useState(h?.date ?? '');
  const [name, setName] = useState(h?.name ?? '');
  const [typeCode, setType] = useState<string | null>(h?.typeCode ?? null);
  const [optional, setOptional] = useState(h?.optional ?? false);
  const [calendarId, setCal] = useState<string>(h?.calendarId ?? '');
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: h?.territoryNodeId ?? null, name: h?.territoryNodeName ?? null });
  const missing = [!date && t('p7.date'), !name.trim() && t('p7.name'), !typeCode && t('p7.hol.type')].filter((x): x is string => Boolean(x));
  return (
    <ReasonDialog
      open
      title={h ? t('p7.hol.editOf', { name: h.name }) : t('p7.hol.add')}
      confirmLabel={t('p7.save')}
      canConfirm={missing.length === 0}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const body = { date, name, typeCode: typeCode!, optional, calendarId: calendarId || null, territoryNodeId: node.id };
        if (h) await holidaysApi.update(h.id, { ...body, version: h.version, reason });
        else await holidaysApi.create({ ...body, reason });
        invalidateStudio();
        toast.success(t('p7.saved'));
        onClose();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2" data-testid="p7-hol-dialog">
        <Field label={t('p7.date')} required path="date">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="p7-hol-date" />
        </Field>
        <Field label={t('p7.name')} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="p7-hol-name" />
        </Field>
        <MasterSelect listKey="holiday_type" label={t('p7.hol.type')} required value={typeCode} onChange={setType} testId="p7-hol-type" />
        <Field label={t('p7.hol.calendar')}>
          <Select value={calendarId} onChange={setCal} options={calendars.map((c) => ({ value: c.id, label: c.name }))} placeholder={t('p7.hol.allCalendars')} />
        </Field>
        <div className="sm:col-span-2">
          <TerritorySelect label={t('p7.hol.territory')} value={node.id} name={node.name} onChange={(id, n) => setNode({ id, name: n })} />
        </div>
        <Checkbox checked={optional} onChange={setOptional} label={t('p7.hol.optional')} description={t('p7.hol.optionalHint')} />
      </div>
    </ReasonDialog>
  );
}

type ProfileDraft = Partial<Record<'name' | 'legalName' | 'address' | 'contactName' | 'contactEmail' | 'contactPhone' | 'taxId' | 'website', string>>;
/**
 * Organization profile (PHASE7_CONTRACT §11.4, `GET / PATCH /admin/org-profile`): name, legal name, address, contact,
 * tax ID (upper-cased, 4–30 of A–Z 0–9 / -) and website. Industry, time zone, default language (localisation tab) and
 * branding (Super Admin) are read-only here. Empty text clears a field; every save is versioned and carries a reason.
 */
export function OrgProfileTab() {
  const res = useStudioCached('p7-org-profile', () => orgProfileApi.get());
  const p = useP7();
  const [draft, setDraft] = useState<ProfileDraft>({});
  const save = useDialog();
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const o = res.data;
  const val = (k: keyof ProfileDraft) => draft[k] ?? o[k] ?? '';
  const set = (k: keyof ProfileDraft, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const dirty = Object.keys(draft).length > 0;
  const taxId = val('taxId').trim().toUpperCase();
  const errs: Partial<Record<keyof ProfileDraft, string>> = {
    ...(!val('name').trim() ? { name: t('common.required') } : {}),
    ...(taxId && !ORG_TAX_ID_RE.test(taxId) ? { taxId: t('p7.prof.taxIdHint') } : {}),
    ...(val('contactEmail').trim() && !/^\S+@\S+\.\S+$/.test(val('contactEmail').trim()) ? { contactEmail: t('p7.emp.emailHint') } : {}),
    ...(val('website').trim() && !/^https?:\/\/\S+$/i.test(val('website').trim()) ? { website: t('p7.prof.websiteHint') } : {}),
  };
  const text = (k: keyof ProfileDraft, label: string, extra: { hint?: string; required?: boolean; upper?: boolean; type?: string } = {}) => (
    <Field label={label} hint={extra.hint} required={extra.required} error={draft[k] !== undefined ? (errs[k] ?? null) : null}>
      <Input type={extra.type} value={val(k)} onChange={(e) => set(k, extra.upper ? e.target.value.toUpperCase() : e.target.value)} data-testid={`p7-prof-${k}`} />
    </Field>
  );
  const body = () => {
    const out: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(draft)) out[k] = k === 'name' ? v.trim() : v.trim() ? (k === 'taxId' ? v.trim().toUpperCase() : v.trim()) : null;
    return out;
  };
  return (
    <Card data-testid="p7-org-profile">
      {!p.settingsManage && <ReadOnlyHint permission="org.profile.manage" />}
      <fieldset disabled={!p.settingsManage} className="min-w-0 space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('p7.prof.orgCode')}>
            <Input value={o.orgCode} readOnly disabled />
          </Field>
          {text('name', t('p7.prof.name'), { required: true })}
          {text('legalName', t('p7.prof.legalName'))}
          {text('taxId', t('p7.prof.taxId'), { hint: t('p7.prof.taxIdHint'), upper: true })}
          {text('website', t('p7.prof.website'), { hint: t('p7.prof.websiteHint') })}
          {text('contactName', t('p7.prof.contactName'))}
          {text('contactEmail', t('p7.prof.contactEmail'), { type: 'email' })}
          {text('contactPhone', t('p7.prof.contactPhone'))}
        </div>
        <Field label={t('p7.prof.address')}>
          <Textarea value={val('address')} onChange={(e) => set('address', e.target.value)} rows={3} maxLength={500} data-testid="p7-prof-address" />
        </Field>
      </fieldset>
      <dl className="mt-4 grid gap-3 border-t border-line pt-3 text-sm md:grid-cols-3" data-testid="p7-prof-readonly">
        {[
          [t('p7.prof.industry'), o.industry ?? '—'],
          [t('p7.prof.country'), o.country],
          [t('p7.loc.timezone'), o.timezone],
          [t('p7.loc.defaultLanguage'), langLabel(o.defaultLanguage)],
          [t('p7.prof.appName'), o.branding.appName ?? '—'],
          [t('p7.status'), o.status],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs font-medium text-ink-3">{k}</dt>
            <dd className="mt-0.5 text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-ink-3">{t('p7.prof.readOnlyHint')}</p>
      {p.settingsManage && (
        <div className="mt-4 flex items-center justify-end gap-2 border-t border-line pt-3">
          {dirty && <span className="mr-auto text-xs text-amber-800">{t('p7.unsaved')}</span>}
          <Button variant="ghost" disabled={!dirty} onClick={() => setDraft({})}>
            {t('p7.discard')}
          </Button>
          <Button variant="primary" icon={Save} disabled={!dirty || Object.keys(errs).length > 0} onClick={() => save.open(true)} data-testid="p7-org-profile-save">
            {t('p7.save')}
          </Button>
        </div>
      )}
      <ReasonDialog
        open={save.isOpen}
        title={t('p7.prof.saveTitle')}
        confirmLabel={t('p7.save')}
        onClose={save.close}
        onConfirm={async (reason) => {
          await orgProfileApi.update({ ...(body() as OrgProfilePatch), version: o.version, reason });
          save.close();
          setDraft({});
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      />
    </Card>
  );
}
