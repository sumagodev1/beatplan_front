/**
 * Approval delegations (PHASE6_CONTRACT §11.6, `approval.delegation.manage`): mine (from or to me) or, for rule
 * managers, the whole organization; create a period (optionally for someone else and for some entities only) and revoke
 * one with a reason. The server works out the status from the organization's day (ACTIVE / SCHEDULED / EXPIRED /
 * REVOKED); a delegation that starts today is added to the delegator's pending steps at once.
 */
import { useMemo, useState } from 'react';
import { Plus, UserRoundCheck } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { Badge, Button, Card, DataTable, Field, Input, MultiSelect, PageHeader, Segmented, type Column } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { approvalsApi, recordsApi } from '@/features/studio/api';
import { labelOf } from '@/features/studio/hooks';
import { UserPicker } from '@/features/studio/RecordsWorkspace';
import { Gate } from '@/features/studio/ui';
import type { Delegation } from '@/features/studio/schemas';
import { toast } from '@/store/toast';
import { fmtDate } from '@/lib/time';

const TONE = { ACTIVE: 'green', SCHEDULED: 'blue', EXPIRED: 'neutral', REVOKED: 'neutral' } as const;
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function DelegationsWorkspace() {
  const perms = usePerms();
  const canManage = perms.has('approval.delegation.manage');
  const isRuleManager = perms.has('approval.rule.manage');
  const [who, setWho] = useState<'mine' | 'all'>('mine');
  const [epoch, setEpoch] = useState(0);
  const list = useAsync(() => (canManage ? approvalsApi.delegations(who) : Promise.resolve([])), [who, epoch, canManage]);
  const entities = useAsync(() => recordsApi.entities(), []);
  const create = useDialog();
  const [revoke, setRevoke] = useState<Delegation | null>(null);
  const entityName = useMemo(() => new Map((entities.data ?? []).map((e) => [e.key, labelOf(e.pluralLabels, e.key)])), [entities.data]);
  const columns: Column<Delegation>[] = [
    { key: 'from', header: t('ad.col.from'), cell: (d) => d.from.name, sortValue: (d) => d.from.name },
    { key: 'to', header: t('ad.col.to'), cell: (d) => d.to.name, sortValue: (d) => d.to.name },
    { key: 'period', header: t('ad.col.period'), cell: (d) => `${fmtDate(d.startsOn)} → ${fmtDate(d.endsOn)}`, sortValue: (d) => d.startsOn },
    { key: 'entities', header: t('ad.col.entities'), cell: (d) => (d.entityKeys.length ? d.entityKeys.map((k) => entityName.get(k) ?? k).join(', ') : t('ad.allEntities')), hideBelow: 'md' },
    { key: 'status', header: t('ad.col.status'), cell: (d) => <Badge tone={TONE[d.status]}>{t(`ad.status.${d.status}` as MessageKey)}</Badge> },
    { key: 'reason', header: t('ad.col.reason'), cell: (d) => <span className="text-ink-3">{d.reason}</span>, hideBelow: 'lg' },
    {
      key: 'actions',
      header: <span className="sr-only">{t('ad.col.actions')}</span>,
      sortable: false,
      cell: (d) => (d.status === 'ACTIVE' || d.status === 'SCHEDULED' ? <Button size="xs" variant="ghost" onClick={() => setRevoke(d)} data-testid={`ad-revoke-${d.id}`}>{t('ad.revoke')}</Button> : null),
    },
  ];
  return (
    <Gate allowed={canManage} permission="approval.delegation.manage">
      <PageHeader icon={UserRoundCheck} title={t('ad.title')} description={t('ad.subtitle')} actions={<Button icon={Plus} onClick={() => create.open(true)} data-testid="ad-new">{t('ad.new')}</Button>} />
      {isRuleManager && (
        <Segmented options={[{ key: 'mine' as const, label: t('ad.who.mine') }, { key: 'all' as const, label: t('ad.who.all') }]} value={who} onChange={setWho} className="mb-3" />
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={() => setEpoch((x) => x + 1)} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <Card padded={false} data-testid="ad-list">
          <DataTable rows={list.data} columns={columns} rowKey={(d) => d.id} emptyTitle={t('ad.none')} emptyDescription={t('ad.noneBody')} />
        </Card>
      )}
      {create.isOpen && <NewDelegationDialog forOthers={isRuleManager} entities={(entities.data ?? []).map((e) => ({ value: e.key, label: labelOf(e.pluralLabels, e.key) }))} onClose={create.close} onCreated={() => { create.close(); setEpoch((x) => x + 1); }} />}
      <ReasonDialog
        open={Boolean(revoke)}
        title={t('ad.revokeTitle')}
        confirmLabel={t('ad.revoke')}
        onClose={() => setRevoke(null)}
        onConfirm={async (reason) => {
          await approvalsApi.revokeDelegation(revoke!.id, { reason });
          setRevoke(null);
          setEpoch((x) => x + 1);
          toast.success(t('ad.revoked'));
        }}
      >
        {revoke && <p className="text-sm text-ink-2">{t('ad.revokeBody', { from: revoke.from.name, to: revoke.to.name })}</p>}
      </ReasonDialog>
    </Gate>
  );
}

function NewDelegationDialog({ forOthers, entities, onClose, onCreated }: { forOthers: boolean; entities: { value: string; label: string }[]; onClose: () => void; onCreated: () => void }) {
  const today = localToday();
  const [to, setTo] = useState('');
  const [from, setFrom] = useState('');
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [keys, setKeys] = useState<string[]>([]);
  const missing = [...(!to ? [t('ad.to')] : []), ...(!startsOn || !endsOn ? [t('ad.period')] : []), ...(endsOn < startsOn ? [t('ad.endAfterStart')] : [])];
  return (
    <ReasonDialog
      open
      title={t('ad.new')}
      confirmLabel={t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        await approvalsApi.createDelegation({ toUserId: to, ...(from ? { fromUserId: from } : {}), startsOn, endsOn, entityKeys: keys, reason });
        toast.success(t('ad.created'));
        onCreated();
      }}
    >
      <div className="space-y-3" data-testid="ad-dialog">
        {forOthers && <UserPicker label={t('ad.from')} value={from} onChange={setFrom} testId="ad-from" />}
        <UserPicker label={t('ad.to')} value={to} onChange={setTo} testId="ad-to" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('ad.startsOn')} required htmlFor="ad-start"><Input id="ad-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} data-testid="ad-start" /></Field>
          <Field label={t('ad.endsOn')} required htmlFor="ad-end"><Input id="ad-end" type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} data-testid="ad-end" /></Field>
        </div>
        <Field label={t('ad.entities')} hint={t('ad.entitiesHint')}>
          <MultiSelect options={entities} value={keys} onChange={setKeys} placeholder={t('ad.allEntities')} />
        </Field>
      </div>
    </ReasonDialog>
  );
}
