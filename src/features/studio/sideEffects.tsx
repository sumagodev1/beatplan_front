/**
 * Workflow side effects (§11.8, UI review H5): one small form per type instead of raw JSON, behind a thin adapter
 * that mirrors the backend's strict per-type config schemas (contracts/bootstrap.ts `WorkflowSideEffect`):
 * - notify      { to: OWNER | ACTOR | MANAGER, template: <template key> }
 * - createTask  { title (1–200), assignTo: OWNER | ACTOR | MANAGER, dueInHours?: 1–8760 }
 * - startSla    { hours: 1–8760 }
 * - webhook     { endpointId: <registered endpoint id> } — no raw URLs (the endpoint registry comes with
 *               integrations, Phase 12; until then the server refuses it with WEBHOOK_NOT_AVAILABLE).
 * Recipients are roles relative to the record, never user ids. Raw JSON stays available under "Advanced".
 * Aligned with the generated `components['schemas']['WorkflowSideEffect']` (backend 3335ef9, §11.8.3): the type
 * check below fails to compile when the server's shapes drift from `SIDE_EFFECT_SHAPES`.
 */
import { useId, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Callout, Field, IconButton, Input, NumberInput, Select, Textarea } from '@/components/ui';
import { usePerms } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { notifyAdminApi } from '@/features/fieldwork/api';
import { SIDE_EFFECT_TYPES } from './schemas';
import type { components } from '@/api/generated/schema';

type ServerSideEffect = components['schemas']['WorkflowSideEffect'];
type ServerKeys<T extends SideEffectType> = keyof Extract<ServerSideEffect, { type: T }>['config'];
/** Compile-time drift check: every type and config key the server knows is in SIDE_EFFECT_SHAPES and back. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _typesMatch: Same<ServerSideEffect['type'], SideEffectType> = true;
const _keysMatch: { [T in SideEffectType]: Same<ServerKeys<T>, (typeof SIDE_EFFECT_KEYS)[T][number]> } = { notify: true, createTask: true, startSla: true, webhook: true };
void _typesMatch;
void _keysMatch;

export type SideEffectType = (typeof SIDE_EFFECT_TYPES)[number];
export type SideEffectConfig = Record<string, unknown>;
export const AUDIENCES = ['OWNER', 'ACTOR', 'MANAGER'] as const;
export type Audience = (typeof AUDIENCES)[number];
const TEMPLATE_RE = /^[a-z][a-z0-9_.]{1,79}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOURS = { min: 1, max: 8760 };

/** Keys each type accepts (the server's schemas are strict: anything else is refused). */
const SIDE_EFFECT_KEYS = {
  notify: ['to', 'template'],
  createTask: ['title', 'assignTo', 'dueInHours'],
  startSla: ['hours'],
  webhook: ['endpointId'],
} as const;
export const SIDE_EFFECT_SHAPES: Record<SideEffectType, readonly string[]> = SIDE_EFFECT_KEYS;
/** The server refuses webhooks at save (WEBHOOK_NOT_AVAILABLE) until the endpoint registry (Phase 12). */
export const webhooksAvailable = () => webhookEndpoints().length > 0;

/**
 * Notification templates a side effect can use: the template keys of GET /admin/notifications/templates (PHASE9 §11.2;
 * read with notify.template.manage or notify.channel.manage). Without that access the picker keeps the saved key only.
 */
export function useTemplateKeys(): { keys: string[]; readable: boolean; loading: boolean } {
  const perms = usePerms();
  const readable = perms.has('notify.template.manage') || perms.has('notify.channel.manage');
  const res = useAsync(readable ? () => notifyAdminApi.templates() : null, [readable]);
  const keys = useMemo(() => [...new Set((res.data ?? []).map((x) => x.templateKey))].sort(), [res.data]);
  return { keys, readable, loading: readable && !res.data && !res.error };
}

/** Registered webhook endpoints of the organization: none until the integrations registry (Phase 12). */
export function webhookEndpoints(): { id: string; label: string }[] {
  return [];
}

export function defaultConfig(type: SideEffectType): SideEffectConfig {
  switch (type) {
    case 'notify':
      return { to: 'OWNER', template: '' };
    case 'createTask':
      return { title: '', assignTo: 'OWNER' };
    case 'startSla':
      return { hours: 24 };
    case 'webhook':
      return { endpointId: '' };
  }
}

