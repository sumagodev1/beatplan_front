/**
 * Phase 11 W6: /org/settings/dashboards — §3.4. The dashboards of the organization (who gets which, in which order) and,
 * for the chosen one, its name, on / off, and its cards: order, on / off, size, where shown, own name, settings and
 * extra permissions; add a card of the catalogue, take one away; back to the server's default.
 *
 * - Everything is saved in one step with a reason; `version` keeps two people from overwriting each other (409: the
 *   dialog says so and offers to load the newer one, never silently).
 * - Names of cards, settings and dashboards come from the server in three languages; how many cards fit
 *   (`maxWidgets`), which settings a card has and their limits come from the server too.
 * - A card needs its permissions and module anyway; an organization can only make it stricter. A card whose data the
 *   server does not have yet can't be added and says so.
 * - Leaving with unsaved changes asks first. Order by buttons (keyboard and mouse the same).
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, LayoutDashboard, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { formatList, getLocale, hasMessage, t, tn, type MessageKey } from '@/i18n';
import { cn } from '@/lib/utils';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, Checkbox, EmptyState, Field, IconButton, Input, MultiSelect, PageHeader, Select, ServerFieldErrors, Switch } from '@/components/ui';
import { ApiError } from '@/api';
import { pickLabel, platformErrorView } from '@/features/platform/errors';
import { ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { rbacApi } from '@/features/rbac/api';
import { masterOptionsApi } from '@/features/studio/api';
import { permissionLabel, permissionOptions, PermissionPicker, type PermOption } from '@/features/studio/PermissionPicker';
import { LabelsFields, labelsDraft } from '@/features/studio/ui';
import { useUnsavedGuard } from '@/features/studio/unsaved';
import { dashboardsApi } from '../dashboards/api';
import { DASHBOARD_SURFACES, WIDGET_SIZES, type CatalogueEntry, type ConfigField, type DashboardSurface, type DashboardTemplate, type DashboardTemplateList, type OptionKey, type WidgetSize } from '../dashboards/types';
import { kpiDefinitionsApi } from './api';
import { addable, alertsOf, bodyOf, draftOf, forEverybody, isChanged, missingOf, newCard, type CardDraft, type Draft } from './dashboardModel';

type Api = Pick<typeof dashboardsApi, 'list' | 'templates' | 'template' | 'updateTemplate' | 'resetTemplate'>;
const nameOf = (labels: unknown, fallback: string) => pickLabel(labels as Record<string, string> | undefined, getLocale(), fallback);
const word = (key: string, fallback: string) => (hasMessage(key) ? t(key as MessageKey) : fallback);

export default function DashboardSettings({ api = dashboardsApi }: { api?: Api }) {
  const [search, setSearch] = useSearchParams();
  const list = useAsync(() => api.templates(), []);
  const perms = usePerms();
  const mayPerms = perms.has('role.record.view');
  const catalogue = useAsync(mayPerms ? () => rbacApi.catalogue() : null, [mayPerms]);
  const permOptions = useMemo(() => permissionOptions([], catalogue.data), [catalogue.data]);
  const asked = search.get('key');
  const key = list.data?.some((x) => x.key === asked) ? asked! : (list.data?.[0]?.key ?? null);
  return (
    <>
      <PageHeader icon={LayoutDashboard} title={t('insights.nav.dashboards')} description={t('insights.dash.subtitle')} breadcrumbs={[{ label: t('insights.kpi.breadSettings'), to: '/org/settings' }, { label: t('insights.nav.dashboards') }]} />
      {list.loading && !list.data ? (
        <LoadingState />
      ) : list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data?.length ? (
        <EmptyState title={t('insights.dash.none')} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <TemplateList list={list.data} chosen={key} onChoose={(k) => setSearch({ key: k })} permOptions={permOptions} />
          {key && <Template key={key} templateKey={key} api={api} permOptions={permOptions} mayPerms={mayPerms} onSaved={list.reload} />}
        </div>
      )}
    </>
  );
}

/** Who gets a dashboard, in words: a permission, how far it reaches, a role made from a template. */
function whoWords(m: DashboardTemplate['match'], options: PermOption[]): string {
  const parts = [
    ...(m.permission ? [t('insights.dash.who.permission', { name: permissionLabel(m.permission, options) })] : []),
    ...(m.scopes?.length ? [t('insights.dash.who.scope', { list: formatList(m.scopes.map((s) => word(`rbac.scope.${s}`, s))) })] : []),
    ...(m.limitedDepth ? [t('insights.dash.who.depth')] : []),
    ...(m.roleTemplateKeys?.length ? [t('insights.dash.who.role', { list: formatList(m.roleTemplateKeys.map((k) => word(`rbac.template.${k}`, k))) })] : []),
  ];
  return parts.length ? parts.join(' · ') : t('insights.dash.who.everybody');
}

