/**
 * Phase 11 §5.3 (W5): one filter of the builder in words — the field, how it is compared, and the value in the way the
 * field needs it (text, number, date, time, yes/no, a list of the organization, or a person, place or customer looked up
 * with `GET /reports/datasets/:key/values`, which names only values of rows I may see).
 */
import { useId, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { Button, Checkbox, Field, IconButton, Input, MultiSelect, Popover, SearchInput, Select, UrlDateFilter } from '@/components/ui';
import { useDebounced } from '@/features/platform/ui';
import { builderApi } from './api';
import { inputKindOf, isWithheld, newFilter, operatorsOf, valueKindOf, withOperator } from './model';
import { operatorText } from './operatorText';
import { BUILDER_LIMITS, type BuilderField, type BuilderFilter, type BuilderOperator, type FilterScalar } from './schemas';

type ValuesApi = Pick<typeof builderApi, 'values'>;

export interface FilterEditorProps {
  /** The dataset the fields belong to (for looking up values). */
  dataset: string;
  fields: readonly BuilderField[];
  value: BuilderFilter;
  onChange: (x: BuilderFilter) => void;
  onRemove: () => void;
  /** Place in the question, e.g. `filters.0` (messages of the server and of the web appear at it). */
  path: string;
  problem?: string;
  /** 1, 2, 3 …: names the controls for people who can't see them. */
  number: number;
  api?: ValuesApi;
}

export function FilterEditor({ dataset, fields, value: x, onChange, onRemove, path, problem, number, api = builderApi }: FilterEditorProps) {
  const field = fields.find((f) => f.key === x.field);
  const name = t('insights.builder.filterNo', { n: String(number) });
  return (
    <div role="group" aria-label={name} className="flex flex-wrap items-start gap-2 rounded-xl border border-line p-2" data-testid={`builder-${path.replaceAll('.', '-')}`}>
      <Field className="w-full sm:w-52" path={`${path}.field`}>
        <Select
          selectSize="sm"
          aria-label={t('insights.builder.filterField', { name })}
          value={x.field}
          onChange={(k) => {
            const f = fields.find((z) => z.key === k);
            if (f) onChange(newFilter(f));
          }}
          options={fields.map((f) => ({ value: f.key, label: f.label }))}
          placeholder={field ? undefined : t('insights.builder.fieldGone')}
        />
      </Field>
      {field && (
        <>
          <Field className="w-full sm:w-44" path={`${path}.op`}>
            <Select
              selectSize="sm"
              aria-label={t('insights.builder.filterOp', { name })}
              value={x.op}
              onChange={(op) => onChange(withOperator(x, op as BuilderOperator))}
              options={operatorsOf(field).map((op) => ({ value: op, label: operatorText(op, field) }))}
            />
          </Field>
          {valueKindOf(x.op) !== 'NONE' && (
            <Field className="w-full min-w-40 flex-1 sm:w-auto" path={`${path}.value`} error={problem}>
              <ValueEditor dataset={dataset} field={field} x={x} onChange={onChange} name={t('insights.builder.filterValue', { name })} api={api} />
            </Field>
          )}
        </>
      )}
      <IconButton icon={X} size="sm" label={t('insights.builder.removeNamed', { name })} onClick={onRemove} className="ml-auto" />
    </div>
  );
}

function ValueEditor({ dataset, field, x, onChange, name, api }: { dataset: string; field: BuilderField; x: BuilderFilter; onChange: (x: BuilderFilter) => void; name: string; api: ValuesApi }) {
  const set = (value: BuilderFilter['value']) => {
    const { value: _old, ...rest } = x;
    onChange(value === undefined ? rest : { ...rest, value });
  };
  const kind = valueKindOf(x.op);
  const input = inputKindOf(field);
  if (isWithheld(x.value))
    return (
      <span className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2" data-testid="builder-withheld">
        {t('insights.builder.withheld')}
        <Button size="xs" variant="ghost" onClick={() => set(undefined)}>
          {t('insights.builder.withheldReplace')}
        </Button>
      </span>
    );
  if (kind === 'DAYS')
    return (
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={BUILDER_LIMITS.days}
        aria-label={name}
        value={typeof x.value === 'number' ? String(x.value) : ''}
        onChange={(e) => set(e.target.value ? Number(e.target.value) : undefined)}
        inputSize="sm"
      />
    );
  if (kind === 'RANGE') {
    const pair = Array.isArray(x.value) ? x.value : ['', ''];
    const one = (i: 0 | 1, v: FilterScalar | undefined) => {
      const next = [pair[0] ?? '', pair[1] ?? ''] as (string | number)[];
      next[i] = (v ?? '') as string | number;
      set(next.every((z) => z === '') ? undefined : next);
    };
    return (
      <span className="flex flex-wrap items-center gap-2">
        <OneValue field={field} value={pair[0]} onChange={(v) => one(0, v)} name={t('insights.builder.rangeFrom', { name })} />
        <span className="text-xs text-ink-3">{t('insights.builder.and')}</span>
        <OneValue field={field} value={pair[1]} onChange={(v) => one(1, v)} name={t('insights.builder.rangeTo', { name })} />
      </span>
    );
  }
  if (input === 'LOOKUP' || (field.type === 'text' && kind === 'LIST'))
    return <Lookup dataset={dataset} field={field} multiple={kind === 'LIST'} value={x.value} onChange={set} name={name} api={api} />;
  if (kind === 'LIST') {
    const list = Array.isArray(x.value) ? x.value : [];
    if (input === 'CODED') return <MultiSelect aria-label={name} options={(field.values ?? []).map((v) => ({ value: v.code, label: v.label }))} value={list.map(String)} onChange={(v) => set(v.length ? v : undefined)} placeholder={t('insights.builder.choose')} />;
    return <ListText value={list} onChange={(v) => set(v.length ? v : undefined)} name={name} />;
  }
  return <OneValue field={field} value={Array.isArray(x.value) ? undefined : x.value} onChange={set} name={name} />;
}

/** Several numbers or times in one box, separated by commas; what was typed stays as typed. */
function ListText({ value, onChange, name }: { value: (string | number)[]; onChange: (v: string[]) => void; name: string }) {
  const [text, setText] = useState(value.join(', '));
  return (
    <Input
      inputSize="sm"
      aria-label={name}
      placeholder={t('insights.builder.listHint')}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        );
      }}
    />
  );
}

