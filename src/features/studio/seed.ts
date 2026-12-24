/**
 * Seed data of the in-browser Phase 6 mock — the defaults every organization starts with (BUILD_GUIDE D.2, A2.1,
 * F.3.3). DATA, not code: tenants edit every value. The backend seeds the same lists (beatplan_back prisma seed);
 * keys follow the server's naming (`customer_category`, `missed_reason`, …).
 */
import { MASTERS_SEED } from '@/api/generated/masters-seed';
import type { Labels, StateCategory, WorkflowDefinition } from './schemas';

const L = (en: string, hi: string, mr: string): Labels => ({ en, hi, mr });

/**
 * Default masters + terminology catalogue: generated from beatplan_back/prisma/seed-masters.ts by `npm run gen:api`,
 * so the mock seeds exactly the server's list keys, value codes and term keys.
 */
export const MASTER_SEED = MASTERS_SEED.masters;
export const TERM_CATALOGUE = MASTERS_SEED.terms;

/** Workspace terminology keys (camelCase) → catalogue keys. */
export const WS_TERM_KEYS: Record<string, string> = { beatPlan: 'beat_plan' };

type S = { key: string; en: string; hi: string; mr: string; category: StateCategory; color: string; initial?: boolean; terminal?: boolean };
type T = { key: string; en: string; hi: string; mr: string; from: string[]; to: string; comment?: boolean; photo?: boolean; gps?: boolean };

/** §11.5 shape: one transition per `from` state + action (the same action from several states = several transitions). */
function wf(states: S[], transitions: T[]): WorkflowDefinition {
  return {
    states: states.map((s) => ({ code: s.key, category: s.category, labels: L(s.en, s.hi, s.mr), color: s.color, ...(s.initial ? { initial: true } : {}), ...(s.terminal ? { terminal: true } : {}) })),
    transitions: transitions.flatMap((t) =>
      t.from.map((from) => ({
        from,
        to: t.to,
        action: t.key,
        labels: L(t.en, t.hi, t.mr),
        ...(t.photo || t.gps || t.comment ? { evidence: { ...(t.photo ? { photo: true } : {}), ...(t.gps ? { gps: true } : {}), ...(t.comment ? { comment: true } : {}) } } : {}),
      })),
    ),
  };
}

/** Marks the given actions `reasonRequired`. */
function wfReason(w: WorkflowDefinition, actions: string[]): WorkflowDefinition {
  return { ...w, transitions: w.transitions.map((t) => (actions.includes(t.action) ? { ...t, reasonRequired: true } : t)) };
}

const C = { open: '#64748b', blue: '#2563eb', amber: '#d97706', green: '#16a34a', red: '#dc2626', violet: '#7c3aed' };