function TemplateList({ list, chosen, onChoose, permOptions }: { list: DashboardTemplateList; chosen: string | null; onChoose: (k: string) => void; permOptions: PermOption[] }) {
  return (
    <nav aria-label={t('insights.dash.list')}>
      <p className="mb-2 text-xs text-ink-2">{t('insights.dash.listHint')}</p>
      <ol className="space-y-2" data-testid="dash-templates">
        {[...list]
          .sort((a, b) => a.priority - b.priority)
          .map((x) => (
            <li key={x.key}>
              <button
                type="button"
                aria-current={x.key === chosen ? 'true' : undefined}
                onClick={() => onChoose(x.key)}
                data-testid={`dash-template-${x.key}`}
                className={cn('block w-full space-y-1 rounded-xl border p-3 text-left hover:bg-mint focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none', x.key === chosen ? 'border-brand bg-mint' : 'border-line')}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink-1">{nameOf(x.labels, x.key)}</span>
                  {!x.active && <Badge tone="amber">{t('insights.dash.off')}</Badge>}
                  {x.changed && <Badge tone="blue">{t('insights.dash.changed')}</Badge>}
                </span>
                <span className="block text-xs text-ink-2">{whoWords(x.match, permOptions)}</span>
                <span className="block text-xs text-ink-3">{tn('insights.dash.cards', x.widgetCount)}</span>
              </button>
            </li>
          ))}
      </ol>
    </nav>
  );
}

function Template({ templateKey, api, permOptions, mayPerms, onSaved }: { templateKey: string; api: Api; permOptions: PermOption[]; mayPerms: boolean; onSaved: () => void }) {
  const got = useAsync(() => api.template(templateKey), [templateKey]);
  const [saved, setSaved] = useState<DashboardTemplate | null>(null);
  const d = saved && (!got.data || saved.version >= got.data.version) ? saved : got.data;
  if (got.loading && !d) return <LoadingState />;
  if (got.error && !d) return <ErrorState error={got.error} onRetry={got.reload} />;
  if (!d) return null;
  return (
    <Editor
      key={d.version}
      d={d}
      api={api}
      permOptions={permOptions}
      mayPerms={mayPerms}
      reload={() => {
        setSaved(null);
        got.reload();
      }}
      onSaved={(x) => {
        setSaved(x);
        onSaved();
      }}
    />
  );
}