const intIn = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= HOURS.min && v <= HOURS.max;

/** What is wrong with a side effect, as message keys (empty = fine). Mirrors the server's schema. */
export function sideEffectProblems(type: SideEffectType, c: SideEffectConfig): MessageKey[] {
  const out: MessageKey[] = [];
  const extra = Object.keys(c).filter((k) => !SIDE_EFFECT_SHAPES[type].includes(k));
  if (extra.length) out.push('se.err.extra');
  const audience = (v: unknown) => AUDIENCES.includes(v as Audience);
  if (type === 'notify') {
    if (!audience(c.to)) out.push('se.err.to');
    if (typeof c.template !== 'string' || !TEMPLATE_RE.test(c.template)) out.push('se.err.template');
  } else if (type === 'createTask') {
    if (typeof c.title !== 'string' || !c.title.trim() || c.title.trim().length > 200) out.push('se.err.title');
    if (!audience(c.assignTo)) out.push('se.err.assignTo');
    if (c.dueInHours !== undefined && !intIn(c.dueInHours)) out.push('se.err.hours');
  } else if (type === 'startSla') {
    if (!intIn(c.hours)) out.push('se.err.hours');
  } else if (type === 'webhook') {
    if (!webhooksAvailable()) out.push('se.err.webhookUnavailable');
    else if (typeof c.endpointId !== 'string' || !UUID_RE.test(c.endpointId)) out.push('se.err.endpoint');
  }
  return out;
}

/** One line for lists and the publish preview ("Notify the owner (approval.requested)"). */
export function sideEffectSummary(type: SideEffectType, c: SideEffectConfig): string {
  const who = (v: unknown) => (AUDIENCES.includes(v as Audience) ? t(`se.aud.${v as Audience}` as MessageKey) : '—');
  switch (type) {
    case 'notify':
      return t('se.sum.notify', { to: who(c.to), template: String(c.template ?? '—') });
    case 'createTask':
      return t('se.sum.createTask', { title: String(c.title || '—'), to: who(c.assignTo) });
    case 'startSla':
      return t('se.sum.startSla', { h: String(c.hours ?? '—') });
    case 'webhook':
      return t('se.sum.webhook');
  }
}

