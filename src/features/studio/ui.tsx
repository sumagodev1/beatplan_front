/** Shared pieces of the Phase 6 screens: language label inputs, key input, status badges, page gate. */
import { useId, type ReactNode } from 'react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Field, Input } from '@/components/ui';
import { wordOf } from '@/lib/terminology';
import { DeniedState } from '@/features/rbac/ui';
import type { Labels } from './schemas';

export type LabelsDraft = { en: string; hi: string; mr: string };
export const labelsDraft = (l?: Partial<Labels> | null): LabelsDraft => ({ en: l?.en ?? '', hi: l?.hi ?? '', mr: l?.mr ?? '' });
/** Request body labels: trimmed, empty languages left out. */
export const labelsBody = (d: LabelsDraft): Labels => ({ en: d.en.trim(), ...(d.hi.trim() ? { hi: d.hi.trim() } : {}), ...(d.mr.trim() ? { mr: d.mr.trim() } : {}) });

/**
 * English / Hindi / Marathi inputs (English required). `shown`: the name in use while nobody typed one; an empty field
 * shows in grey what people see (the typed English before it), never saved.
 */
export function LabelsFields({ value, onChange, error, label, testId, maxLength = 120, shown }: { value: LabelsDraft; onChange: (v: LabelsDraft) => void; error?: string | null; label?: string; testId?: string; maxLength?: number; shown?: Partial<Labels> }) {
  const id = useId();
  return (
    <fieldset className="min-w-0" data-testid={testId}>
      <legend className="mb-1 text-[13px] font-medium text-ink-2">{label ?? t('st.labels.legend')}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {(['en', 'hi', 'mr'] as const).map((lang) => (
          <Field key={lang} label={t(`st.labels.${lang}` as MessageKey)} required={lang === 'en'} error={lang === 'en' ? error : null} htmlFor={`${id}-${lang}`}>
            <Input id={`${id}-${lang}`} lang={lang} value={value[lang]} placeholder={shown && wordOf(value, shown, lang, '')} maxLength={maxLength} onChange={(e) => onChange({ ...value, [lang]: e.target.value })} data-testid={testId ? `${testId}-${lang}` : undefined} aria-required={lang === 'en' ? true : undefined} />
          </Field>
        ))}
      </div>
      <p className="mt-1 text-xs text-ink-3">{t('st.labels.hint')}</p>
    </fieldset>
  );
}

export { keyFromLabel } from '@/features/forms/keys';

export function ActiveBadge({ active }: { active: boolean }) {
  return <Badge tone={active ? 'green' : 'neutral'} dot>{active ? t('st.active') : t('st.inactive')}</Badge>;
}

export function DefStatusBadge({ status }: { status: string }) {
  const tone = status === 'ACTIVE' ? 'green' : status === 'DRAFT' ? 'amber' : 'neutral';
  const k = `st.defStatus.${status}`;
  return <Badge tone={tone}>{t(k as MessageKey) === k ? status : t(k as MessageKey)}</Badge>;
}

/** Permission gate of a page: the denied state names the first key of the any-of set. */
export function Gate({ allowed, permission, children }: { allowed: boolean; permission: string; children: ReactNode }) {
  if (!allowed) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission } }} />;
  return <>{children}</>;
}

export function ColorSwatch({ color }: { color: string | null | undefined }) {
  if (!color) return <span className="inline-block h-4 w-4 rounded border border-dashed border-line align-middle" title={t('st.noColor')} aria-hidden />;
  return <span className="inline-block h-4 w-4 rounded border border-line align-middle" style={{ background: color }} aria-label={color} role="img" />;
}
