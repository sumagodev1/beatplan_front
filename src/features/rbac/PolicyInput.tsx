/**
 * One policy value input, built from the server's field definition. Never clamps or substitutes: the typed value is
 * kept and the parent shows the inline error (`error`), so nothing changes silently.
 */
import { Input, NumberInput, Select, Switch } from '@/components/ui';
import type { P4PolicyField } from './policy';
import { unitLabel } from './policyText';

export function PolicyInput({
  meta,
  value,
  onChange,
  disabled,
  ariaLabel,
  error,
  errorId,
  optionLabel,
}: {
  meta: P4PolicyField;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
  ariaLabel?: string;
  error?: string | null;
  errorId?: string;
  optionLabel: (path: string, v: string) => string;
}) {
  const invalid = Boolean(error);
  const described = invalid ? errorId : undefined;
  if (meta.kind === 'bool') return <Switch checked={Boolean(value)} onChange={onChange} disabled={disabled} aria-label={ariaLabel} />;
  if (meta.kind === 'select')
    return (
      <Select
        selectSize="sm"
        value={String(value ?? '')}
        onChange={onChange}
        disabled={disabled}
        invalid={invalid}
        aria-describedby={described}
        options={(meta.options ?? []).map((o) => ({ value: o, label: optionLabel(meta.path, o) }))}
        className="w-48"
        aria-label={ariaLabel}
      />
    );
  if (meta.kind === 'time')
    return <Input inputSize="sm" type="time" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} disabled={disabled} invalid={invalid} aria-describedby={described} className="w-32" aria-label={ariaLabel} />;
  return (
    <NumberInput
      value={typeof value === 'number' ? value : null}
      onChange={onChange}
      min={meta.min}
      max={meta.max}
      step={meta.integer ? 1 : 0.5}
      unit={unitLabel(meta.unit) || undefined}
      disabled={disabled}
      invalid={invalid}
      aria-describedby={described}
      className="w-36"
      aria-label={ariaLabel}
    />
  );
}