let made = 0;
function Editor({ d, api, permOptions, mayPerms, onSaved, reload }: { d: DashboardTemplate; api: Api; permOptions: PermOption[]; mayPerms: boolean; onSaved: (d: DashboardTemplate) => void; reload: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(d));
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'SAVE' | 'RESET'>(null);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  const navigate = useNavigate();
  const kpis = useAsync(() => kpiDefinitionsApi.list(), []);
  // the dashboards I have myself: only those can be looked at with my own data
  const own = useAsync(() => api.list(), []);
  const types = useAsync(() => masterOptionsApi.values('target_type'), []);
  const changed = isChanged(draft, d);
  const guard = useUnsavedGuard(changed);
  const missing = missingOf(draft, d.catalogue);
  const name = nameOf(d.labels, d.key);
  const fallback = forEverybody(d);
  const entry = (w: string) => d.catalogue.find((e) => e.widget === w);
  const setCards = (cards: CardDraft[]) => setDraft({ ...draft, cards });
  const setCard = (key: string, x: Partial<CardDraft>) => setCards(draft.cards.map((c) => (c.key === key ? { ...c, ...x } : c)));
  const kpiName = (code: string) => nameOf(kpis.data?.find((k) => k.code === code)?.labels, code);
  const kpiOptions = [...(kpis.data ?? [])]
    .filter((k) => k.active)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((k) => ({ value: k.code, label: nameOf(k.labels, k.code) }));
  // the server counts the cards as they were sent; its message stays at its card when cards are moved, and goes with a
  // card that is removed
  const [sent, setSent] = useState<string[]>([]);
  const said = problem instanceof ApiError && problem.code === 'VALIDATION_FAILED' ? platformErrorView(problem).fields : undefined;
  const fields = said && fieldsNow(said, sent, draft.cards);
  const full = draft.cards.length >= d.maxWidgets;
  const failed = (e: unknown) => {
    setProblem(e);
    throw e;
  };
  const conflict = problem instanceof ApiError && problem.code === 'CONFLICT';
  return (
    <section aria-label={name} className="min-w-0 space-y-4" data-testid="dash-editor">
      {guard}
      <ServerFieldErrors messages={fields}>
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-ink-1">{name}</h2>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" icon={RotateCcw} disabled={!d.changed && !changed} onClick={() => setDialog('RESET')} data-testid="dash-reset">
                {t('insights.dash.reset')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={Save}
                disabled={!changed}
                data-testid="dash-save"
                onClick={() => {
                  setTried(true);
                  setProblem(null);
                  if (!missing.size) setDialog('SAVE');
                }}
              >
                {t('st.save')}
              </Button>
            </div>
          </div>
          {tried && missing.size > 0 && (
            <p role="alert" className="text-sm text-red-700" data-testid="dash-incomplete">
              {t('insights.dash.incomplete')}
            </p>
          )}
          {conflict && (
            <Callout tone="warning" title={t('insights.dash.conflict')}>
              <p>{t('insights.dash.conflictHint')}</p>
              <Button size="sm" variant="secondary" className="mt-2" onClick={reload} data-testid="dash-reload">
                {t('insights.dash.loadNewer')}
              </Button>
            </Callout>
          )}
          {fields && Object.keys(fields).length > 0 && (
            <Callout tone="danger" title={t('insights.dash.refused')}>
              <ul className="list-disc pl-4" data-testid="dash-refused">
                {Object.entries(fields).map(([path, text]) => {
                  const at = /^widgets\.(\d+)/.exec(path);
                  const c = at ? draft.cards[Number(at[1])] : undefined;
                  return <li key={path}>{c ? `${cardName(c, entry(c.widget))}: ${text}` : text}</li>;
                })}
              </ul>
            </Callout>
          )}
          <LabelsFields label={t('insights.dash.name')} value={draft.labels} maxLength={80} error={tried && missing.has('labels') ? t('err.field.REQUIRED') : null} onChange={(labels) => setDraft({ ...draft, labels })} testId="dash-name" />
          <Switch checked={draft.active} disabled={fallback} onChange={(active) => setDraft({ ...draft, active })} label={t('insights.dash.active')} description={t(fallback ? 'insights.dash.activeFallback' : 'insights.dash.activeHint')} />
          <p className="text-xs text-ink-2">{whoWords(d.match, permOptions)}</p>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink-1">{t('insights.dash.cardsOf', { n: String(draft.cards.length), max: String(d.maxWidgets) })}</h3>
        </div>
        {draft.cards.length === 0 ? (
          <EmptyState compact title={t('insights.dash.noCards')} description={t('insights.dash.noCardsHint')} />
        ) : (
          <ol className="space-y-2" data-testid="dash-cards">
            {draft.cards.map((c, i) => (
              <li key={c.key}>
                <CardRow
                  c={c}
                  e={entry(c.widget)}
                  index={i}
                  count={draft.cards.length}
                  open={open === c.key}
                  onToggle={() => setOpen(open === c.key ? null : c.key)}
                  onChange={(x) => setCard(c.key, x)}
                  onMove={(by) => {
                    const next = [...draft.cards];
                    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
                    setCards(next);
                  }}
                  onRemove={() => setCards(draft.cards.filter((z) => z.key !== c.key))}
                  missing={tried ? missing : new Set()}
                  kpi={{ options: kpiOptions, name: kpiName, error: kpis.error, reload: kpis.reload }}
                  typeName={(code) => {
                    // the list holds the types in use only: once it is there, a code outside it is one that was switched off
                    const one = types.data?.values.find((v) => v.code === code);
                    return types.data && !one ? t('insights.dash.typeUnused') : nameOf(one?.labels, code);
                  }}
                  optionKeys={d.optionKeys}
                  permOptions={permOptions}
                  mayPerms={mayPerms}
                />
              </li>
            ))}
          </ol>
        )}
        <Field label={t('insights.dash.add')} hint={full ? t('insights.dash.full', { max: String(d.maxWidgets) }) : t('insights.dash.addHint')} className="max-w-md">
          <Select
            value=""
            disabled={full}
            placeholder={t('insights.builder.choose')}
            onChange={(w) => {
              const e = entry(w);
              if (!e) return;
              const c = newCard(e, `new-${++made}`);
              setCards([...draft.cards, c]);
              setOpen(c.key);
            }}
            options={d.catalogue.map((e) => ({ value: e.widget, label: addable(e) ? nameOf(e.labels, e.widget) : t('insights.dash.notYet', { name: nameOf(e.labels, e.widget) }), disabled: !addable(e) }))}
            data-testid="dash-add"
          />
        </Field>
      </ServerFieldErrors>
      <ReasonDialog
        open={dialog === 'SAVE'}
        title={t('insights.dash.saveTitle', { name })}
        description={t('insights.dash.saveHint')}
        confirmLabel={t('st.save')}
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          setSent(draft.cards.map((c) => c.key));
          const x = await api.updateTemplate(d.key, { version: d.version, reason, ...bodyOf(draft) }).catch(failed);
          setDialog(null);
          toast.success(t('insights.dash.saved', { name: nameOf(x.labels, x.key) }));
          onSaved(x);
        }}
        onAlreadySaved={() => {
          setDialog(null);
          reload();
        }}
      />
      <ReasonDialog
        open={dialog === 'RESET'}
        title={t('insights.dash.resetTitle', { name })}
        description={t('insights.dash.resetHint')}
        confirmLabel={t('insights.dash.reset')}
        tone="danger"
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const x = await api.resetTemplate(d.key, { version: d.version, reason }).catch(failed);
          setDialog(null);
          toast.success(t('insights.dash.resetDone', { name: nameOf(x.labels, x.key) }));
          onSaved(x);
        }}
        onAlreadySaved={() => {
          setDialog(null);
          reload();
        }}
      />
      {!changed && own.data && (
        <p className="text-xs text-ink-2">
          {own.data.some((x) => x.key === d.key) ? (
            <>
              {t('insights.dash.lookHint')}{' '}
              <Button size="xs" variant="ghost" onClick={() => void navigate(`/org?board=${encodeURIComponent(d.key)}`)} data-testid="dash-look">
                {t('insights.dash.look')}
              </Button>
            </>
          ) : (
            t('insights.dash.lookNot')
          )}
        </p>
      )}
    </section>
  );
}

