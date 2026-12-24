/**
 * PHASE9_CONTRACT §9: reassign a carry-forward that is still waiting for a plan straight to another person (and
 * optionally another day) — a new record joins the chain and the old one closes; approval rules of REASSIGN apply.
 */
import { useState } from 'react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { orgDayOf } from '@/lib/time';
import { Button, Dialog, Field, Input, Textarea } from '@/components/ui';
import { ActionError, useAttemptKey } from '@/features/platform/ui';
import { PersonSelect } from '@/features/orgcore/ui';
import type { CarryRecord } from '@/features/planning/schemas';
import { toast } from '@/store/toast';
import { carryForwardApi } from './api';

export function ReassignCarryDialog({ record, onClose, onDone }: { record: CarryRecord; onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const today = orgDayOf();
  const [userId, setUserId] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [date, setDate] = useState(record.newDate < today ? today : record.newDate);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useAttemptKey();
  const go = async () => {
    if (!userId) return;
    setBusy(true);
    setError(null);
    try {
      // §11.12: the record's version — a stale one comes back as 409 VERSION_CONFLICT (shown with a reload hint).
      const body = { version: record.version, userId, date, reason: reason.trim() };
      const next = await carryForwardApi.reassign(record.id, body, key('carryForward.reassign', record.id, body));
      // §11.11: when an approval rule routes the reassignment, the record comes back with pendingRequestId set.
      if (next.pendingRequestId) toast.success(t('p9.carry.pending', { name: name ?? '—' }));
      else toast.success(t('p9.carry.done', { name: next.newUserName ?? name ?? '—' }));
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.carry.title', { customer: record.customerName ?? '—' })}
      description={t('p9.carry.hint', { name: record.newUserName ?? '—' })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!userId || !date || !reason.trim()} onClick={() => void go()} data-testid="p9-carry-save">
            {t('p9.carry.reassign')}
          </Button>
        </>
      }
    >
      <PersonSelect
        label={t('p9.carry.to', { employee: term.employee })}
        value={userId}
        name={name}
        allowNone={false}
        exclude={[record.newUserId]}
        onChange={(id, n) => {
          setUserId(id);
          setName(n);
        }}
        testId="p9-carry-user"
      />
      <Field label={t('p9.date')} required htmlFor="p9-carry-date" className="mt-3">
        <Input id="p9-carry-date" type="date" value={date} min={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t('p9.reason')} required htmlFor="p9-carry-reason" className="mt-3">
        <Textarea id="p9-carry-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p9-carry-reason" />
      </Field>
      <ActionError error={error} />
    </Dialog>
  );
}
