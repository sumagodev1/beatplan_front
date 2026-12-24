/**
 * One stored value in a detail view (record drawer, submission drawer). Photos, files and signatures show their names,
 * thumbnails and the audited viewer (UI review H2) — also inside repeat rows; everything else is the text of
 * displayValue. Table cells keep the short text form.
 */
import { t } from '@/i18n';
import { StoredFilesView } from '@/features/forms/FileFields';
import type { Field } from '@/features/forms/engine';
import { isFileId } from '@/features/forms/uploads';
import { displayValue, fieldLabel, type OptionMaps } from './display';

export const FILE_TYPES: ReadonlySet<string> = new Set(['photo', 'file', 'signature']);
const fileChildren = (f: Field) => (f.fields ?? []).filter((c) => FILE_TYPES.has(c.type));

/** True when the detail view should give the value a full row (files and repeat rows with files). */
export const wideValue = (f: Field) => f.type === 'longtext' || f.type === 'repeat' || FILE_TYPES.has(f.type);

export function DetailValue({ f, value, maps = {}, testId }: { f: Field; value: unknown; maps?: OptionMaps; testId: string }) {
  if (FILE_TYPES.has(f.type)) return <StoredFilesView type={f.type as 'photo' | 'file' | 'signature'} value={value} label={fieldLabel(f)} testId={testId} />;
  const files = f.type === 'repeat' ? fileChildren(f) : [];
  if (files.length && Array.isArray(value) && value.length) {
    const rows = value as Record<string, unknown>[];
    return (
      <div className="space-y-2" data-testid={testId}>
        <p>{displayValue(f, value, maps)}</p>
        <ol className="space-y-2">
          {rows.map((row, i) => {
            const shown = files.filter((c) => row?.[c.key] !== undefined && row?.[c.key] !== null);
            if (!shown.length) return null;
            return (
              <li key={i} className="rounded-md bg-surface-2 p-2">
                <p className="mb-1 text-xs font-medium text-ink-3">{t('form.rowN', { n: i + 1 })}</p>
                {shown.map((c) => (
                  <div key={c.key} className="mb-1">
                    <p className="text-xs text-ink-3">{fieldLabel(c)}</p>
                    <StoredFilesView type={c.type as 'photo' | 'file' | 'signature'} value={row[c.key]} label={fieldLabel(c)} testId={`${testId}-${i}-${c.key}`} />
                  </div>
                ))}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }
  return <>{displayValue(f, value, maps)}</>;
}

/** A value shown without its form's schema: file ids still open in the viewer, other objects stay summarised. */
export function UntypedValue({ value, testId }: { value: unknown; testId: string }) {
  const ids = Array.isArray(value) ? value : [value];
  if (ids.length && ids.every(isFileId)) return <StoredFilesView type="file" value={value} label="" testId={testId} />;
  if (value === null || value === '' || (Array.isArray(value) && !value.length)) return <>—</>;
  if (typeof value === 'boolean') return <>{value ? t('rec.yes') : t('rec.no')}</>;
  if (Array.isArray(value) && value.every((x) => typeof x === 'string' || typeof x === 'number')) return <>{value.join(', ')}</>;
  return <>{typeof value === 'object' ? t('sub.complexValue') : String(value)}</>;
}
