/**
 * Phase 9 final backend head (§11.13) — web wiring: task escalation (history level, 409 NO_ESCALATION_TARGET words),
 * approval inbox facts in words, the full notification catalogue, SKIPPED_STALE, future policy flags.
 */
import { describe, expect, it } from 'vitest';
import { hasMessage } from '@/i18n';
import { ApiError } from '@/api/errors';
import { errorMessage } from '@/features/platform/errors';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import { factsBesideTitle, factsText, masterOfFact, partsTitle, titleText } from '@/features/approvals/facts';
import { fieldLabel, sectionLabel } from '@/features/rbac/policyText';
import { isFuturePolicyField, toFieldMeta } from '@/features/rbac/policy';
import { escalationText } from './Tasks';
import { notificationText } from './Notifications';
import { visitsDoneText } from './visitsText';
import { SUPPRESSED_REASONS, type TaskHistory } from './schemas';

const h = (id: string, action: string | null, kind = 'TRANSITION', extra: Record<string, unknown> = {}): TaskHistory =>
  ({ id, kind, action, fromState: 'OPEN', toState: 'OPEN', comment: null, evidence: {}, actorUserId: null, actorName: null, source: 'WEB', at: '2026-12-22T10:00:00.000Z', ...extra }) as TaskHistory;

describe('§11.13 task escalation', () => {
  it('§11.14: escalation rows name who it went to and the level from the server fields', () => {
    expect(escalationText(h('a', 'accept'))).toBeNull();
    expect(escalationText(h('b', 'escalate', 'TRANSITION', { escalatedTo: 'u-9', escalatedToName: 'Meera S', level: 2 }))).toBe('escalated to Meera S (level 2)');
    expect(escalationText(h('c', 'escalate', 'TRANSITION', { escalatedTo: 'u-9', escalatedToName: null, level: 1 }))).toBe('escalated to level 1');
  });
  it('409 NO_ESCALATION_TARGET reads as words', () => {
    const e = new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'NO_ESCALATION_TARGET', level: 1 } });
    expect(errorMessage(e)).toMatch(/nobody above to escalate/);
  });
});

