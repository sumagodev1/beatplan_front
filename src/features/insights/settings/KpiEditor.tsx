/**
 * Phase 11 §3.4 / §13.B3a: edit a KPI (or add an own one) in simple words — the figures it counts with a weight, when
 * it is good, its order and state, and from which day the change applies (today, a later day, or the past again with
 * a reason). Only the changed fields are sent; a planned change is replaced only after the person says so. With a
 * change planned, the form starts from today's rule and a change of the counting sends formula, direction and
 * thresholds together, so what the form shows is what is saved (review of e427812, MUST 4).
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Plus, Trash2 } from 'lucide-react';
import { t } from '@/i18n';
import { Button, Callout, Drawer, Field, Input, NumberInput, Radio, Select, Switch, Textarea, type SelectOption } from '@/components/ui';
import { confirm } from '@/store/toast';
import { kpiDefinitionsApi } from './api';
import type { KpiDefinition, MeasureCatalogue } from './schemas';
import {
  createBodyOf,
  definitionChanges,
  draftOf,
  formulaWords,
  draftProblems,
  plannedChange,
  restateMonths,
  ruleOfRow,
  standardFormulaOf,
  thresholdWords,
  updateBodyOf,
  type KpiDraft,
  type KpiPlanned,
  type KpiRule,
  type Part,
} from './kpiModel';
import { issueText, kpiSaveProblem, type KpiNames, type KpiSaveProblem } from './kpiErrors';
import { KpiPreviewSlot } from './KpiPreviewSlot';

const DYN = /^(field|outcome):/;
const UNITS = ['COUNT', 'CURRENCY', 'PERCENT', 'DURATION', 'DISTANCE'] as const;
const EDIT_KINDS = ['SUM', 'RATIO', 'COMPOSITE'] as const;

export interface KpiEditorProps {
  row: KpiDefinition | null;
  rows: KpiDefinition[];
  catalogue: MeasureCatalogue | undefined;
  names: KpiNames;
  today: string;
  onClose: () => void;
  onSaved: (row: KpiDefinition, created: boolean) => void;
  onReload: () => void;
  /** Today's rule and the planned changes (from the versions); required for a KPI with a planned change. */
  rules?: { inForce: KpiRule; planned: KpiPlanned[] };
}