/** `testIdPrefix`: one editor list per prefix on screen (transition side effects `wb-effect`, state entry / exit actions). */
export function SideEffectEditor({
  index,
  type,
  config,
  onChange,
  onRemove,
  testIdPrefix = 'wb-effect',
}: {
  index: number;
  type: SideEffectType;
  config: SideEffectConfig;
  onChange: (e: { type: SideEffectType; config: SideEffectConfig }) => void;
  onRemove: () => void;
  testIdPrefix?: string;
}) {
  const n = index + 1;
  const [advanced, setAdvanced] = useState(false);
  const [raw, setRaw] = useState(() => JSON.stringify(config, null, 2));
  const [bad, setBad] = useState(false);
  const id = useId();
  const set = (patch: SideEffectConfig) => {
    const next = { ...config, ...patch };
    for (const [k, v] of Object.entries(next)) if (v === undefined || (typeof v === 'number' && !Number.isFinite(v))) delete next[k];
    setRaw(JSON.stringify(next, null, 2));
    onChange({ type, config: next });
  };
  const problems = sideEffectProblems(type, config);
  const audienceOpts = AUDIENCES.map((a) => ({ value: a, label: t(`se.aud.${a}` as MessageKey) }));
  const endpoints = webhookEndpoints();
  const tpl = useTemplateKeys();
  const templates = [...tpl.keys, ...(typeof config.template === 'string' && config.template && !tpl.keys.includes(config.template) ? [config.template] : [])];
  return (
    <div className="space-y-2 rounded border border-line p-2" data-testid={`${testIdPrefix}-${index}`}>
      <div className="flex items-center gap-2">
        <Select
          value={type}
          onChange={(v) => {
            const next = defaultConfig(v as SideEffectType);
            setRaw(JSON.stringify(next, null, 2));
            onChange({ type: v as SideEffectType, config: next });
          }}
          options={SIDE_EFFECT_TYPES.map((x) =>
            x === 'webhook' && !webhooksAvailable() ? { value: x, label: t('se.webhookSoon'), disabled: type !== 'webhook' } : { value: x, label: t(`wb.effect.${x}` as MessageKey) },
          )}
          aria-label={t('wb.effectType', { n })}
          data-testid={`${testIdPrefix}-${index}-type`}
        />
        <IconButton icon={Trash2} size="sm" label={t('wb.removeEffect', { n })} onClick={onRemove} />
      </div>
      {!advanced && (
        <div className="grid gap-2 sm:grid-cols-2">
          {type === 'notify' && (
            <>
              <Field label={t('se.to')}>
                <Select value={String(config.to ?? '')} onChange={(v) => set({ to: v })} options={audienceOpts} data-testid={`${testIdPrefix}-${index}-to`} />
              </Field>
              <Field label={t('se.template')} hint={tpl.readable ? t('se.templateHint') : t('se.templateNoAccess')}>
                <Select
                  value={String(config.template ?? '')}
                  onChange={(v) => set({ template: v })}
                  placeholder="—"
                  options={templates.map((k) => ({ value: k, label: t(`se.tpl.${k}` as MessageKey) === `se.tpl.${k}` ? k : t(`se.tpl.${k}` as MessageKey) }))}
                  data-testid={`${testIdPrefix}-${index}-template`}
                />
              </Field>
            </>
          )}
          {type === 'createTask' && (
            <>
              <Field label={t('se.title')} className="sm:col-span-2" required>
                <Input value={String(config.title ?? '')} maxLength={200} onChange={(e) => set({ title: e.target.value })} data-testid={`${testIdPrefix}-${index}-title`} />
              </Field>
              <Field label={t('se.assignTo')}>
                <Select value={String(config.assignTo ?? '')} onChange={(v) => set({ assignTo: v })} options={audienceOpts} data-testid={`${testIdPrefix}-${index}-assign`} />
              </Field>
              <Field label={t('se.dueIn')} hint={t('se.optional')}>
                <NumberInput
                  value={typeof config.dueInHours === 'number' ? config.dueInHours : null}
                  min={HOURS.min}
                  max={HOURS.max}
                  unit="h"
                  onChange={(v) => set({ dueInHours: v === null || v === undefined ? undefined : Math.trunc(v) })}
                  aria-label={t('se.dueIn')}
                />
              </Field>
            </>
          )}
          {type === 'startSla' && (
            <Field label={t('se.hours')} hint={t('se.hoursHint')}>
              <NumberInput
                value={typeof config.hours === 'number' ? config.hours : null}
                min={HOURS.min}
                max={HOURS.max}
                unit="h"
                onChange={(v) => set({ hours: v === null || v === undefined ? undefined : Math.trunc(v) })}
                aria-label={t('se.hours')}
                data-testid={`${testIdPrefix}-${index}-hours`}
              />
            </Field>
          )}
          {type === 'webhook' &&
            (endpoints.length ? (
              <Field label={t('se.endpoint')}>
                <Select value={String(config.endpointId ?? '')} onChange={(v) => set({ endpointId: v })} placeholder="—" options={endpoints.map((e) => ({ value: e.id, label: e.label }))} />
              </Field>
            ) : (
              <div className="sm:col-span-2">
                <Callout tone="info">{t('se.noEndpoints')}</Callout>
              </div>
            ))}
        </div>
      )}
      {advanced && (
        <div>
          <label htmlFor={id} className="mb-1 block text-xs text-ink-3">
            {t('wb.effectConfig', { n })}
          </label>
          <Textarea
            id={id}
            rows={3}
            value={raw}
            className="font-mono text-xs"
            invalid={bad}
            onChange={(e) => {
              setRaw(e.target.value);
              try {
                const v = JSON.parse(e.target.value || '{}') as unknown;
                if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('object');
                setBad(false);
                onChange({ type, config: v as SideEffectConfig });
              } catch {
                setBad(true);
              }
            }}
            data-testid={`${testIdPrefix}-${index}-raw`}
          />
          {bad && <p className="text-xs text-red-700">{t('wb.effectBad')}</p>}
        </div>
      )}
      {problems.length > 0 && (
        <ul className="list-disc pl-4 text-xs text-amber-800" data-testid={`${testIdPrefix}-${index}-problems`}>
          {problems.map((p) => (
            <li key={p}>{t(p)}</li>
          ))}
        </ul>
      )}
      <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setAdvanced((a) => !a)} data-testid={`${testIdPrefix}-${index}-advanced`}>
        {advanced ? t('se.simple') : t('se.advanced')}
      </button>
    </div>
  );
}