describe('§11.13 approval inbox facts', () => {
  const fmt = {
    date: (v: string | null | undefined) => `D(${v})`,
    dateTime: (v: string | null | undefined) => `DT(${v})`,
    range: (a: string, b: string) => `${a}..${b}`,
    num: (n: number | null | undefined) => String(n),
  };
  const facts = { leaveTypeCode: null, from: null, to: null, date: null, days: null, kindCode: null, reasonCode: null, categoryCode: null, purposeCode: null, dueAt: null, number: null };
  it('master codes become names, dates use the org format, no raw codes or ISO dates', () => {
    const names = { leave_type: new Map([['CASUAL', 'Casual leave']]), attendance_correction_reason: new Map([['FORGOT', 'Forgot to mark']]) };
    expect(factsText({ entityKey: 'leave_request', facts: { ...facts, leaveTypeCode: 'CASUAL', from: '2026-12-22', to: '2026-12-24', days: 3 } }, names, fmt)).toBe(
      'Casual leave · 2026-12-22..2026-12-24 · 3 days',
    );
    expect(factsText({ entityKey: 'leave_request', facts: { ...facts, leaveTypeCode: 'CASUAL', from: '2026-12-22', to: '2026-12-22', days: 1 } }, names, fmt)).toBe(
      'Casual leave · D(2026-12-22) · 1 day',
    );
    const corr = factsText({ entityKey: 'attendance_correction', facts: { ...facts, kindCode: 'MISSED_CHECK_OUT', date: '2026-12-20', reasonCode: 'FORGOT' } }, names, fmt);
    expect(corr).toContain('D(2026-12-20)');
    expect(corr).toContain('Forgot to mark');
    expect(corr).not.toContain('FORGOT');
    expect(corr).not.toContain('MISSED_CHECK_OUT');
    // unknown names fall back to a readable form; due dates are formatted
    expect(factsText({ entityKey: 'task', facts: { ...facts, categoryCode: 'SHELF_AUDIT', dueAt: '2026-12-23T12:30:00.000Z' } }, {}, fmt)).toBe('Shelf audit · due DT(2026-12-23T12:30:00.000Z)');
    expect(factsText({ entityKey: 'x', facts: null }, {}, fmt)).toBe('');
  });
  it('each code reads from its master list', () => {
    expect(masterOfFact('leave_request', 'leaveTypeCode')).toBe('leave_type');
    expect(masterOfFact('visit', 'purposeCode')).toBe('visit_purpose');
    expect(masterOfFact('attendance_correction', 'reasonCode')).toBe('attendance_correction_reason');
    expect(masterOfFact('task', 'categoryCode')).toBe('task_category');
    expect(masterOfFact('expense_claim', 'categoryCode')).toBeNull();
  });
  it('sim run 2: a raw title reads as words for every approval type — one date for one day, master names for codes', () => {
    const names = { leave_type: new Map([['CASUAL', 'Casual leave']]), attendance_correction_reason: new Map([['FORGOT', 'Forgot to mark']]), task_category: new Map([['SHELF_AUDIT', 'Shelf audit']]) };
    const leave = { entityKey: 'leave_request', facts: { ...facts, leaveTypeCode: 'CASUAL', from: '2026-12-30', to: '2026-12-30', days: 1 } };
    expect(titleText('CASUAL · 2026-12-30–2026-12-30', leave, names, fmt)).toBe('Casual leave · D(2026-12-30)');
    expect(titleText('CASUAL · 2026-12-22–2026-12-24', leave, names, fmt)).toBe('Casual leave · 2026-12-22..2026-12-24');
    expect(titleText('CASUAL · 2026-12-22 - 2026-12-24', leave, names, fmt)).toBe('Casual leave · 2026-12-22..2026-12-24');
    // no name loaded yet: a readable form of the code, never the code
    expect(titleText('CASUAL · 2026-12-30–2026-12-30', leave, {}, fmt)).toBe('Casual · D(2026-12-30)');
    expect(titleText('Asha Patil · FORGOT · 2026-12-20', { entityKey: 'attendance_correction', facts: { ...facts, reasonCode: 'FORGOT', date: '2026-12-20' } }, names, fmt)).toBe('Asha Patil · Forgot to mark · D(2026-12-20)');
    expect(titleText('SHELF_AUDIT · T-0042', { entityKey: 'task', facts: { ...facts, categoryCode: 'SHELF_AUDIT' } }, names, fmt)).toBe('Shelf audit · T-0042');
    // titles already in words (person names, claim numbers) stay as written
    expect(titleText('Asha Patil', leave, names, fmt)).toBe('Asha Patil');
    expect(titleText('EXP-2026-0007', { entityKey: 'expense_claim', facts: { ...facts, number: 'EXP-2026-0007' } }, names, fmt)).toBe('EXP-2026-0007');
    // the facts line under the title does not repeat what the title says
    expect(factsBesideTitle('Casual leave · D(2026-12-30) · 1 day', 'Casual leave · D(2026-12-30)')).toBe('1 day');
  });
  it('§11.11: titleParts build the title — person, customer, number, names of codes, the period by its kind; typed text wins', () => {
    const names = { leave_type: new Map([['CASUAL', 'Casual leave']]), visit_purpose: new Map([['AUDIT', 'Shelf audit']]) };
    const f = { ...fmt, period: (kind: string | null | undefined, a: string, b: string) => `${kind}(${a}..${b})` };
    const tp = { personName: 'Asha Patil', customerName: null, number: null, periodKind: null, text: null };
    const leave = { entityKey: 'leave_request', facts: { ...facts, leaveTypeCode: 'CASUAL' }, period: { start: '2026-12-30', end: '2026-12-30', label: '' } };
    expect(partsTitle({ ...leave, titleParts: { ...tp, periodKind: 'RANGE' } }, names, f, 'Leave request')).toBe('Asha Patil · Casual leave · D(2026-12-30)');
    expect(partsTitle({ ...leave, period: { start: '2026-12-22', end: '2026-12-24', label: '' }, titleParts: { ...tp, periodKind: 'RANGE' } }, names, f, 'Leave request')).toBe('Asha Patil · Casual leave · 2026-12-22..2026-12-24');
    const plan = { entityKey: 'plan', facts, period: { start: '2026-12-21', end: '2026-12-27', label: '' } };
    expect(partsTitle({ ...plan, titleParts: { ...tp, periodKind: 'WEEK' } }, names, f, 'Plan')).toBe('Asha Patil · WEEK(2026-12-21..2026-12-27)');
    expect(partsTitle({ ...plan, period: { start: '2026-12-23', end: '2026-12-23', label: '' }, titleParts: { ...tp, periodKind: 'DAY' } }, names, f, 'Plan')).toBe('Asha Patil · D(2026-12-23)');
    expect(partsTitle({ entityKey: 'visit', facts: { ...facts, purposeCode: 'AUDIT' }, titleParts: { ...tp, customerName: 'Shree Traders' } }, names, f, 'Visit')).toBe('Asha Patil · Shree Traders · Shelf audit');
    expect(partsTitle({ entityKey: 'expense_claim', facts, titleParts: { ...tp, number: 'EXP-2026-0007' } }, names, f, 'Expense claim')).toBe('Asha Patil · EXP-2026-0007');
    // a title the person typed is theirs, as written; nothing known → the entity's name; older servers → null (titleText)
    expect(partsTitle({ entityKey: 'task', facts, titleParts: { ...tp, text: 'Fix the shelf at Shree Traders' } }, names, f, 'Task')).toBe('Fix the shelf at Shree Traders');
    expect(partsTitle({ entityKey: 'asset', facts, titleParts: { ...tp, personName: null } }, names, f, 'Asset')).toBe('Asset');
    expect(partsTitle({ entityKey: 'asset', facts }, names, f, 'Asset')).toBeNull();
  });
});

