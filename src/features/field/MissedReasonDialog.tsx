import { useState } from 'react';
import { XCircle } from 'lucide-react';
import type { Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, useTerm } from '@/hooks';
import { Button, Dialog, Field, Select, Textarea } from '@/components/ui';
import { recordMissedReason, setVisitMissedReason } from './ops';

export interface MissedTarget {
  /** Plan stop (preferred) … */
  planId?: string;
  stopId?: string;
  /** … or a visit without a stop. */
  visitId?: string;
  customerId: string;
  label: string;
}

/** Record why a planned visit did not happen (tenant-configured reasons). */
export function MissedReasonDialog({ ws, target, onClose }: { ws: Workspace; target: MissedTarget | null; onClose: () => void }) {
  const me = useMe();
  const term = useTerm();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const customer = target ? ws.customers.find((c) => c.id === target.customerId) : undefined;
  const save = () => {
    if (!target) return;
    const full = note.trim() ? `${reason} — ${note.trim()}` : reason;
    const actor = { id: me.id, name: me.fullName };
    const ok = mutateWs(
      (d) => {
        const w = d as Workspace;
        if (target.planId && target.stopId) recordMissedReason(w, actor, target.planId, target.stopId, full);
        else if (target.visitId) setVisitMissedReason(w, actor, target.visitId, full);
        else throw new Error('Nothing to update');
      },
      { audit: { module: 'Visits', action: 'visit.missed_reason', target: `${target.label} · ${customer?.name ?? ''}`, after: { reason: full } } },
    );
    if (ok) {
      toast.success('Missed reason recorded', 'Your manager sees it in visit monitoring.');
      setReason('');
      setNote('');
      onClose();
    }
  };
  return (
    <Dialog
      open={!!target}
      onClose={onClose}
      size="sm"
      icon={XCircle}
      title={`Mark ${term.visit.toLowerCase()} as missed`}
      description={customer?.name}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!reason}>
            Record
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Reason" required hint="Reasons are configured by your organization">
          <Select value={reason} onChange={setReason} options={ws.missedReasons} placeholder="Select…" />
        </Field>
        <Field label="Note">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
