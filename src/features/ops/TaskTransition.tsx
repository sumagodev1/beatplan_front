import { useState } from 'react';
import { Camera, Crosshair, MessageSquare, PenLine, Send } from 'lucide-react';
import type { LatLng, Task, WorkflowTransition } from '@/types';
import { offsetM } from '@/lib/geo';
import { useWorkspace } from '@/hooks';
import { toast } from '@/store/toast';
import { PhotoCapture, SignaturePad } from '@/components/domain/DynamicForm';
import { Badge, Button, Callout, Dialog, Field, SimulatedBadge, Textarea } from '@/components/ui';
import { transitionTask } from './actions';
import { requiredEvidence, type TaskWithEvidence } from './helpers';

export interface PendingTransition {
  taskId: string;
  transitionId: string;
}

function needsDialog(ws: ReturnType<typeof useWorkspace>, task: Task, tr: WorkflowTransition) {
  const ev = requiredEvidence(ws, task as TaskWithEvidence, tr);
  return ev.photo || ev.gps || ev.signature || ev.comment || tr.to === 'RETURNED' || tr.to === 'SUBMITTED';
}

/**
 * Hook that runs a task workflow transition: directly when nothing has to be captured, otherwise
 * through the evidence dialog (photo / GPS / signature / comment as the workflow and category demand).
 */
export function useTaskTransition() {
  const ws = useWorkspace();
  const [pending, setPending] = useState<PendingTransition | null>(null);
  const start = (task: Task, tr: WorkflowTransition) => {
    if (needsDialog(ws, task, tr)) setPending({ taskId: task.id, transitionId: tr.id });
    else transitionTask(task.id, tr.id, { photos: [] });
  };
  const dialog = pending ? <TransitionDialog key={`${pending.taskId}:${pending.transitionId}`} pending={pending} onClose={() => setPending(null)} /> : null;
  return { start, dialog };
}

export function TransitionDialog({ pending, onClose }: { pending: PendingTransition; onClose: () => void }) {
  const ws = useWorkspace();
  const task = ws.tasks.find((t) => t.id === pending.taskId) as TaskWithEvidence | undefined;
  const wf = ws.workflows.find((w) => w.key === 'task');
  const tr = wf?.transitions.find((t) => t.id === pending.transitionId);
  const [photos, setPhotos] = useState<string[]>([]);
  const [gps, setGps] = useState<LatLng | undefined>();
  const [signature, setSignature] = useState('');
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  if (!task || !tr) return null;
  const ev = requiredEvidence(ws, task, tr);
  const returning = tr.to === 'RETURNED';
  const commentRequired = ev.comment || returning;
  const submitting = tr.to === 'SUBMITTED';
  const showCapture = submitting || ev.photo || ev.gps || ev.signature;

  const captureGps = () => {
    const cust = task.link?.type === 'CUSTOMER' ? ws.customers.find((c) => c.id === task.link!.id) : undefined;
    const live = ws.live.find((l) => l.employeeId === task.assigneeId);
    const base = cust?.location ?? (live ? { lat: live.lat, lng: live.lng } : ws.officeLocations[0]?.location);
    if (!base) return toast.error('No reference location available for the simulated fix.');
    setGps(offsetM(base, 18, -12));
  };

  const submit = () => {
    const errs: string[] = [];
    if (ev.photo && photos.length === 0) errs.push('At least one photo is required.');
    if (ev.gps && !gps) errs.push('Capture a GPS location.');
    if (ev.signature && !signature) errs.push('A signature is required.');
    if (commentRequired && comment.trim().length < 3) errs.push(returning ? 'Explain what needs to be reworked (comment is mandatory).' : 'A comment is required.');
    setErrors(errs);
    if (errs.length) return;
    const ok = transitionTask(task.id, tr.id, { photos, gps, signature: signature || undefined, comment: comment.trim() || undefined });
    if (ok) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size={showCapture ? 'lg' : 'md'}
      icon={returning ? MessageSquare : Send}
      title={`${tr.label} · ${task.code}`}
      description={task.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={returning ? 'danger' : 'primary'} onClick={submit}>{tr.label}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
          Required by workflow / category:
          {ev.photo && <Badge tone="blue" icon={<Camera size={11} />}>Photo</Badge>}
          {ev.gps && <Badge tone="blue" icon={<Crosshair size={11} />}>GPS</Badge>}
          {ev.signature && <Badge tone="blue" icon={<PenLine size={11} />}>Signature</Badge>}
          {commentRequired && <Badge tone="blue" icon={<MessageSquare size={11} />}>Comment</Badge>}
          {!ev.photo && !ev.gps && !ev.signature && !commentRequired && <span>nothing mandatory</span>}
        </div>
        {showCapture && (
          <>
            <Field label={<span className="inline-flex items-center gap-2">Photos {ev.photo ? '' : '(optional)'} <SimulatedBadge label="Simulated camera" /></span>} required={ev.photo}>
              <PhotoCapture value={photos} onChange={(v) => setPhotos(Array.isArray(v) ? (v as string[]) : [])} max={4} />
            </Field>
            <Field label="GPS location" required={ev.gps}>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" icon={Crosshair} onClick={captureGps}>{gps ? 'Re-capture' : 'Capture location'}</Button>
                {gps ? <span className="tabular text-xs text-ink-2">{gps.lat.toFixed(5)}, {gps.lng.toFixed(5)} · ±12 m</span> : <span className="text-xs text-ink-4">Not captured</span>}
                <SimulatedBadge label="Simulated GPS" />
              </div>
            </Field>
            {(ev.signature || submitting) && (
              <Field label={`Signature${ev.signature ? '' : ' (optional)'}`} required={ev.signature} hint="Customer / witness signs on screen">
                <SignaturePad value={signature} onChange={setSignature} height={120} />
              </Field>
            )}
          </>
        )}
        <Field label={returning ? 'What needs rework?' : 'Comment'} required={commentRequired}>
          <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={returning ? 'e.g. Photo does not show the planogram shelf — please retake with the full bay visible.' : 'Add a note for the reviewer'} />
        </Field>
        {errors.length > 0 && (
          <Callout tone="danger" title="Missing evidence">
            <ul className="list-disc pl-4">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
