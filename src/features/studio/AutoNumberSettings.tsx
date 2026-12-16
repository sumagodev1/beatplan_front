/**
 * Entity settings → automatic numbering (PHASE6_CONTRACT §11.9.3, S01-542): the field that holds the number (only
 * eligible fields can be picked; the others say why not), an optional prefix, the pattern with clickable tokens and a
 * live sample, and when the running number starts again. Checks mirror the server (rules.ts `autoNumberIssues`); the
 * server's save errors (INVALID_AUTO_NUMBER_PATTERN / RESET_NEEDS_PERIOD / NOT_AUTO_NUMBERABLE) use the same texts.
 */
import { useMemo, useRef } from 'react';
import { Hash } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Callout, Checkbox, Field, Input, Select } from '@/components/ui';
import { issueText } from '@/features/forms/SchemaDesigner';
import type { FormSchema, SchemaIssue } from '@/features/forms/engine';
import { orgDayOf } from '@/lib/time';
import { fieldLabel } from './display';
import { AUTO_NUMBER_PREFIX_RE, autoNumberBlocker, autoNumberIssues, formatAutoNumber } from './rules';
import { AUTO_NUMBER_RESETS, type AutoNumber } from './schemas';

const TOKENS: { token: string; label: MessageKey }[] = [
  { token: '{PREFIX}', label: 'an.token.PREFIX' },
  { token: '{YYYY}', label: 'an.token.YYYY' },
  { token: '{YY}', label: 'an.token.YY' },
  { token: '{MM}', label: 'an.token.MM' },
  { token: '{DD}', label: 'an.token.DD' },
  { token: '{SEQ}', label: 'an.token.SEQ' },
  { token: '{SEQ:5}', label: 'an.token.SEQ5' },
];

/** A sensible first setting: the first eligible field, `{PREFIX}-{YYYY}-{SEQ:5}` restarting yearly, prefix from the entity name. */
export function defaultAutoNumber(schema: FormSchema, name: string): AutoNumber | null {
  const f = schema.fields.find((x) => !autoNumberBlocker(x));
  if (!f) return null;
  // First letter + the following consonants ("Asset" → AST, "Work order" → WRK).
  const w = name.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const prefix = (w.slice(0, 1) + w.slice(1).replace(/[AEIOU]/g, '').replace(/(.)\1+/g, '$1')).slice(0, 3) || 'NO';
  return { field: f.key, pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix, reset: 'YEARLY' };
}