export function KpiEditor({ row, rows, catalogue, names, today, onClose, onSaved, onReload, rules }: KpiEditorProps) {
  const isNew = row === null;
  const base = rules?.inForce ?? (row ? ruleOfRow(row) : null);
  const [d, setD] = useState<KpiDraft>(() => draftOf(row, today, base));
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [problem, setProblem] = useState<KpiSaveProblem | null>(null);
  const set = (patch: Partial<KpiDraft>) => setD((x) => ({ ...x, ...patch }));
  const target = (base?.formula ?? row?.formula)?.kind === 'TARGET';
  const fixed = !!row?.standard;
  const one = row ? plannedChange(row, today) : null;
  const planned: KpiPlanned[] = rules?.planned.length ? rules.planned : one && row ? [{ ...one, rule: ruleOfRow(row) }] : [];
  const ctx = { base: base ?? undefined, planned: planned.length > 0 };
  const changes = row ? definitionChanges(row, d, ctx.base) : { any: true };
  const body = row ? updateBodyOf(row, d, false, ctx) : null;
  const problems = draftProblems(d, isNew, names);
  const suffix = row?.unit === 'PERCENT' ? t('insights.kpi.percentSuffix') : '';
  const ruleText = (r: KpiRule) => ({ how: formulaWords(r.formula, row?.unit ?? d.unit, names.measure, names.kpi), limits: thresholdWords(r.thresholds, r.direction, suffix) });
  const maxParts = catalogue?.limits.maxParts ?? 10;
  const restarted = !!row && !row.formula && !!standardFormulaOf(row.code);
  const name = row ? names.kpi(row.code) : '';

  const measureOptions = useMemo(() => {
    const out: (SelectOption & { dyn: boolean })[] = [];
    for (const m of catalogue?.measures ?? []) {
      const label = names.measure(m.key);
      out.push({ value: m.key, label: m.available ? label : t('insights.kpi.moduleOffSuffix', { name: label }), dyn: false });
    }
    for (const m of catalogue?.dynamic ?? [])
      out.push({ value: m.key, label: t(m.source === 'FIELD' ? 'insights.kpi.group.field' : 'insights.kpi.group.outcome', { name: names.measure(m.key) }), dyn: true });
    return out;
  }, [catalogue, names]);
  const kpiOptions = useMemo(
    () =>
      rows
        .filter((k) => k.code !== row?.code && k.unit === 'PERCENT' && k.formula?.kind === 'RATIO')
        .map((k) => ({ value: k.code, label: k.active ? names.kpi(k.code) : t('insights.kpi.offSuffix', { name: names.kpi(k.code) }), disabled: !k.active })),
    [rows, row, names],
  );

  const save = async (replaceScheduled = false) => {
    if (busy) return;
    setChecked(true);
    if (problems.length) return;
    setBusy(true);
    setProblem(null);
    try {
      if (isNew) {
        onSaved(await kpiDefinitionsApi.create(createBodyOf(d)), true);
      } else {
        const b = updateBodyOf(row, d, replaceScheduled, ctx);
        if (!b) return;
        onSaved(await kpiDefinitionsApi.update(row.code, b), false);
      }
    } catch (e) {
      const p = kpiSaveProblem(e, names);
      // Saved by the first attempt: the app says so and loads the list again (src/api/saveEvents); nothing to send again.
      if (p.kind === 'ALREADY_SAVED') return onClose();
      if (p.kind === 'SCHEDULED' && !replaceScheduled) {
        setBusy(false);
        const ok = await confirm({
          title: t('insights.kpi.scheduled.title'),
          message: t('insights.kpi.scheduled.body', { version: p.version, date: names.date(p.from) }),
          confirmLabel: t('insights.kpi.scheduled.replace'),
          tone: 'danger',
        });
        if (ok) await save(true);
        return;
      }
      setProblem(p);
    } finally {
      setBusy(false);
    }
  };
  const takeBack = async () => {
    if (!row || !planned.length) return;
    if (
      !(await confirm({
        title: planned.length > 1 ? t('insights.kpi.planned.takeBackTitleMany', { n: planned.length }) : t('insights.kpi.planned.takeBackTitle', { date: names.date(planned[0].from) }),
        message: t('insights.kpi.planned.takeBackBody'),
        confirmLabel: t(planned.length > 1 ? 'insights.kpi.planned.takeBackMany' : 'insights.kpi.planned.takeBack'),
        tone: 'danger',
      }))
    )
      return;
    setBusy(true);
    setProblem(null);
    try {
      onSaved(await kpiDefinitionsApi.update(row.code, { version: row.version, replaceScheduled: true }), false);
    } catch (e) {
      const p = kpiSaveProblem(e, names);
      if (p.kind === 'ALREADY_SAVED') return onClose();
      setProblem(p);
    } finally {
      setBusy(false);
    }
  };

  const partsEditor = (field: 'numerator' | 'denominator' | 'components', label: string) => {
    const parts = d[field];
    const mix = field === 'components';
    const update = (i: number, patch: Partial<Part>) => set({ [field]: parts.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
    const total = parts.reduce((a, p) => a + (p.weight ?? 0), 0);
    return (
      <fieldset className="space-y-2" data-testid={`kpi-parts-${field}`}>
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{label}</legend>
        {parts.map((p, i) => {
          const lockedKey = fixed && !mix && !DYN.test(p.key);
          const options = mix ? kpiOptions : fixed && !mix ? measureOptions.filter((o) => o.dyn) : measureOptions;
          const shown = options.some((o) => o.value === p.key) || !p.key ? options : [...options, { value: p.key, label: mix ? names.kpi(p.key) : names.measure(p.key) }];
          const partLabel = p.key ? (mix ? names.kpi(p.key) : names.measure(p.key)) : t('insights.kpi.measure');
          return (
            <div key={i} className="flex flex-wrap items-end gap-2" data-testid={`kpi-part-${field}-${i}`}>
              <Field label={i === 0 ? t('insights.kpi.measure') : undefined} className="min-w-48 flex-1">
                <Select
                  value={p.key}
                  disabled={lockedKey}
                  aria-label={t('insights.kpi.measure')}
                  placeholder={mix ? t('insights.kpi.pickKpi') : t('insights.kpi.pickMeasure')}
                  options={shown}
                  invalid={checked && !p.key}
                  onChange={(v) => update(i, { key: v })}
                />
              </Field>
              <Field label={i === 0 ? (mix ? t('insights.kpi.share') : t('insights.kpi.weight')) : undefined} className="w-32">
                <NumberInput
                  value={p.weight}
                  step={mix ? 1 : 0.5}
                  aria-label={mix ? t('insights.kpi.share') : t('insights.kpi.weight')}
                  invalid={checked && p.weight === null}
                  onChange={(v) => update(i, { weight: v })}
                />
              </Field>
              {!fixed || mix ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  aria-label={t('insights.kpi.removePart', { name: partLabel })}
                  disabled={parts.length <= 1}
                  onClick={() => set({ [field]: parts.filter((_, j) => j !== i) })}
                />
              ) : null}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
          {(!fixed || mix) && (
            <Button size="xs" icon={Plus} disabled={parts.length >= maxParts} onClick={() => set({ [field]: [...parts, { key: '', weight: mix ? 0 : 1 }] })} data-testid={`kpi-add-${field}`}>
              {t('insights.kpi.addPart')}
            </Button>
          )}
          {parts.length >= maxParts && <span>{t('insights.kpi.partsMax', { max: maxParts })}</span>}
          {mix ? <span data-testid="kpi-mix-total">{t('insights.kpi.mixTotal', { n: total })}</span> : <span>{t('insights.kpi.weightHint')}</span>}
        </div>
      </fieldset>
    );
  };

  const nothing = row !== null && body === null;
  const months = restateMonths(today);
  return (
    <Drawer
      open
      width="lg"
      onClose={busy ? () => undefined : onClose}
      title={isNew ? t('insights.kpi.newTitle') : t('insights.kpi.editOf', { name })}
      description={row ? row.code : undefined}
      footer={
        <>
          {nothing && <span className="mr-auto text-xs text-ink-3">{t('insights.kpi.nothingChanged')}</span>}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={nothing} onClick={() => void save()} data-testid="kpi-save">
            {t('insights.kpi.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-5" data-testid="kpi-editor">
        {problem?.kind === 'STALE' && (
          <Callout
            tone="warning"
            icon={AlertTriangle}
            action={
              <Button size="xs" onClick={onReload} data-testid="kpi-reload">
                {t('insights.kpi.conflict.reload')}
              </Button>
            }
          >
            {t('insights.kpi.conflict.version')}
          </Callout>
        )}
        {problem?.kind === 'UNKNOWN' && (
          <Callout
            tone="warning"
            icon={AlertTriangle}
            title={t('err.RESULT_UNKNOWN.title')}
            action={
              <Button size="xs" onClick={onReload} data-testid="kpi-reload">
                {t('err.RESULT_UNKNOWN.reload')}
              </Button>
            }
          >
            <span data-testid="kpi-unknown">{t('err.RESULT_UNKNOWN')}</span>
          </Callout>
        )}
        {problem?.kind === 'MESSAGE' && (
          <Callout tone="danger" icon={AlertTriangle}>
            <span data-testid="kpi-problem">{problem.text}</span>
          </Callout>
        )}
        {problem?.kind === 'ISSUES' && (
          <Callout tone="danger" icon={AlertTriangle} title={t('insights.kpi.issues')}>
            <ul className="list-disc pl-4" data-testid="kpi-issues">
              {problem.issues.map((i, n) => (
                <li key={n}>{issueText(i, names)}</li>
              ))}
            </ul>
          </Callout>
        )}
        {checked && problems.length > 0 && (
          <Callout tone="warning" title={t('insights.kpi.issues')}>
            <span data-testid="kpi-missing">{problems.join(', ')}</span>
          </Callout>
        )}
        {planned.length > 0 && (
          <Callout
            tone="info"
            icon={CalendarClock}
            title={
              planned.length > 1
                ? t('insights.kpi.planned.titleMany', { n: planned.length, date: names.date(planned[0].from) })
                : t('insights.kpi.planned.title', { date: names.date(planned[0].from) })
            }
            action={
              <Button size="xs" variant="danger" onClick={() => void takeBack()} disabled={busy} data-testid="kpi-take-back">
                {t(planned.length > 1 ? 'insights.kpi.planned.takeBackMany' : 'insights.kpi.planned.takeBack')}
              </Button>
            }
          >
            <ul className="space-y-1" data-testid="kpi-planned">
              {base && <li data-testid="kpi-planned-today">{t('insights.kpi.planned.today', ruleText(base))}</li>}
              {planned.map((p) => (
                <li key={p.version} data-testid={`kpi-planned-${p.version}`}>
                  {t('insights.kpi.planned.item', { date: names.date(p.from), version: p.version, ...ruleText(p.rule) })}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs">{t('insights.kpi.planned.editsToday')}</p>
          </Callout>
        )}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-ink-1">{t('insights.kpi.sec.name')}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('insights.kpi.f.name')} required>
              <Input value={d.labels.en} maxLength={80} invalid={checked && !d.labels.en.trim()} onChange={(e) => set({ labels: { ...d.labels, en: e.target.value } })} data-testid="kpi-name-en" />
            </Field>
            <Field label={t('insights.kpi.f.nameHi')}>
              <Input value={d.labels.hi} maxLength={80} lang="hi" onChange={(e) => set({ labels: { ...d.labels, hi: e.target.value } })} />
            </Field>
            <Field label={t('insights.kpi.f.nameMr')}>
              <Input value={d.labels.mr} maxLength={80} lang="mr" onChange={(e) => set({ labels: { ...d.labels, mr: e.target.value } })} />
            </Field>
          </div>
          {isNew && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('insights.kpi.f.code')} required hint={t('insights.kpi.f.codeHint')}>
                <Input
                  value={d.code}
                  maxLength={60}
                  className="font-mono"
                  invalid={checked && problems.includes(t('insights.kpi.f.code'))}
                  onChange={(e) => set({ code: e.target.value.toLowerCase() })}
                  data-testid="kpi-code"
                />
              </Field>
              <Field label={t('insights.kpi.f.unit')}>
                <Select
                  value={d.unit}
                  options={UNITS.map((u) => ({ value: u, label: t(`insights.kpi.unit.${u}`) }))}
                  onChange={(v) => set({ unit: v, kind: v === 'PERCENT' && d.kind === 'SUM' ? 'RATIO' : v !== 'PERCENT' && d.kind === 'COMPOSITE' ? 'SUM' : d.kind })}
                  data-testid="kpi-unit"
                />
              </Field>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-ink-1">{t('insights.kpi.sec.how')}</h3>
          {target ? (
            <p className="text-[13px] text-ink-2">
              {formulaWords(base?.formula ?? row?.formula ?? null, row?.unit ?? d.unit, names.measure, names.kpi)}
              <span className="mt-1 block text-xs text-ink-3">{t('insights.kpi.targetFixed')}</span>
            </p>
          ) : (
            <>
              {restarted && <Callout tone="info">{t('insights.kpi.restartStandard')}</Callout>}
              {fixed ? (
                <p className="text-xs text-ink-3">{t('insights.kpi.kindFixed')}</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('insights.kpi.f.kind')}>
                  {EDIT_KINDS.filter((k) => (k === 'COMPOSITE' ? d.unit === 'PERCENT' : k === 'SUM' ? d.unit !== 'PERCENT' : true)).map((k) => (
                    <Radio
                      key={k}
                      name="kpi-kind"
                      checked={d.kind === k}
                      onChange={() => set({ kind: k, components: k === 'COMPOSITE' && !d.components.length ? [{ key: '', weight: 100 }] : d.components })}
                      label={t(`insights.kpi.kind.${k}`)}
                      description={t(`insights.kpi.kind.${k}.hint`)}
                    />
                  ))}
                </div>
              )}
              {d.kind === 'COMPOSITE' ? (
                partsEditor('components', t('insights.kpi.mix'))
              ) : (
                <>
                  {partsEditor('numerator', t('insights.kpi.top'))}
                  {d.kind !== 'SUM' && partsEditor('denominator', t('insights.kpi.bottom'))}
                </>
              )}
            </>
          )}
          <KpiPreviewSlot code={row?.code ?? null} />
        </section>

        <section className="space-y-3" data-testid="kpi-judge">
          <h3 className="text-sm font-semibold text-ink-1">{t('insights.kpi.sec.judge')}</h3>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('insights.kpi.col.direction')}>
            {(['UP', 'DOWN', 'NONE'] as const).map((x) => (
              <Radio key={x} name="kpi-direction" checked={d.direction === x} onChange={() => set({ direction: x })} label={t(`insights.kpi.direction.${x}`)} />
            ))}
          </div>
          {d.direction !== 'NONE' && (
            <>
              <Switch checked={d.thresholdsOn} onChange={(v) => set({ thresholdsOn: v })} label={t('insights.kpi.thresholdsOn')} />
              {d.thresholdsOn && (
                <div className="grid gap-3 sm:grid-cols-2" data-testid="kpi-thresholds">
                  <Field label={d.direction === 'UP' ? t('insights.kpi.good') : t('insights.kpi.goodDown')}>
                    <NumberInput
                      value={d.good}
                      unit={d.unit === 'PERCENT' ? t('insights.kpi.percentSuffix').trim() : undefined}
                      invalid={checked && d.good === null}
                      onChange={(v) => set({ good: v })}
                      aria-label={d.direction === 'UP' ? t('insights.kpi.good') : t('insights.kpi.goodDown')}
                    />
                  </Field>
                  <Field label={d.direction === 'UP' ? t('insights.kpi.warn') : t('insights.kpi.warnDown')} hint={t('insights.kpi.belowLow')}>
                    <NumberInput
                      value={d.warn}
                      unit={d.unit === 'PERCENT' ? t('insights.kpi.percentSuffix').trim() : undefined}
                      invalid={checked && d.warn === null}
                      onChange={(v) => set({ warn: v })}
                      aria-label={d.direction === 'UP' ? t('insights.kpi.warn') : t('insights.kpi.warnDown')}
                    />
                  </Field>
                </div>
              )}
            </>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-ink-1">{t('insights.kpi.sec.show')}</h3>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <Field label={t('insights.kpi.f.order')}>
              <NumberInput value={d.sortOrder} min={0} max={100000} onChange={(v) => set({ sortOrder: v })} aria-label={t('insights.kpi.f.order')} />
            </Field>
            <Switch checked={d.active} onChange={(v) => set({ active: v })} label={t('insights.kpi.f.active')} description={t('insights.kpi.f.activeHint')} />
          </div>
        </section>

        {!target && (
          <section className="space-y-3" data-testid="kpi-when">
            <h3 className="text-sm font-semibold text-ink-1">{t('insights.kpi.sec.when')}</h3>
            {!changes.any && d.when !== 'RESTATE' && <p className="text-xs text-ink-3">{t('insights.kpi.when.nothing')}</p>}
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('insights.kpi.sec.when')}>
              {(['TODAY', 'LATER', ...(isNew ? [] : ['RESTATE' as const])] as const).map((w) => (
                <Radio
                  key={w}
                  name="kpi-when"
                  checked={d.when === w}
                  disabled={w === 'LATER' && !changes.any}
                  onChange={() => set({ when: w })}
                  label={t(`insights.kpi.when.${w}`)}
                  description={t(`insights.kpi.when.${w}.hint`)}
                />
              ))}
            </div>
            {d.when === 'LATER' && (
              <Field label={t('insights.kpi.f.laterDay')} required>
                <Input type="date" value={d.laterDay} min={today} invalid={checked && !d.laterDay} onChange={(e) => set({ laterDay: e.target.value })} data-testid="kpi-later-day" />
              </Field>
            )}
            {d.when === 'RESTATE' && (
              <>
                <Field label={t('insights.kpi.restateMonth')} required>
                  <Select value={d.restateMonth} options={months.map((m) => ({ value: m, label: names.date(m) }))} onChange={(v) => set({ restateMonth: v })} data-testid="kpi-restate-month" />
                </Field>
                <Callout tone="warning" icon={AlertTriangle} title={t('insights.kpi.restateWarn.title', { month: names.date(d.restateMonth) })}>
                  <span data-testid="kpi-restate-warning">{t('insights.kpi.restateWarn.body', { month: names.date(d.restateMonth) })}</span>
                </Callout>
              </>
            )}
          </section>
        )}

        <Field label={d.when === 'RESTATE' ? t('insights.kpi.f.reasonRequired') : t('insights.kpi.f.reason')} required={d.when === 'RESTATE'}>
          <Textarea
            value={d.reason}
            maxLength={500}
            rows={2}
            invalid={checked && d.when === 'RESTATE' && !d.reason.trim()}
            onChange={(e) => set({ reason: e.target.value })}
            data-testid="kpi-reason"
          />
        </Field>
      </div>
    </Drawer>
  );
}