/** F.3.3 default workflows (tenant-editable; consumers arrive in Phases 7–9). */
export const WORKFLOW_SEED: { key: string; labels: Labels; entityKey: string; body: WorkflowDefinition }[] = [
  {
    key: 'beat_plan',
    labels: L('Beat plan', 'बीट योजना', 'बीट योजना'),
    entityKey: 'beat_plan',
    body: wf(
      [
        { key: 'DRAFT', en: 'Draft', hi: 'ड्राफ़्ट', mr: 'मसुदा', category: 'OPEN', color: C.open, initial: true },
        { key: 'SUBMITTED', en: 'Submitted', hi: 'जमा', mr: 'सादर', category: 'IN_PROGRESS', color: C.blue },
        { key: 'PENDING_APPROVAL', en: 'Pending approval', hi: 'स्वीकृति लंबित', mr: 'मंजुरी प्रलंबित', category: 'IN_PROGRESS', color: C.amber },
        { key: 'APPROVED', en: 'Approved', hi: 'स्वीकृत', mr: 'मंजूर', category: 'IN_PROGRESS', color: C.green },
        { key: 'PUBLISHED', en: 'Published', hi: 'प्रकाशित', mr: 'प्रकाशित', category: 'IN_PROGRESS', color: C.green },
        { key: 'IN_PROGRESS', en: 'In progress', hi: 'जारी', mr: 'सुरू आहे', category: 'IN_PROGRESS', color: C.blue },
        { key: 'COMPLETED', en: 'Completed', hi: 'पूर्ण', mr: 'पूर्ण', category: 'DONE', color: C.green, terminal: true },
        { key: 'REJECTED', en: 'Rejected', hi: 'अस्वीकृत', mr: 'नाकारले', category: 'IN_PROGRESS', color: C.red },
        { key: 'REVISION_REQUIRED', en: 'Revision required', hi: 'संशोधन आवश्यक', mr: 'दुरुस्ती आवश्यक', category: 'OPEN', color: C.amber },
        { key: 'LOCKED', en: 'Locked', hi: 'लॉक', mr: 'लॉक', category: 'IN_PROGRESS', color: C.violet },
        { key: 'CANCELLED', en: 'Cancelled', hi: 'रद्द', mr: 'रद्द', category: 'CANCELLED', color: C.red, terminal: true },
      ],
      [
        { key: 'submit', en: 'Submit', hi: 'जमा करें', mr: 'सादर करा', from: ['DRAFT'], to: 'SUBMITTED' },
        { key: 'request_approval', en: 'Send for approval', hi: 'स्वीकृति हेतु भेजें', mr: 'मंजुरीसाठी पाठवा', from: ['SUBMITTED'], to: 'PENDING_APPROVAL' },
        { key: 'approve', en: 'Approve', hi: 'स्वीकृत करें', mr: 'मंजूर करा', from: ['PENDING_APPROVAL'], to: 'APPROVED' },
        { key: 'reject', en: 'Reject', hi: 'अस्वीकार करें', mr: 'नाकारा', from: ['PENDING_APPROVAL'], to: 'REJECTED', comment: true },
        { key: 'request_revision', en: 'Ask for revision', hi: 'संशोधन माँगें', mr: 'दुरुस्ती मागवा', from: ['REJECTED'], to: 'REVISION_REQUIRED', comment: true },
        { key: 'reopen', en: 'Back to draft', hi: 'ड्राफ़्ट में वापस', mr: 'मसुद्यात परत', from: ['REVISION_REQUIRED'], to: 'DRAFT' },
        { key: 'publish', en: 'Publish', hi: 'प्रकाशित करें', mr: 'प्रकाशित करा', from: ['APPROVED'], to: 'PUBLISHED' },
        { key: 'lock', en: 'Lock', hi: 'लॉक करें', mr: 'लॉक करा', from: ['PUBLISHED'], to: 'LOCKED' },
        { key: 'start', en: 'Start', hi: 'शुरू करें', mr: 'सुरू करा', from: ['PUBLISHED', 'LOCKED'], to: 'IN_PROGRESS' },
        { key: 'complete', en: 'Complete', hi: 'पूर्ण करें', mr: 'पूर्ण करा', from: ['IN_PROGRESS'], to: 'COMPLETED' },
        { key: 'cancel', en: 'Cancel', hi: 'रद्द करें', mr: 'रद्द करा', from: ['DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED'], to: 'CANCELLED', comment: true },
      ],
    ),
  },
  {
    key: 'visit',
    labels: L('Visit', 'विज़िट', 'भेट'),
    entityKey: 'visit',
    // §11.7.4 visit workflow v2 (seed-catalogue VISIT_WORKFLOW): UNPLANNED is an entry state (no transition leads to
    // it: a visit created on the spot); reschedule requests and cancellations need a reason.
    body: wfReason(
      wf(
        [
          { key: 'PLANNED', en: 'Planned', hi: 'नियोजित', mr: 'नियोजित', category: 'OPEN', color: C.open, initial: true },
          { key: 'UNPLANNED', en: 'Unplanned', hi: 'अनियोजित', mr: 'अनियोजित', category: 'OPEN', color: C.violet },
          { key: 'RESCHEDULE_REQUESTED', en: 'Reschedule requested', hi: 'पुनर्निर्धारण अनुरोध', mr: 'पुन्हा वेळ विनंती', category: 'OPEN', color: C.amber },
          { key: 'IN_PROGRESS', en: 'In progress', hi: 'जारी', mr: 'सुरू आहे', category: 'IN_PROGRESS', color: C.blue },
          { key: 'COMPLETED', en: 'Completed', hi: 'पूर्ण', mr: 'पूर्ण', category: 'DONE', color: C.green, terminal: true },
          { key: 'MISSED', en: 'Missed', hi: 'छूट गई', mr: 'चुकलेली', category: 'CANCELLED', color: C.red, terminal: true },
          { key: 'CANCELLED', en: 'Cancelled', hi: 'रद्द', mr: 'रद्द', category: 'CANCELLED', color: C.red, terminal: true },
        ],
        [
          { key: 'check_in', en: 'Check in', hi: 'चेक-इन', mr: 'चेक-इन', from: ['PLANNED', 'UNPLANNED', 'RESCHEDULE_REQUESTED'], to: 'IN_PROGRESS' },
          { key: 'complete', en: 'Complete', hi: 'पूर्ण करें', mr: 'पूर्ण करा', from: ['IN_PROGRESS'], to: 'COMPLETED' },
          { key: 'mark_missed', en: 'Mark missed', hi: 'छूटी चिह्नित करें', mr: 'चुकली म्हणून नोंदवा', from: ['PLANNED'], to: 'MISSED' },
          { key: 'request_reschedule', en: 'Request reschedule', hi: 'पुनर्निर्धारण माँगें', mr: 'पुन्हा वेळ मागा', from: ['PLANNED'], to: 'RESCHEDULE_REQUESTED' },
          { key: 'cancel', en: 'Cancel', hi: 'रद्द करें', mr: 'रद्द करा', from: ['PLANNED', 'RESCHEDULE_REQUESTED'], to: 'CANCELLED' },
        ],
      ),
      ['request_reschedule', 'cancel'],
    ),
  },
  {
    key: 'task',
    labels: L('Task', 'कार्य', 'काम'),
    entityKey: 'task',
    body: wf(
      [
        { key: 'OPEN', en: 'Open', hi: 'खुला', mr: 'खुले', category: 'OPEN', color: C.open, initial: true },
        { key: 'ACCEPTED', en: 'Accepted', hi: 'स्वीकार', mr: 'स्वीकारले', category: 'IN_PROGRESS', color: C.blue },
        { key: 'IN_PROGRESS', en: 'In progress', hi: 'जारी', mr: 'सुरू आहे', category: 'IN_PROGRESS', color: C.blue },
        { key: 'SUBMITTED', en: 'Submitted', hi: 'जमा', mr: 'सादर', category: 'IN_PROGRESS', color: C.amber },
        { key: 'RETURNED', en: 'Returned', hi: 'लौटाया', mr: 'परत पाठवले', category: 'IN_PROGRESS', color: C.red },
        { key: 'CLOSED', en: 'Closed', hi: 'बंद', mr: 'बंद', category: 'DONE', color: C.green, terminal: true },
      ],
      [
        { key: 'accept', en: 'Accept', hi: 'स्वीकार करें', mr: 'स्वीकारा', from: ['OPEN'], to: 'ACCEPTED' },
        { key: 'start', en: 'Start', hi: 'शुरू करें', mr: 'सुरू करा', from: ['ACCEPTED', 'RETURNED'], to: 'IN_PROGRESS' },
        { key: 'submit', en: 'Submit', hi: 'जमा करें', mr: 'सादर करा', from: ['IN_PROGRESS'], to: 'SUBMITTED', photo: true },
        { key: 'return', en: 'Return', hi: 'लौटाएँ', mr: 'परत पाठवा', from: ['SUBMITTED'], to: 'RETURNED', comment: true },
        { key: 'close', en: 'Close', hi: 'बंद करें', mr: 'बंद करा', from: ['SUBMITTED'], to: 'CLOSED' },
      ],
    ),
  },
  {
    key: 'expense_claim',
    labels: L('Expense claim', 'व्यय दावा', 'खर्च दावा'),
    entityKey: 'claim',
    body: wf(
      [
        { key: 'DRAFT', en: 'Draft', hi: 'ड्राफ़्ट', mr: 'मसुदा', category: 'OPEN', color: C.open, initial: true },
        { key: 'SUBMITTED', en: 'Submitted', hi: 'जमा', mr: 'सादर', category: 'IN_PROGRESS', color: C.amber },
        { key: 'APPROVED', en: 'Approved', hi: 'स्वीकृत', mr: 'मंजूर', category: 'IN_PROGRESS', color: C.green },
        { key: 'REJECTED', en: 'Rejected', hi: 'अस्वीकृत', mr: 'नाकारले', category: 'CANCELLED', color: C.red, terminal: true },
        { key: 'RETURNED', en: 'Returned', hi: 'लौटाया', mr: 'परत पाठवले', category: 'OPEN', color: C.amber },
        { key: 'EXPORTED', en: 'Exported', hi: 'निर्यातित', mr: 'निर्यात केले', category: 'DONE', color: C.green, terminal: true },
      ],
      [
        { key: 'submit', en: 'Submit', hi: 'जमा करें', mr: 'सादर करा', from: ['DRAFT', 'RETURNED'], to: 'SUBMITTED' },
        { key: 'approve', en: 'Approve', hi: 'स्वीकृत करें', mr: 'मंजूर करा', from: ['SUBMITTED'], to: 'APPROVED' },
        { key: 'reject', en: 'Reject', hi: 'अस्वीकार करें', mr: 'नाकारा', from: ['SUBMITTED'], to: 'REJECTED', comment: true },
        { key: 'return', en: 'Return', hi: 'लौटाएँ', mr: 'परत पाठवा', from: ['SUBMITTED'], to: 'RETURNED', comment: true },
        { key: 'export', en: 'Export', hi: 'निर्यात करें', mr: 'निर्यात करा', from: ['APPROVED'], to: 'EXPORTED' },
      ],
    ),
  },
  {
    key: 'customer_verification',
    labels: L('Customer verification', 'ग्राहक सत्यापन', 'ग्राहक पडताळणी'),
    entityKey: 'customer',
    body: wf(
      [
        { key: 'PENDING_VERIFICATION', en: 'Pending verification', hi: 'सत्यापन लंबित', mr: 'पडताळणी प्रलंबित', category: 'OPEN', color: C.amber, initial: true },
        { key: 'VERIFIED', en: 'Verified', hi: 'सत्यापित', mr: 'पडताळले', category: 'DONE', color: C.green, terminal: true },
        { key: 'REJECTED', en: 'Rejected', hi: 'अस्वीकृत', mr: 'नाकारले', category: 'CANCELLED', color: C.red, terminal: true },
      ],
      [
        { key: 'verify', en: 'Verify', hi: 'सत्यापित करें', mr: 'पडताळा', from: ['PENDING_VERIFICATION'], to: 'VERIFIED' },
        { key: 'reject', en: 'Reject', hi: 'अस्वीकार करें', mr: 'नाकारा', from: ['PENDING_VERIFICATION'], to: 'REJECTED', comment: true },
      ],
    ),
  },
  {
    key: 'work_order',
    labels: L('Work order', 'कार्य आदेश', 'कार्य आदेश'),
    entityKey: 'work_order',
    body: wf(
      [
        { key: 'TRAVEL', en: 'Travel', hi: 'यात्रा', mr: 'प्रवास', category: 'OPEN', color: C.open, initial: true },
        { key: 'STARTED', en: 'Started', hi: 'शुरू', mr: 'सुरू', category: 'IN_PROGRESS', color: C.blue },
        { key: 'ON_HOLD', en: 'On hold', hi: 'रुका हुआ', mr: 'थांबवले', category: 'IN_PROGRESS', color: C.amber },
        { key: 'COMPLETED', en: 'Completed', hi: 'पूर्ण', mr: 'पूर्ण', category: 'DONE', color: C.green, terminal: true },
      ],
      [
        { key: 'start', en: 'Start', hi: 'शुरू करें', mr: 'सुरू करा', from: ['TRAVEL'], to: 'STARTED', gps: true },
        { key: 'hold', en: 'Hold', hi: 'रोकें', mr: 'थांबवा', from: ['STARTED'], to: 'ON_HOLD', comment: true },
        { key: 'resume', en: 'Resume', hi: 'फिर शुरू करें', mr: 'पुन्हा सुरू करा', from: ['ON_HOLD'], to: 'STARTED' },
        { key: 'complete', en: 'Complete', hi: 'पूर्ण करें', mr: 'पूर्ण करा', from: ['STARTED'], to: 'COMPLETED', photo: true },
      ],
    ),
  },
];

/** Core objects that take tenant custom fields (§2 `custom_field_schemas`). */
