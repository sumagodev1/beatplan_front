/**
 * Approve / reject a plan or a plan change request (PHASE8_CONTRACT §11.1). While the approvals engine holds a request
 * (`approvalRequestId` + pending), the decision goes to POST /approvals/requests/:id/actions on the request version just
 * read, with one operation id per dialog (a retry is a replay). Without an engine request (no approver above), the plan
 * transition / change decision endpoint decides directly. A rejection needs a reason.
 */
import { useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { t } from '@/i18n';
import { newIdempotencyKey } from '@/api/http';
import { Button, Dialog, Field, Textarea } from '@/components/ui';
import { ActionError } from '@/features/platform/ui';
import { approvalsApi } from '@/features/studio/api';
import { toast } from '@/store/toast';

export function DecisionDialog({
  approvalRequestId,
  direct,
  decision,
  subject,
  onClose,
  onDone,
}: {
  /** The engine request when one is pending; else null. */
  approvalRequestId: string | null;
  /** Decide without the engine (plan transition approve / reject, or the change-request decision endpoint). */
  direct: (comment: string | null) => Promise<unknown>;
  decision: 'APPROVE' | 'REJECT';
  subject: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [checked, setChecked] = useState(false);
  // One operation id per dialog: a retry after a network error is a replay, never a second decision.
  const op = useRef(newIdempotencyKey());
  const reject = decision === 'REJECT';
  const missing = reject && !comment.trim();
  const submit = async () => {
    if (missing) return setChecked(true);
    setBusy(true);
    setError(null);
    const text = comment.trim() || null;
    try {
      if (approvalRequestId) {
        const req = await approvalsApi.request(approvalRequestId);
        await approvalsApi.act(approvalRequestId, { action: decision, operationId: op.current, version: req.version, ...(text ? { comment: text } : {}) });
      } else await direct(text);
      toast.success(reject ? t('p8.decide.rejected') : t('p8.decide.approved'));
      onDone();
      onClose();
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
      title={reject ? t('p8.decide.rejectTitle') : t('p8.decide.approveTitle')}
      description={subject}
      tone={reject ? 'danger' : 'default'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={reject ? 'danger' : 'primary'} icon={reject ? X : Check} loading={busy} onClick={() => void submit()} data-testid="p8-decide-confirm">
            {reject ? t('p8.decide.reject') : t('p8.decide.approve')}
          </Button>
        </>
      }
    >
      <div data-testid="p8-decide">
        <Field label={reject ? t('p8.decide.reason') : t('p8.decide.comment')} required={reject} error={checked && missing ? t('p8.decide.reasonRequired') : null}>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={1000} aria-invalid={checked && missing ? true : undefined} data-testid="p8-decide-comment" />
        </Field>
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}
