/** Phase 11 §4.2d (P11-B192): the history of a record says that places were left out, only when the server says so. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { recordWorkflowViewSchema, type EntityRecord, type PublishedEntity } from './schemas';

const workflow = vi.fn();
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return { ...real, recordsApi: { ...real.recordsApi, workflow: () => workflow() } };
});
const { RecordWorkflow } = await import('./RecordsWorkspace');

const view = (over: object) =>
  recordWorkflowViewSchema.parse({
    workflowKey: 'asset_flow',
    workflowVersion: 1,
    state: { code: 'ACTIVE', labels: { en: 'Active' }, category: 'DONE', color: null },
    pendingApprovalRequestId: null,
    available: [],
    history: [
      { id: 'h1', action: 'activate', fromState: 'DRAFT', toState: 'ACTIVE', outcome: 'APPLIED', actorUserId: 'u', actorName: 'Asha', comment: null, evidence: { gps: null }, submissionId: null, approvalRequestId: null, workflowVersion: 1, createdAt: '2026-12-31T05:00:00.000Z' },
    ],
    ...over,
  });
const show = () => render(<RecordWorkflow entity={{ key: 'asset' } as PublishedEntity} record={{ id: 'r', version: 1 } as EntityRecord} states={new Map()} />);
beforeEach(() => void workflow.mockReset());

describe('places in the steps of a record', () => {
  it('left out by the server: the history says so', async () => {
    workflow.mockResolvedValue(view({ positionsHidden: true }));
    show();
    expect((await screen.findByTestId('places-hidden')).textContent).toBe('You can’t see the exact places here.');
    expect(screen.getByTestId('rec-history')).toBeTruthy();
  });
  it('nothing left out: no notice', async () => {
    workflow.mockResolvedValue(view({}));
    show();
    await screen.findByTestId('rec-history');
    expect(screen.queryByTestId('places-hidden')).toBeNull();
  });
});
