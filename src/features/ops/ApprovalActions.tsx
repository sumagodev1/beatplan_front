import { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { ApprovalRequest } from '@/types';
import { canAct, currentStep } from '@/lib/approvals';
import { useMe, useWorkspace, useWriteBlock } from '@/hooks';
import { empName } from '@/components/domain/Common';
import { Button, Dialog, Field, Textarea } from '@/components/ui';
import { decideApproval } from './actions';

/** Approve / reject buttons for an approval request, shown only to users who can act on the current level. */
export function ApprovalActions({ req, size = 'sm', label }: { req: ApprovalRequest | undefined; size?: 'xs' | 'sm'; label?: string }) {
  const ws = useWorkspace();
  const me = useMe();
  const block = useWriteBlock();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  if (!req) return <span className="text-xs text-ink-4">No approval</span>;
  const step = currentStep(req);
  if (!step) return null;
  if (!canAct(ws, req, me.id)) {
    return <span className="text-xs text-ink-3">Awaiting {step.approverIds.map((id) => empName(ws, id)).join(', ')}</span>;
  }
  const override = !step.approverIds.includes(me.id);
  return (
    <>
      <span className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <Button size={size} variant="success" icon={Check} disabled={Boolean(block)} title={block ?? (override ? 'Org Admin override' : undefined)} onClick={() => decideApproval(req.id, 'APPROVED', undefined, label ?? req.title)}>
          Approve
        </Button>
        <Button size={size} variant="secondary" icon={X} disabled={Boolean(block)} onClick={() => setRejecting(true)}>
          Reject
        </Button>
      </span>
      <Dialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={`Reject ${req.code}`}
        description={req.title}
        size="sm"
        footer={
          <>
            <Button onClick={() => setRejecting(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={comment.trim().length < 3}
              onClick={() => {
                if (decideApproval(req.id, 'REJECTED', comment.trim(), label ?? req.title)) {
                  setRejecting(false);
                  setComment('');
                }
              }}
            >
              Reject
            </Button>
          </>
        }
      >
        <Field label="Reason" required hint="The requester sees this comment.">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} />
        </Field>
      </Dialog>
    </>
  );
}