function OneValue({ field, value, onChange, name }: { field: BuilderField; value: FilterScalar | undefined; onChange: (v: FilterScalar | undefined) => void; name: string }) {
  switch (inputKindOf(field)) {
    case 'BOOLEAN':
      return (
        <Select
          selectSize="sm"
          aria-label={name}
          value={value === undefined ? '' : String(value)}
          onChange={(v) => onChange(v === '' ? undefined : v === 'true')}
          placeholder={t('insights.builder.choose')}
          options={[
            { value: 'true', label: t('insights.reports.yes') },
            { value: 'false', label: t('insights.reports.no') },
          ]}
        />
      );
    case 'CODED':
      return <Select selectSize="sm" aria-label={name} value={value === undefined ? '' : String(value)} onChange={(v) => onChange(v || undefined)} placeholder={t('insights.builder.choose')} options={(field.values ?? []).map((v) => ({ value: v.code, label: v.label }))} />;
    case 'DATE':
      return <UrlDateFilter inputSize="sm" aria-label={name} value={value === undefined ? '' : String(value)} onChange={(v) => onChange(v || undefined)} />;
    case 'TIME':
      return <Input type="time" inputSize="sm" aria-label={name} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value || undefined)} />;
    case 'NUMBER':
      return <Input inputMode="decimal" inputSize="sm" aria-label={name} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value.trim() || undefined)} />;
    default:
      return <Input inputSize="sm" maxLength={200} aria-label={name} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value || undefined)} />;
  }
}