export function AutoNumberSettings({ schema, value, onChange, entityName }: { schema: FormSchema; value: AutoNumber | null; onChange: (v: AutoNumber | null) => void; entityName: string }) {
  const patternRef = useRef<HTMLInputElement>(null);
  const top = schema.fields.filter((f) => f.type !== 'section');
  const eligible = top.filter((f) => !autoNumberBlocker(f));
  const issues = useMemo(() => (value ? autoNumberIssues(schema, value) : []), [schema, value]);
  const at = (part: string) => issues.filter((i) => i.path === `autoNumber.${part}`).map((i) => issueText({ path: i.path, code: i.code, params: i.params } as SchemaIssue));
  const prefixBad = Boolean(value?.prefix) && !AUTO_NUMBER_PREFIX_RE.test(value?.prefix ?? '');
  const patternOk = Boolean(value) && !issues.some((i) => i.path === 'autoNumber.pattern') && !prefixBad;
  const today = orgDayOf();
  const sample = value && patternOk ? [1, 2, 3].map((n) => formatAutoNumber(value, today, n)) : null;
  const set = (p: Partial<AutoNumber>) => value && onChange({ ...value, ...p });
  const insert = (token: string) => {
    if (!value) return;
    const el = patternRef.current;
    const at = el?.selectionStart ?? value.pattern.length;
    const end = el?.selectionEnd ?? at;
    set({ pattern: (value.pattern.slice(0, at) + token + value.pattern.slice(end)).slice(0, 60) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  return (
    <fieldset className="space-y-3 rounded-md border border-line p-3" data-testid="eb-autonumber">
      <legend className="flex items-center gap-1.5 px-1 text-[13px] font-medium text-ink-2"><Hash className="h-3.5 w-3.5" aria-hidden />{t('an.title')}</legend>
      <p className="text-xs text-ink-3">{t('an.body')}</p>
      <span data-testid="an-enable">
        <Checkbox checked={Boolean(value)} disabled={!value && !eligible.length} onChange={(on) => onChange(on ? defaultAutoNumber(schema, entityName) : null)} label={t('an.enable')} />
      </span>
      {!value && !eligible.length && <p className="text-xs text-ink-3" data-testid="an-none">{t('an.noEligible')}</p>}
      {value && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('an.field')} hint={t('an.fieldHint')} error={at('field')[0] ?? null}>
              <Select
                value={value.field}
                onChange={(v) => set({ field: v })}
                options={[
                  ...eligible.map((f) => ({ value: f.key, label: fieldLabel(f) })),
                  ...top
                    .filter((f) => autoNumberBlocker(f))
                    .map((f) => {
                      const b = autoNumberBlocker(f)!;
                      return { value: f.key, label: t('an.notEligible', { name: fieldLabel(f), why: t(`an.why.${b.reason}` as MessageKey) }), disabled: f.key !== value.field };
                    }),
                ]}
                data-testid="an-field"
              />
            </Field>
            <Field label={t('an.prefix')} hint={t('an.prefixHint')} error={prefixBad ? t('an.prefixInvalid') : null} htmlFor="an-prefix">
              <Input id="an-prefix" value={value.prefix ?? ''} maxLength={12} invalid={prefixBad} onChange={(e) => set({ prefix: e.target.value.trim() || undefined })} className="font-mono" data-testid="an-prefix" />
            </Field>
            <Field label={t('an.reset')} hint={t(`an.resetHint.${value.reset}` as MessageKey)} error={at('reset')[0] ?? null}>
              <Select value={value.reset} onChange={(v) => set({ reset: v as AutoNumber['reset'] })} options={AUTO_NUMBER_RESETS.map((r) => ({ value: r, label: t(`an.reset.${r}` as MessageKey) }))} data-testid="an-reset" />
            </Field>
          </div>
          <Field label={t('an.pattern')} hint={t('an.patternHint')} htmlFor="an-pattern">
            <Input ref={patternRef} id="an-pattern" value={value.pattern} maxLength={60} invalid={at('pattern').length > 0} onChange={(e) => set({ pattern: e.target.value })} className="font-mono" data-testid="an-pattern" />
          </Field>
          <div>
            <p className="mb-1 text-xs text-ink-3">{t('an.tokens')}</p>
            <div className="flex flex-wrap gap-1.5" data-testid="an-tokens">
              {TOKENS.map((x) => (
                <button key={x.token} type="button" onClick={() => insert(x.token)} className="rounded border border-line bg-surface px-2 py-1 text-left text-xs hover:bg-surface-2" title={t(x.label)} data-testid={`an-token-${x.token.replace(/[{}:]/g, '')}`}>
                  <span className="font-mono font-medium text-ink-1">{x.token}</span> <span className="text-ink-3">{t(x.label)}</span>
                </button>
              ))}
            </div>
          </div>
          {at('pattern').length > 0 && (
            <Callout tone="warning">
              <ul className="list-disc pl-4 text-xs" data-testid="an-issues">{at('pattern').map((m, i) => <li key={i}>{m}</li>)}</ul>
            </Callout>
          )}
          <p className="text-sm text-ink-2" data-testid="an-sample">
            {sample ? (
              <>
                {t('an.sample')}{' '}
                {sample.map((x) => (
                  <Badge key={x} className="mr-1 font-mono">{x}</Badge>
                ))}
                …
              </>
            ) : (
              <span className="text-ink-3">{t('an.sampleNone')}</span>
            )}
          </p>
          <p className="text-xs text-ink-3">{t('an.existing')}</p>
        </>
      )}
    </fieldset>
  );
}
