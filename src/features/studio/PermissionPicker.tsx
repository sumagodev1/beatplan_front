/**
 * Searchable multi-select of permissions (UI review M8): names, not keys. Groups: the permissions generated for the
 * entities that use this workflow (`entity.<key>.view|create|update|delete|export|import`) first, then the
 * organization's permission catalogue by module (when the person may read it). The key stays in a tooltip.
 */
import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Checkbox, SearchInput } from '@/components/ui';
import type { Catalogue } from '@/features/rbac/schemas';
import { labelOf } from './hooks';

export const ENTITY_PERM_ACTIONS = ['view', 'create', 'update', 'delete', 'export', 'import'] as const;
export const ENTITY_PERM_RE = /^entity\.([a-z][a-z0-9_]*)\.(view|create|update|delete|export|import)$/;

export interface PermOption {
  key: string;
  label: string;
  group: string;
}

/** Options: generated entity permissions (labelled with the entity name) + the catalogue. */
export function permissionOptions(entities: { key: string; label: string }[], catalogue: Catalogue | null | undefined): PermOption[] {
  const out: PermOption[] = [];
  const seen = new Set<string>();
  for (const e of entities)
    for (const a of ENTITY_PERM_ACTIONS) {
      const key = `entity.${e.key}.${a}`;
      seen.add(key);
      out.push({ key, label: t('perm.entityAction', { entity: e.label, action: t(`perm.action.${a}` as MessageKey) }), group: t('perm.generatedFor', { entity: e.label }) });
    }
  for (const g of [...(catalogue?.groups ?? [])].sort((a, b) => a.sortOrder - b.sortOrder))
    for (const p of g.permissions) if (!seen.has(p.key)) out.push({ key: p.key, label: labelOf(p.labels, p.key), group: labelOf(g.labels, g.key) });
  return out;
}

/** Label of a permission key, falling back to "Asset: update" for generated keys, then the key itself. */
export function permissionLabel(key: string, options: PermOption[]): string {
  const o = options.find((x) => x.key === key);
  if (o) return o.label;
  const m = ENTITY_PERM_RE.exec(key);
  return m ? t('perm.entityAction', { entity: m[1], action: t(`perm.action.${m[2]}` as MessageKey) }) : key;
}

export function PermissionPicker({ value, onChange, options, legend, hint, testId }: { value: string[]; onChange: (v: string[]) => void; options: PermOption[]; legend: string; hint?: string; testId?: string }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const groups = useMemo(() => {
    const m = new Map<string, PermOption[]>();
    for (const o of options) {
      if (needle && !o.label.toLowerCase().includes(needle) && !o.key.includes(needle) && !o.group.toLowerCase().includes(needle)) continue;
      m.set(o.group, [...(m.get(o.group) ?? []), o]);
    }
    return [...m.entries()];
  }, [options, needle]);
  const toggle = (k: string, on: boolean) => onChange(on ? [...new Set([...value, k])] : value.filter((x) => x !== k));
  return (
    <fieldset data-testid={testId}>
      <legend className="mb-1 text-[13px] font-medium text-ink-2">{legend}</legend>
      {hint && <p className="mb-1 text-xs text-ink-3">{hint}</p>}
      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1" aria-label={t('perm.chosen')}>
          {value.map((k) => {
            const name = permissionLabel(k, options);
            return (
              <li key={k}>
                <Badge>
                  <span title={k}>{name}</span>
                  <button type="button" className="-my-1 -mr-1 ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded hover:bg-surface-2" aria-label={t('wb.removePerm', { key: name })} onClick={() => toggle(k, false)}>
                    <X className="h-3 w-3" aria-hidden />
                  </button>
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
      <SearchInput value={q} onChange={setQ} placeholder={t('perm.search')} />
      <div className="mt-1 max-h-56 overflow-y-auto rounded border border-line p-2" data-testid={testId ? `${testId}-options` : undefined}>
        {!groups.length && <p className="text-xs text-ink-3">{t('perm.none')}</p>}
        {groups.map(([g, opts]) => (
          <div key={g} className="mb-2 last:mb-0">
            <p className="mb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{g}</p>
            <div className="space-y-0.5">
              {opts.map((o) => (
                <div key={o.key} title={o.key}>
                  <Checkbox checked={value.includes(o.key)} onChange={(v) => toggle(o.key, v)} label={o.label} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
