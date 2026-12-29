/** Phase 11 §6 (W4): what the list shows for each state of an export job, and what the person may do with it. */
import { describe, expect, it } from 'vitest';
import { actionsOf, pollDelay, progressOf, quotaOf, stageOf } from './model';
import type { ExportJob } from './schemas';

const NOW = Date.parse('2027-01-11T10:00:00.000Z');
const job = (p: Partial<ExportJob> = {}): ExportJob => ({
  id: 'j1',
  source: { list: 'CUSTOMERS' },
  info: [],
  canRepeat: true,
  title: 'Customers',
  format: 'CSV',
  status: 'RUNNING',
  reason: null,
  rows: 500,
  totalRows: 2000,
  totalEstimated: false,
  orderApplied: 'REQUESTED',
  sizeBytes: null,
  fileName: 'customers-2027-01-11.csv',
  createdAt: '2027-01-11T09:59:00.000Z',
  startedAt: '2027-01-11T09:59:10.000Z',
  finishedAt: null,
  expiresAt: null,
  ...p,
});

describe('stageOf', () => {
  it('follows the server status', () => {
    for (const s of ['QUEUED', 'RUNNING', 'READY', 'EXPIRED', 'FAILED', 'CANCELLED'] as const) expect(stageOf(job({ status: s, expiresAt: '2027-01-18T10:00:00.000Z' }), NOW)).toBe(s);
  });
  it('a READY file past its expiry reads as expired before the server says so', () => {
    expect(stageOf(job({ status: 'READY', expiresAt: '2027-01-11T09:00:00.000Z' }), NOW)).toBe('EXPIRED');
  });
  it('waiting on a busy database only when the server says so, in the queue or running; never guessed', () => {
    expect(stageOf(job({ waiting: 'DATABASE_BUSY' }), NOW)).toBe('BUSY');
    expect(stageOf(job({ status: 'QUEUED', waiting: 'DATABASE_BUSY' }), NOW)).toBe('BUSY');
    expect(stageOf(job({ waiting: null }), NOW)).toBe('RUNNING');
    expect(stageOf(job({ waiting: 'SOMETHING_NEW' }), NOW)).toBe('RUNNING');
    expect(stageOf(job({ status: 'READY', waiting: 'DATABASE_BUSY', expiresAt: '2027-01-18T10:00:00.000Z' }), NOW)).toBe('READY');
  });
});

describe('pollDelay', () => {
  it('3 s while a job waits or runs, 30 s otherwise, none without jobs to watch', () => {
    expect(pollDelay([job({ status: 'READY' }), job({ status: 'QUEUED' })])).toBe(3000);
    expect(pollDelay([job({ status: 'READY' })])).toBe(30000);
  });
});

describe('progressOf', () => {
  it('a share of the counted rows; an estimate says so; no total, no share', () => {
    expect(progressOf(job())).toEqual({ pct: 25, rows: 500, total: 2000, estimated: false });
    expect(progressOf(job({ totalEstimated: true, rows: 2500 }))).toEqual({ pct: 99, rows: 2500, total: 2000, estimated: true });
    expect(progressOf(job({ totalRows: null }))).toEqual({ pct: null, rows: 500, total: null, estimated: false });
    expect(progressOf(job({ totalRows: 0, rows: 0 }))).toEqual({ pct: null, rows: 0, total: 0, estimated: false });
  });
});

describe('actionsOf', () => {
  it('cancel while waiting or running; download only when ready; create again once finished and while the list exists', () => {
    expect(actionsOf(job({ status: 'FAILED', canRepeat: false }), NOW)).toEqual({ cancel: false, download: false, repeat: false });
    expect(actionsOf(job({ status: 'QUEUED' }), NOW)).toEqual({ cancel: true, download: false, repeat: false });
    expect(actionsOf(job(), NOW)).toEqual({ cancel: true, download: false, repeat: false });
    expect(actionsOf(job({ status: 'READY', expiresAt: '2027-01-18T10:00:00.000Z' }), NOW)).toEqual({ cancel: false, download: true, repeat: true });
    for (const s of ['EXPIRED', 'FAILED', 'CANCELLED'] as const) expect(actionsOf(job({ status: s }), NOW)).toEqual({ cancel: false, download: false, repeat: true });
    expect(actionsOf(job({ status: 'READY', expiresAt: '2027-01-11T09:00:00.000Z' }), NOW)).toEqual({ cancel: false, download: false, repeat: true });
  });
});

describe('quotaOf', () => {
  it('rows left this month (waiting and running jobs included by the server); no limit', () => {
    expect(quotaOf({ used: 400, limit: 1000 }, 500)).toEqual({ unlimited: false, used: 400, limit: 1000, left: 600, enough: true });
    expect(quotaOf({ used: 800, limit: 1000 }, 500)).toMatchObject({ left: 200, enough: false });
    expect(quotaOf({ used: 1200, limit: 1000 }, 1)).toMatchObject({ left: 0, enough: false });
    expect(quotaOf({ used: 10, limit: null }, 500)).toEqual({ unlimited: true, used: 10, limit: null, left: null, enough: true });
  });
});