/** Names of values seen in this tab, so a chosen person keeps the name while the search goes on. */
const seen = new Map<string, string>();
const seenKey = (dataset: string, field: string, value: string) => `${dataset}|${field}|${value}`;

/** People, places, customers and texts that occur: looked up on the server, chosen from a list. */
function Lookup({ dataset, field, multiple, value, onChange, name, api }: { dataset: string; field: BuilderField; multiple: boolean; value: BuilderFilter['value']; onChange: (v: BuilderFilter['value']) => void; name: string; api: ValuesApi }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const asked = useDebounced(q.trim().slice(0, 80), 300);
  const chosen = (Array.isArray(value) ? value : value === undefined ? [] : [value]).map(String);
  const unnamed = chosen.some((v) => !seen.has(seenKey(dataset, field.key, v)));
  const list = useAsync(
    open || unnamed
      ? async () => {
          const r = await api.values(dataset, field.key, open ? asked : undefined);
          for (const v of r) seen.set(seenKey(dataset, field.key, v.value), v.label);
          return r;
        }
      : null,
    [dataset, field.key, open, asked, unnamed],
  );
  const nameOf = (v: string) => seen.get(seenKey(dataset, field.key, v)) ?? (inputKindOf(field) === 'TEXT' ? v : t('insights.builder.valueUnnamed'));
  const toggle = (v: string) => {
    if (!multiple) {
      onChange(v);
      setOpen(false);
      return;
    }
    const next = chosen.includes(v) ? chosen.filter((c) => c !== v) : [...chosen, v];
    onChange(next.length ? next : undefined);
  };
  const text = chosen.length === 0 ? t('insights.builder.choose') : chosen.length <= 2 ? chosen.map(nameOf).join(', ') : tn('insights.builder.valuesChosen', chosen.length);
  return (
    <Popover
      align="start"
      width={300}
      open={open}
      onOpenChange={setOpen}
      trigger={(p) => (
        <Button size="sm" variant="secondary" iconRight={ChevronDown} {...p} aria-label={t('insights.builder.chosen', { name, value: text })} className="max-w-full">
          <span className="truncate">{text}</span>
        </Button>
      )}
    >
      <div className="space-y-2 p-3" data-testid="builder-lookup">
        <SearchInput value={q} onChange={setQ} placeholder={t('insights.builder.searchValues')} autoFocus />
        {list.error ? (
          <p role="alert" className="text-xs text-red-700">
            {t('insights.filter.error')}{' '}
            <Button size="xs" variant="ghost" onClick={list.reload}>
              {t('common.retry')}
            </Button>
          </p>
        ) : list.loading && !list.data ? (
          <p role="status" className="text-xs text-ink-3">
            {t('common.loading')}
          </p>
        ) : (list.data ?? []).length === 0 ? (
          <p role="status" className="text-xs text-ink-3">
            {t('insights.filter.none')}
          </p>
        ) : (
          <fieldset className="max-h-60 space-y-1 overflow-y-auto" aria-labelledby={`${id}-l`}>
            <legend id={`${id}-l`} className="sr-only">
              {field.label}
            </legend>
            {(list.data ?? []).map((v) =>
              multiple ? (
                <div key={v.value}>
                  <Checkbox checked={chosen.includes(v.value)} onChange={() => toggle(v.value)} label={v.label} />
                </div>
              ) : (
                <button key={v.value} type="button" aria-pressed={chosen.includes(v.value)} onClick={() => toggle(v.value)} className="block w-full rounded-md px-2 py-1 text-left text-[13px] hover:bg-mint aria-pressed:font-semibold">
                  {v.label}
                </button>
              ),
            )}
          </fieldset>
        )}
        {(list.data ?? []).length >= BUILDER_LIMITS.values && <p className="text-xs text-ink-3">{t('insights.builder.valuesMore')}</p>}
      </div>
    </Popover>
  );
}