/** Messages by the place of a card when it was sent → by its place now. */
function fieldsNow(fields: Record<string, string>, sent: readonly string[], cards: readonly CardDraft[]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([path, text]) => {
      const at = /^widgets\.(\d+)(.*)$/.exec(path);
      const key = at ? sent[Number(at[1])] : undefined;
      if (!at || key === undefined) return [[path, text]];
      const now = cards.findIndex((c) => c.key === key);
      return now < 0 ? [] : [[`widgets.${now}${at[2]}`, text]];
    }),
  );
}

const cardName = (c: CardDraft, e: CatalogueEntry | undefined) => (c.labels?.en.trim() ? nameOf(c.labels, c.widget) : nameOf(e?.labels, c.widget));

interface Kpis {
  options: { value: string; label: string }[];
  name: (code: string) => string;
  error: unknown;
  reload: () => void;
}
interface CardRowProps {
  c: CardDraft;
  e: CatalogueEntry | undefined;
  index: number;
  count: number;
  open: boolean;
  onToggle: () => void;
  onChange: (x: Partial<CardDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  missing: ReadonlySet<string>;
  kpi: Kpis;
  typeName: (code: string) => string;
  optionKeys: DashboardTemplate['optionKeys'];
  permOptions: PermOption[];
  mayPerms: boolean;
}
function CardRow({ c, e, index, count, open, onToggle, onChange, onMove, onRemove, missing, kpi, typeName, optionKeys, permOptions, mayPerms }: CardRowProps) {
  const name = cardName(c, e);
  const setConfig = (key: string, v: unknown) => onChange({ config: { ...c.config, [key]: v } });
  const need = [...(e?.requires ?? []), ...(e?.anyOf ?? [])].map((k) => permissionLabel(k, permOptions));
  return (
    <Card className={cn('p-3', !c.enabled && 'opacity-80')}>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={name}>
        <Button size="sm" variant="ghost" icon={open ? ChevronDown : ChevronRight} aria-expanded={open} onClick={onToggle} className="min-w-0 flex-1 justify-start" data-testid={`dash-card-${index}`}>
          <span className="truncate font-medium">{name}</span>
        </Button>
        {!c.enabled && <Badge tone="amber">{t('insights.dash.off')}</Badge>}
        {e && !addable(e) && <Badge>{t('insights.dash.waits')}</Badge>}
        <Switch size="sm" checked={c.enabled} onChange={(enabled) => onChange({ enabled })} aria-label={t('insights.dash.showCard', { name })} />
        <IconButton size="sm" icon={ArrowUp} label={t('insights.builder.moveUp', { name })} disabled={index === 0} onClick={() => onMove(-1)} />
        <IconButton size="sm" icon={ArrowDown} label={t('insights.builder.moveDown', { name })} disabled={index === count - 1} onClick={() => onMove(1)} />
        <IconButton size="sm" icon={Trash2} label={t('insights.builder.removeNamed', { name })} onClick={onRemove} />
      </div>
      {open && (
        <div className="mt-3 space-y-4 border-t border-line pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('insights.dash.size')} path={`widgets.${index}.size`}>
              <Select value={c.size} onChange={(v) => onChange({ size: v as WidgetSize })} options={WIDGET_SIZES.map((s) => ({ value: s, label: t(`insights.dash.size.${s}`) }))} />
            </Field>
            <Field label={t('insights.dash.surface')} path={`widgets.${index}.surface`}>
              <Select value={c.surface} onChange={(v) => onChange({ surface: v as DashboardSurface })} options={DASHBOARD_SURFACES.map((s) => ({ value: s, label: t(`insights.dash.surface.${s}`) }))} />
            </Field>
          </div>
          {(e?.fields ?? []).map((f) => (
            <ConfigInput key={f.key} f={f} value={c.config[f.key]} onChange={(v) => setConfig(f.key, v)} path={`widgets.${index}.config.${f.key}`} problem={missing.has(`${c.key}.${f.key}`)} kpi={kpi} typeName={typeName} optionKeys={optionKeys} permOptions={permOptions} />
          ))}
          <div className="space-y-2">
            <Switch size="sm" checked={c.labels !== null} onChange={(own) => onChange({ labels: own ? labelsDraft() : null })} label={t('insights.dash.ownName')} />
            {c.labels && <LabelsFields testId="dash-card-name" shown={labelsDraft(e?.labels as never)} label={t('insights.dash.cardName')} value={c.labels} maxLength={80} error={missing.has(`${c.key}.labels`) ? t('err.field.REQUIRED') : null} onChange={(labels) => onChange({ labels })} />}
          </div>
          {need.length > 0 && <p className="text-xs text-ink-2">{t(e?.anyOf?.length ? 'insights.dash.needsAny' : 'insights.dash.needs', { list: formatList(need) })}</p>}
          {mayPerms ? (
            <PermissionPicker value={c.extraPermissions} onChange={(extraPermissions) => onChange({ extraPermissions })} options={permOptions} legend={t('insights.dash.extra')} hint={t('insights.dash.extraHint')} />
          ) : (
            <p className="text-xs text-ink-3">{t('insights.dash.extraClosed')}</p>
          )}
        </div>
      )}
    </Card>
  );
}

interface ConfigInputProps {
  f: ConfigField;
  value: unknown;
  onChange: (v: unknown) => void;
  path: string;
  problem: boolean;
  kpi: Kpis;
  typeName: (code: string) => string;
  optionKeys: DashboardTemplate['optionKeys'];
  permOptions: PermOption[];
}
/** Settings whose options are the organization's types of target (server: TARGET_TYPE_FIELDS). */
const TARGET_TYPE_FIELDS: ReadonlySet<string> = new Set(['targetType', 'type', 'types']);
/** A type that was switched off stays readable on the card that has it, and can be taken away. */
const optionsOf = (f: ConfigField, chosen: readonly string[]) => [...(f.options ?? []), ...(TARGET_TYPE_FIELDS.has(f.key) ? chosen.filter((x) => !f.options?.includes(x)) : [])];
/** Words of a coded choice: periods, order, structure, steps; target types come from the organization's list. */
const choiceText = (f: ConfigField, v: string, typeName: (c: string) => string) => (f.key === 'period' ? word(`insights.period.${v}`, v) : TARGET_TYPE_FIELDS.has(f.key) ? typeName(v) : word(`insights.dash.opt.${f.key}.${v}`, v));
const kindText = (k: string) => (hasMessage(`p8.exc.kind.${k}`) ? t(`p8.exc.kind.${k}` as MessageKey) : word(`p8.replan.trigger.${k}`, k));

function ConfigInput({ f, value, onChange, path, problem, kpi, typeName, optionKeys, permOptions }: ConfigInputProps) {
  const label = nameOf(f.labels, f.key);
  const strings = Array.isArray(value) ? (value as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  const limits = f.max !== undefined ? t('insights.dash.limits', { min: String(f.min ?? 1), max: String(f.max) }) : undefined;
  const error = problem ? (limits ?? t('err.field.REQUIRED')) : null;
  if ((f.type === 'KPI' || f.type === 'KPIS') && kpi.error)
    return (
      <p role="alert" className="text-xs text-red-700">
        {label}: {t('insights.filter.error')}{' '}
        <Button size="xs" variant="ghost" onClick={kpi.reload}>
          {t('common.retry')}
        </Button>
      </p>
    );
  // a figure that was switched off stays readable on the card that has it
  const withOwn = (codes: string[]) => [...kpi.options, ...codes.filter((x) => !kpi.options.some((o) => o.value === x)).map((x) => ({ value: x, label: kpi.name(x) }))];
  switch (f.type) {
    case 'KPI':
      return (
        <Field label={label} path={path} error={error}>
          <Select value={typeof value === 'string' ? value : ''} onChange={onChange} options={withOwn(typeof value === 'string' && value ? [value] : [])} placeholder={t('insights.builder.choose')} />
        </Field>
      );
    case 'KPIS':
      return (
        <Field label={label} hint={limits} path={[path, `${path}.0`, `${path}.1`, `${path}.2`, `${path}.3`, `${path}.4`, `${path}.5`, `${path}.6`, `${path}.7`]} error={error}>
          <MultiSelect options={withOwn(strings)} value={strings} onChange={onChange} placeholder={t('insights.builder.choose')} maxChips={8} />
        </Field>
      );
    case 'INT':
      return (
        <Field label={label} hint={limits} path={path} error={error} className="max-w-48">
          <Input type="number" min={f.min} max={f.max} value={typeof value === 'number' ? String(value) : ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
        </Field>
      );
    case 'CHOICE': {
      const none = (f.default ?? null) === null;
      return (
        <Field label={label} path={path} error={error} className="max-w-xs">
          <Select
            value={typeof value === 'string' ? value : ''}
            onChange={(v) => onChange(v || null)}
            options={[...(none ? [{ value: '', label: word(`insights.dash.none.${f.key}`, t('insights.dash.noChoice')) }] : []), ...optionsOf(f, typeof value === 'string' && value ? [value] : []).map((o) => ({ value: o, label: choiceText(f, o, typeName) }))]}
          />
        </Field>
      );
    }
    case 'ALERTS': {
      const on = alertsOf(value);
      return (
        <CheckList legend={label} error={error} path={path}>
          {(f.options ?? []).map((k) => {
            const x = on.find((a) => a.alert === k);
            return (
              <li key={k} className="flex flex-wrap items-center gap-3">
                <Checkbox checked={Boolean(x)} onChange={() => onChange(x ? on.filter((a) => a.alert !== k) : [...on, { alert: k, windowDays: 1 }])} label={word(`insights.dash.alert.${k}`, k)} description={needOf(optionKeys.alerts, k, permOptions)} />
                {x && x.windowDays !== undefined && (
                  <label className="flex items-center gap-2 text-xs text-ink-2">
                    {t('insights.dash.daysBack')}
                    <Select selectSize="sm" value={String(x.windowDays)} onChange={(n) => onChange(on.map((a) => (a.alert === k ? { ...a, windowDays: Number(n) } : a)))} options={Array.from({ length: (f.max ?? 7) - (f.min ?? 1) + 1 }, (_, i) => String((f.min ?? 1) + i))} className="w-16" />
                  </label>
                )}
              </li>
            );
          })}
        </CheckList>
      );
    }
    default: {
      // COUNTS and KINDS: some of a list, in the list's order
      const options = optionsOf(f, strings);
      const types = TARGET_TYPE_FIELDS.has(f.key);
      return (
        <CheckList legend={label} hint={f.min !== 0 ? undefined : t(types && !options.length ? 'insights.dash.noTargetType' : 'insights.dash.noKinds')} error={error} path={path}>
          {options.map((k) => (
            <li key={k}>
              <Checkbox
                checked={strings.includes(k)}
                onChange={() => onChange(options.filter((o) => (o === k ? !strings.includes(k) : strings.includes(o))))}
                label={types ? typeName(k) : f.type === 'COUNTS' ? word(`insights.dash.count.${k}`, k) : kindText(k)}
                description={f.type === 'COUNTS' ? needOf(optionKeys.counts, k, permOptions) : undefined}
              />
            </li>
          ))}
        </CheckList>
      );
    }
  }
}
const needOf = (keys: readonly OptionKey[], k: string, options: PermOption[]) => {
  const x = keys.find((o) => o.key === k);
  return x ? t('insights.dash.needs', { list: permissionLabel(x.requires, options) }) : undefined;
};
function CheckList({ legend, hint, error, path, children }: { legend: string; hint?: string; error: string | null; path: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1 text-[13px] font-medium text-ink-2">{legend}</legend>
      {hint && <p className="mb-1 text-xs text-ink-3">{hint}</p>}
      <ul className="space-y-1">{children}</ul>
      <Field path={path} error={error}>
        <span />
      </Field>
    </fieldset>
  );
}