describe('§11.14 notification texts', () => {
  it('the current language wins over the stored recipient text; older rows fall back', () => {
    const n = { title: 'Leave approved', body: 'Casual 22 Dec', titleLabels: { en: 'Leave approved', hi: 'छुट्टी स्वीकृत' }, bodyLabels: { en: 'Casual 22 Dec', hi: 'आकस्मिक 22 दिस' } };
    expect(notificationText(n, 'hi')).toEqual({ title: 'छुट्टी स्वीकृत', body: 'आकस्मिक 22 दिस' });
    expect(notificationText(n, 'mr')).toEqual({ title: 'Leave approved', body: 'Casual 22 Dec' });
    expect(notificationText({ title: 'T', body: 'B', titleLabels: {}, bodyLabels: {} }, 'hi')).toEqual({ title: 'T', body: 'B' });
  });
});

describe('§11.13 notifications and policy', () => {
  it('SKIPPED_STALE is a known suppressed reason with words', () => {
    expect(SUPPRESSED_REASONS).toContain('SKIPPED_STALE');
    expect(hasMessage('p9.suppressed.SKIPPED_STALE')).toBe(true);
  });
  it('the future flags (six new + visit.customerOtp) are marked, read without "(future)", and default off; staleAfterHours is a normal number field', () => {
    const FUTURE = ['attendance.faceMatch', 'notification.digest', 'tasks.autoEscalate', 'tasks.recurring', 'tasks.subTasks', 'tracking.routePlayback', 'visit.customerOtp'];
    // §11.14: future flags come from the server (`PolicyFieldView.future`, also in the generated seed); no label parsing.
    const fields = SERVER_SEED.policyFields.map((f) => toFieldMeta(f));
    expect(
      SERVER_SEED.policyFields
        .filter((f) => f.future)
        .map((f) => f.path)
        .sort(),
    ).toEqual(FUTURE);
    // The field view wins over the seed fallback; without it the seed decides.
    const face = SERVER_SEED.policyFields.find((f) => f.path === 'attendance.faceMatch')!;
    expect(toFieldMeta({ ...face, future: false }).future).toBe(false);
    expect(toFieldMeta({ ...face, future: undefined }).future).toBe(true);
    const future = fields.filter(isFuturePolicyField);
    expect(future.map((f) => f.path).sort()).toEqual([
      'attendance.faceMatch',
      'notification.digest',
      'tasks.autoEscalate',
      'tasks.recurring',
      'tasks.subTasks',
      'tracking.routePlayback',
      'visit.customerOtp',
    ]);
    for (const f of future) {
      expect(f.default).toBe(false);
      expect(fieldLabel(f)).not.toMatch(/future/i);
    }
    const stale = fields.find((f) => f.path === 'notification.staleAfterHours')!;
    expect(stale).toMatchObject({ kind: 'number', min: 1, max: 168, default: 24, unit: 'h' });
    expect(isFuturePolicyField(stale)).toBe(false);
    // every section has words
    for (const s of new Set(fields.map((f) => f.section))) expect(hasMessage(`rbac.policy.section.${s}`), s).toBe(true);
    expect(sectionLabel('tasks')).not.toBe('tasks');
  });
});

describe('sim run 2: visits done of planned, unplanned apart', () => {
  it('progress counts planned visits only; unplanned ones are named apart; older servers read done of planned', () => {
    expect(visitsDoneText({ planned: 13, plannedDone: 8, unplannedDone: 2 }, 10)).toBe('8 of 13 planned, 2 unplanned');
    expect(visitsDoneText({ planned: 13, plannedDone: 8, unplannedDone: 0 }, 8)).toBe('8 of 13 planned');
    expect(visitsDoneText({ planned: 0, plannedDone: 0, unplannedDone: 3 }, 3)).toBe('No plan, 3 unplanned');
    expect(visitsDoneText({ planned: 0, plannedDone: 0, unplannedDone: 0 }, 0)).toBe('0 of 0 planned');
    expect(visitsDoneText({ planned: 5 }, 4)).toBe('4 of 5 planned');
  });
});

