/** Organization detail → custom domains (PHASE3_CONTRACT §5): add (feature `custom_domain`), DNS TXT record, verify, remove. */
import { useState } from 'react';
import { Globe, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Callout, DataTable, EmptyState, Field, Input, Panel, StatusBadge } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel, errorMessage } from '../errors';
import type { DomainRow } from '../schemas';
import { Async, ReasonDialog, TEXT_TONE, WriteButton } from '../ui';

const DOMAIN = /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

export function DomainsTab({ tenantId }: { tenantId: string }) {
  const domains = useAsync(() => platformApi.domains(tenantId), [tenantId]);
  const [adding, setAdding] = useState(false);
  const [domain, setDomain] = useState('');
  const [removing, setRemoving] = useState<DomainRow | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  const verify = async (d: DomainRow) => {
    setVerifying(d.id);
    try {
      const r = await platformApi.verifyDomain(tenantId, d.id);
      if (r.status === 'VERIFIED') toast.success(t('sa.domain.verified', { domain: r.domain }));
      else toast.error(t('sa.domain.failed', { domain: r.domain }), r.lastError ?? undefined);
      domains.reload();
    } catch (e) {
      toast.failed(e, t('sa.domain.failed', { domain: d.domain }), errorMessage(e));
    } finally {
      setVerifying(null);
    }
  };
  const valid = DOMAIN.test(domain.trim().toLowerCase());
  return (
    <>
      <Panel
        title={t('sa.domain.title')}
        description={t('sa.domain.help')}
        bodyClassName="p-0"
        actions={
          <WriteButton size="sm" icon={Plus} onClick={() => setAdding(true)}>
            {t('sa.domain.add')}
          </WriteButton>
        }
      >
        <Async state={domains} isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Globe} title={t('sa.domain.none')} compact />}>
          {(rows) => (
            <DataTable
              rows={rows}
              rowKey={(r) => r.id}
              dense
              columns={[
                { key: 'domain', header: t('sa.domain.domain'), cell: (r) => <span className="font-mono">{r.domain}</span>, sortValue: (r) => r.domain },
                { key: 'status', header: t('p.col.status'), cell: (r) => <StatusBadge status={r.status === 'VERIFIED' ? 'ACTIVE' : r.status} label={codeLabel('p.domainStatus', r.status)} /> },
                {
                  key: 'record',
                  header: t('sa.domain.record'),
                  cell: (r) =>
                    r.verificationRecord ? (
                      <span className="block font-mono text-xs break-all">
                        {r.verificationRecord.type} {r.verificationRecord.name} = {r.verificationRecord.value}
                      </span>
                    ) : (
                      '—'
                    ),
                  sortable: false,
                  hideBelow: 'md',
                },
                {
                  key: 'checked',
                  header: t('sa.domain.checked'),
                  cell: (r) => (r.lastError ? <span className={TEXT_TONE.danger}>{r.lastError}</span> : fmtDateTime(r.lastCheckedAt)),
                  sortable: false,
                  hideBelow: 'lg',
                },
                {
                  key: 'actions',
                  header: <span className="sr-only">{t('p.col.actions')}</span>,
                  sortable: false,
                  cell: (r) => (
                    <span className="flex justify-end gap-1">
                      {r.status !== 'VERIFIED' && (
                        <WriteButton size="xs" icon={ShieldCheck} loading={verifying === r.id} onClick={() => void verify(r)} aria-label={t('sa.domain.verifyNamed', { domain: r.domain })}>
                          {t('sa.domain.verify')}
                        </WriteButton>
                      )}
                      <WriteButton size="xs" variant="ghost" icon={Trash2} onClick={() => setRemoving(r)} aria-label={t('sa.domain.removeNamed', { domain: r.domain })}>
                        {t('p.remove')}
                      </WriteButton>
                    </span>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Panel>
      <ReasonDialog
        open={adding}
        title={t('sa.domain.add')}
        confirmLabel={t('sa.domain.add')}
        missing={valid ? [] : [t('sa.domain.domain')]}
        onClose={() => {
          setAdding(false);
          setDomain('');
        }}
        onConfirm={async (reason) => {
          const r = await platformApi.addDomain(tenantId, domain.trim().toLowerCase(), reason);
          toast.success(t('sa.domain.added', { domain: r.domain }));
          setAdding(false);
          setDomain('');
          domains.reload();
        }}
      >
        <Field label={t('sa.domain.domain')} required error={domain && !valid ? t('v.domain') : null}>
          <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="field.example.com" />
        </Field>
        <Callout tone="info" className="mt-3">
          {t('sa.domain.featureNote')}
        </Callout>
      </ReasonDialog>
      <ReasonDialog
        open={Boolean(removing)}
        tone="danger"
        title={removing ? t('sa.domain.removeNamed', { domain: removing.domain }) : ''}
        confirmLabel={t('p.remove')}
        onClose={() => setRemoving(null)}
        onConfirm={async (reason) => {
          await platformApi.removeDomain(tenantId, removing!.id, reason);
          toast.success(t('sa.domain.removed'));
          setRemoving(null);
          domains.reload();
        }}
      />
    </>
  );
}
