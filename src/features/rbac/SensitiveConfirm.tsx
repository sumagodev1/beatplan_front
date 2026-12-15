/**
 * Audit P4-S3 (S04-256): granting sensitive permissions needs an explicit confirmation listing them, on top of the
 * reason (the server audits the change as sensitive).
 */
import { ShieldAlert } from 'lucide-react';
import { t, tn } from '@/i18n';
import { Callout, Checkbox } from '@/components/ui';
import { permissionName } from './ui';

/** Sensitive keys among `added`. */
export function sensitiveAdded(added: Iterable<string>, isSensitive: (key: string) => boolean): string[] {
  return [...new Set(added)].filter(isSensitive).sort();
}

export function SensitiveConfirm({ keys, checked, onChange }: { keys: string[]; checked: boolean; onChange: (v: boolean) => void }) {
  if (!keys.length) return null;
  return (
    <Callout tone="danger" icon={ShieldAlert} className="mb-2" title={tn('rbac.sensitive.title', keys.length)}>
      <ul className="mt-1 list-disc pl-5" data-testid="sensitive-keys">
        {keys.map((k) => (
          <li key={k}>{permissionName(k)}</li>
        ))}
      </ul>
      <Checkbox className="mt-2" checked={checked} onChange={onChange} label={<span data-testid="sensitive-confirm">{t('rbac.sensitive.confirm')}</span>} />
    </Callout>
  );
}
