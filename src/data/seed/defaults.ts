import type { ApprovalLevelDef, ApprovalRule, ChannelConfig, ConditionRow, ExpensePolicy, Holiday, KpiDef, LeaveType, NotificationEvent, TaskCategory } from '@/types';
import { compileConditions } from '@/lib/jsonlogic';

const UPDATED = '2026-09-18T08:30:00.000Z';

const lvl = (levelNo: number, upLevels: number, slaHours: number, onSlaBreach: ApprovalLevelDef['onSlaBreach'] = 'ESCALATE_NEXT', quorum: 'ANY' | 'ALL' = 'ANY'): ApprovalLevelDef => ({
  id: `lvl_${levelNo}_${upLevels}_${slaHours}`,
  levelNo,
  approverType: 'BACK_TRAVERSAL',
  upLevels,
  quorum,
  slaHours,
  onSlaBreach,
});

function rule(
  id: string,
  name: string,
  requestType: ApprovalRule['requestType'],
  description: string,
  priority: number,
  conditions: ConditionRow[],
  levels: ApprovalLevelDef[],
  combinator: 'and' | 'or' = 'and',
): ApprovalRule {
  return {
    id,
    name,
    requestType,
    description,
    combinator,
    conditions,
    condition: compileConditions(conditions, combinator),
    priority,
    levels,
    allowDelegation: true,
    fallbackToOrgAdmin: true,
    isActive: true,
    updatedAt: UPDATED,
  };
}

const cond = (field: string, operator: ConditionRow['operator'], value: string): ConditionRow => ({ id: `c_${field}_${operator}_${value}`, field, operator, value });

export function defaultApprovalRules(financeRoleId: string): ApprovalRule[] {
  return [
    rule('rule_leave_short', 'Short leave (≤ 3 days)', 'LEAVE', 'Direct manager approves short leave.', 10, [cond('days', '<=', '3')], [lvl(1, 1, 24, 'REMIND')]),
    rule('rule_leave_long', 'Long leave (> 3 days)', 'LEAVE', 'Manager, then manager’s manager.', 20, [cond('days', '>', '3')], [lvl(1, 1, 24), lvl(2, 2, 48, 'ESCALATE_ORG_ADMIN')]),
    rule('rule_att', 'Missed-punch correction', 'ATTENDANCE_CORRECTION', 'Direct manager validates corrections within the policy window.', 100, [], [lvl(1, 1, 24)]),
    rule('rule_cust_a', 'A-class customer onboarding', 'CUSTOMER_ONBOARDING', 'High-value customers need two levels.', 10, [cond('category', '==', 'A')], [lvl(1, 1, 48), lvl(2, 2, 48)]),
    rule('rule_cust', 'Customer onboarding verification', 'CUSTOMER_ONBOARDING', 'Mobile-onboarded customers are verified by the manager.', 100, [], [lvl(1, 1, 48)]),
    rule(
      'rule_exp_high',
      'High-value claims (> ₹5,000)',
      'EXPENSE',
      'Back-traversal two levels up, then Finance (ALL quorum).',
      10,
      [cond('amount', '>', '5000')],
      [lvl(1, 1, 48), lvl(2, 2, 48), { id: 'lvl_fin', levelNo: 3, approverType: 'ROLE', upLevels: 0, roleId: financeRoleId, quorum: 'ALL', slaHours: 72, onSlaBreach: 'ESCALATE_ORG_ADMIN' }],
    ),
    rule('rule_exp', 'Claims up to ₹5,000', 'EXPENSE', 'Direct manager approves routine claims.', 20, [cond('amount', '<=', '5000')], [lvl(1, 1, 48)]),
    rule('rule_order_high', 'Large orders (> ₹50,000)', 'ORDER', 'Area and zonal manager both approve.', 10, [cond('amount', '>', '50000')], [lvl(1, 1, 12), lvl(2, 2, 24)]),
    rule('rule_order', 'Orders — direct manager', 'ORDER', 'Standard order approval.', 100, [], [lvl(1, 1, 12, 'REMIND')]),
    rule('rule_unplanned', 'Unplanned visit (policy-gated)', 'UNPLANNED_VISIT', 'Only applies when the visit policy requires approval for unplanned visits.', 100, [], [lvl(1, 1, 8, 'REMIND')]),
    rule('rule_task', 'Urgent task closure', 'TASK', 'Urgent tasks are closed only after manager approval.', 100, [cond('priority', '==', 'URGENT')], [lvl(1, 1, 24)]),
  ];
}

export const LEAVE_TYPES: LeaveType[] = [
  { code: 'CL', name: 'Casual leave', annualQuota: 12, accrual: 'MONTHLY', carryForward: false },
  { code: 'SL', name: 'Sick leave', annualQuota: 10, accrual: 'YEARLY', carryForward: false },
  { code: 'EL', name: 'Earned leave', annualQuota: 18, accrual: 'MONTHLY', carryForward: true },
  { code: 'LWP', name: 'Leave without pay', annualQuota: 0, accrual: 'NONE', carryForward: false },
];

export const EXPENSE_POLICIES: ExpensePolicy[] = [
  { grade: 'G1', daPerDay: 350, ratePerKmBike: 3.5, ratePerKmCar: 7, lodgingPerNight: 1500, clientMealCap: 400, miscCap: 300, receiptAbove: 250 },
  { grade: 'G2', daPerDay: 450, ratePerKmBike: 4, ratePerKmCar: 8, lodgingPerNight: 2000, clientMealCap: 600, miscCap: 400, receiptAbove: 300 },
  { grade: 'G3', daPerDay: 600, ratePerKmBike: 4.5, ratePerKmCar: 10, lodgingPerNight: 3000, clientMealCap: 1000, miscCap: 600, receiptAbove: 500 },
  { grade: 'G4', daPerDay: 800, ratePerKmBike: 5, ratePerKmCar: 12, lodgingPerNight: 4500, clientMealCap: 1500, miscCap: 1000, receiptAbove: 500 },
  { grade: 'G5', daPerDay: 1200, ratePerKmBike: 5, ratePerKmCar: 14, lodgingPerNight: 7000, clientMealCap: 2500, miscCap: 1500, receiptAbove: 1000 },
];

export const TASK_CATEGORIES: TaskCategory[] = [
  { id: 'tc_display', name: 'Merchandising / display', evidence: { photo: true, gps: true, signature: false, comment: false }, slaHours: 48 },
  { id: 'tc_collection', name: 'Collection follow-up', evidence: { photo: false, gps: true, signature: false, comment: true }, slaHours: 72 },
  { id: 'tc_complaint', name: 'Complaint resolution', evidence: { photo: true, gps: true, signature: true, comment: true }, slaHours: 24 },
  { id: 'tc_audit', name: 'Stock / site audit', evidence: { photo: true, gps: true, signature: false, comment: true }, slaHours: 48 },
  { id: 'tc_kyc', name: 'Customer KYC update', evidence: { photo: true, gps: false, signature: false, comment: false }, slaHours: 120 },
  { id: 'tc_training', name: 'Training / briefing', evidence: { photo: false, gps: false, signature: false, comment: true }, slaHours: 168 },
];

export const MISSED_REASONS = ['Customer shop closed', 'Customer not available', 'Route blocked / traffic', 'Vehicle breakdown', 'Rescheduled by customer', 'Time ran out', 'Weather'];

export function holidaysForYear(year: number): Holiday[] {
  return [
    { id: `hol_${year}_0126`, date: `${year}-01-26`, name: 'Republic Day', type: 'NATIONAL' },
    { id: `hol_${year}_0304`, date: `${year}-03-04`, name: 'Holi', type: 'NATIONAL' },
    { id: `hol_${year}_0501`, date: `${year}-05-01`, name: 'Maharashtra Day', type: 'REGIONAL' },
    { id: `hol_${year}_0815`, date: `${year}-08-15`, name: 'Independence Day', type: 'NATIONAL' },
    { id: `hol_${year}_0914`, date: `${year}-09-14`, name: 'Ganesh Chaturthi', type: 'REGIONAL' },
    { id: `hol_${year}_1002`, date: `${year}-10-02`, name: 'Gandhi Jayanti', type: 'NATIONAL' },
    { id: `hol_${year}_1108`, date: `${year}-11-08`, name: 'Diwali (Lakshmi Puja)', type: 'NATIONAL' },
    { id: `hol_${year}_1225`, date: `${year}-12-25`, name: 'Christmas', type: 'OPTIONAL' },
  ];
}

export const CORE_KPIS: KpiDef[] = [
  { key: 'attendance_pct', name: 'Attendance', formula: '(Present + Late + ½ Half-day) ÷ working records', unit: '%', target: 95, version: 3 },
  { key: 'beat_adherence', name: 'Beat plan adherence', formula: 'Visited planned stops ÷ due planned stops', unit: '%', target: 85, version: 3 },
  { key: 'coverage', name: 'Customer coverage', formula: 'Customers visited ÷ active customers in scope', unit: '%', target: 80, version: 2 },
  { key: 'productive_calls', name: 'Productive visits', formula: 'Completed visits with a positive outcome or order ÷ completed visits', unit: '%', target: 60, version: 2 },
  { key: 'avg_visit', name: 'Average visit duration', formula: 'Σ (check-out − check-in) ÷ completed visits', unit: 'min', version: 1 },
  { key: 'distance', name: 'Filtered distance travelled', formula: 'Σ path distance after accuracy / jump filtering', unit: 'km', version: 2 },
];

type Tpl = { subject: string; body: string };
const t = (en: Tpl, hi: Tpl, mr?: Tpl): Record<string, Tpl> => (mr ? { en, hi, mr } : { en, hi });
const ch = (inApp: boolean, push: boolean, email: boolean, sms: boolean, whatsapp: boolean) => ({ inApp, push, email, sms, whatsapp });

/** Domain event catalogue (M11) with tenant-overridable channels and multi-language templates. */
export const NOTIFICATION_EVENTS: NotificationEvent[] = [
  {
    key: 'approval.requested',
    name: 'Approval requested',
    module: 'Approvals',
    description: 'A request is waiting at your approval level.',
    recipients: 'Current-level approvers',
    channels: ch(true, true, true, false, false),
    mandatory: true,
    overridden: false,
    templates: t(
      { subject: 'Approval needed: {{request}}', body: '{{requester}} submitted {{request}}. Please review before {{due}}.' },
      { subject: 'स्वीकृति आवश्यक: {{request}}', body: '{{requester}} ने {{request}} जमा किया है। कृपया {{due}} से पहले समीक्षा करें।' },
      { subject: 'मंजुरी आवश्यक: {{request}}', body: '{{requester}} यांनी {{request}} सादर केले आहे. कृपया {{due}} पूर्वी तपासा.' },
    ),
  },
  {
    key: 'approval.approved',
    name: 'Request approved',
    module: 'Approvals',
    description: 'Your request reached final approval.',
    recipients: 'Requester',
    channels: ch(true, true, false, false, false),
    mandatory: true,
    overridden: false,
    templates: t(
      { subject: '{{request}} approved', body: 'Your {{request}} was approved by {{approver}}.' },
      { subject: '{{request}} स्वीकृत', body: 'आपका {{request}} {{approver}} द्वारा स्वीकृत किया गया।' },
    ),
  },
  {
    key: 'approval.rejected',
    name: 'Request rejected / returned',
    module: 'Approvals',
    description: 'Your request was rejected or returned with comments.',
    recipients: 'Requester',
    channels: ch(true, true, true, false, false),
    mandatory: true,
    overridden: false,
    templates: t({ subject: '{{request}} needs attention', body: '{{approver}}: “{{comment}}”' }, { subject: '{{request}} पर ध्यान दें', body: '{{approver}}: “{{comment}}”' }),
  },
  {
    key: 'approval.sla_breached',
    name: 'Approval SLA breached',
    module: 'Approvals',
    description: 'A pending approval crossed its SLA; reminder or escalation.',
    recipients: 'Approvers, next level',
    channels: ch(true, true, true, true, false),
    mandatory: true,
    overridden: false,
    templates: t(
      { subject: 'Overdue: {{request}}', body: '{{request}} has been pending for {{hours}} hours and was escalated.' },
      { subject: 'विलंबित: {{request}}', body: '{{request}} {{hours}} घंटे से लंबित है और आगे भेजा गया।' },
    ),
  },
  {
    key: 'beat_plan.submitted',
    name: '{{term.beatPlan}} submitted',
    module: 'Beat plans',
    description: 'A team member submitted a plan.',
    recipients: 'Manager',
    channels: ch(true, true, false, false, false),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: '{{term.beatPlan}} from {{employee}}', body: '{{employee}} submitted a {{term.beatPlan}} with {{stops}} {{term.customers}}.' },
      { subject: '{{employee}} का {{term.beatPlan}}', body: '{{employee}} ने {{stops}} {{term.customers}} के साथ {{term.beatPlan}} जमा किया।' },
    ),
  },
  {
    key: 'beat_plan.locked',
    name: '{{term.beatPlan}} lock reminder',
    module: 'Beat plans',
    description: 'Plans lock at the configured lock time.',
    recipients: 'Plan owner',
    channels: ch(true, true, false, true, false),
    mandatory: false,
    overridden: true,
    templates: t(
      { subject: 'Plans lock at {{time}}', body: 'Submit next week’s {{term.beatPlan}} before {{time}} today.' },
      { subject: '{{time}} पर योजना लॉक होगी', body: 'आज {{time}} से पहले अगले सप्ताह का {{term.beatPlan}} जमा करें।' },
    ),
  },
  {
    key: 'attendance.missed_punch',
    name: 'Missed punch',
    module: 'Attendance',
    description: 'No check-out was recorded yesterday.',
    recipients: 'Employee',
    channels: ch(true, true, false, true, false),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: 'Missed check-out on {{date}}', body: 'Raise a correction within {{days}} days.' },
      { subject: '{{date}} को चेक-आउट छूटा', body: '{{days}} दिनों के भीतर सुधार अनुरोध भेजें।' },
      { subject: '{{date}} रोजी चेक-आउट राहिले', body: '{{days}} दिवसांत दुरुस्ती विनंती पाठवा.' },
    ),
  },
  {
    key: 'attendance.late_mark',
    name: 'Late mark',
    module: 'Attendance',
    description: 'Check-in after shift start + grace.',
    recipients: 'Employee, manager',
    channels: ch(true, false, false, false, false),
    mandatory: false,
    overridden: false,
    templates: t({ subject: 'Late check-in', body: '{{employee}} checked in {{minutes}} min late.' }, { subject: 'देर से चेक-इन', body: '{{employee}} ने {{minutes}} मिनट देर से चेक-इन किया।' }),
  },
  {
    key: 'leave.requested',
    name: 'Leave requested',
    module: 'Attendance',
    description: 'Leave application awaiting approval.',
    recipients: 'Manager',
    channels: ch(true, true, true, false, false),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: 'Leave request: {{employee}}', body: '{{employee}} applied for {{days}} day(s) of {{type}}.' },
      { subject: 'अवकाश अनुरोध: {{employee}}', body: '{{employee}} ने {{days}} दिन के {{type}} हेतु आवेदन किया।' },
    ),
  },
  {
    key: 'visit.out_of_radius',
    name: '{{term.visit}} out of radius',
    module: 'Visits',
    description: 'Check-in outside the configured radius (flag policy).',
    recipients: 'Manager',
    channels: ch(true, true, false, false, false),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: 'Out-of-radius {{term.visit}}', body: '{{employee}} checked in {{distance}} from {{customer}}.' },
      { subject: 'दायरे से बाहर {{term.visit}}', body: '{{employee}} ने {{customer}} से {{distance}} दूर चेक-इन किया।' },
    ),
  },
  {
    key: 'visit.missed',
    name: '{{term.visit}} missed',
    module: 'Visits',
    description: 'A planned stop was not visited.',
    recipients: 'Manager',
    channels: ch(true, false, true, false, false),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: 'Missed {{term.visit}}', body: '{{employee}} missed {{customer}} — {{reason}}.' },
      { subject: 'छूटा {{term.visit}}', body: '{{employee}} ने {{customer}} छोड़ा — {{reason}}।' },
    ),
  },
  {
    key: 'task.assigned',
    name: 'Task assigned',
    module: 'Tasks',
    description: 'New task assigned to you.',
    recipients: 'Assignee',
    channels: ch(true, true, false, false, true),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: 'New task: {{task}}', body: '{{manager}} assigned “{{task}}”, due {{due}}.' },
      { subject: 'नया कार्य: {{task}}', body: '{{manager}} ने “{{task}}” सौंपा, नियत तिथि {{due}}।' },
      { subject: 'नवीन काम: {{task}}', body: '{{manager}} यांनी “{{task}}” दिले, अंतिम तारीख {{due}}.' },
    ),
  },
  {
    key: 'task.overdue',
    name: 'Task overdue',
    module: 'Tasks',
    description: 'Task passed its due date.',
    recipients: 'Assignee, creator',
    channels: ch(true, true, true, false, false),
    mandatory: false,
    overridden: false,
    templates: t({ subject: 'Overdue: {{task}}', body: '“{{task}}” was due on {{due}}.' }, { subject: 'विलंबित: {{task}}', body: '“{{task}}” की नियत तिथि {{due}} थी।' }),
  },
  {
    key: 'task.returned',
    name: 'Task returned for rework',
    module: 'Tasks',
    description: 'Submitted task returned with a mandatory comment.',
    recipients: 'Assignee',
    channels: ch(true, true, false, false, false),
    mandatory: false,
    overridden: false,
    templates: t({ subject: 'Rework needed: {{task}}', body: '{{manager}}: “{{comment}}”' }, { subject: 'पुनः कार्य आवश्यक: {{task}}', body: '{{manager}}: “{{comment}}”' }),
  },
  {
    key: 'expense.decided',
    name: 'Expense claim decided',
    module: 'Expenses',
    description: 'Claim approved, rejected or returned.',
    recipients: 'Claimant',
    channels: ch(true, true, true, false, false),
    mandatory: false,
    overridden: false,
    templates: t({ subject: 'Claim {{claim}} {{status}}', body: 'Your claim of {{amount}} is {{status}}.' }, { subject: 'दावा {{claim}} {{status}}', body: 'आपका {{amount}} का दावा {{status}} है।' }),
  },
  {
    key: 'customer.onboarding_pending',
    name: '{{term.customer}} pending verification',
    module: 'Customers',
    description: 'Mobile-onboarded record awaits verification.',
    recipients: 'Manager',
    channels: ch(true, true, false, false, false),
    mandatory: false,
    overridden: false,
    templates: t(
      { subject: 'Verify new {{term.customer}}', body: '{{employee}} added {{customer}} from the field.' },
      { subject: 'नया {{term.customer}} सत्यापित करें', body: '{{employee}} ने {{customer}} जोड़ा।' },
    ),
  },
  {
    key: 'geofence.exit',
    name: 'Geofence exit',
    module: 'GPS',
    description: 'Employee left assigned territory during work hours.',
    recipients: 'Manager',
    channels: ch(true, true, false, false, false),
    mandatory: false,
    overridden: false,
    templates: t({ subject: '{{employee}} left {{territory}}', body: 'Exit detected at {{time}}.' }, { subject: '{{employee}} ने {{territory}} छोड़ा', body: '{{time}} पर निकास दर्ज।' }),
  },
  {
    key: 'gps.mock_location',
    name: 'Mock location detected',
    module: 'Security',
    description: 'Fake-GPS app detected on device.',
    recipients: 'Manager, Org Admin',
    channels: ch(true, true, true, true, false),
    mandatory: true,
    overridden: false,
    templates: t(
      { subject: 'Mock location: {{employee}}', body: 'A mock-location provider was detected on {{device}}.' },
      { subject: 'नकली लोकेशन: {{employee}}', body: '{{device}} पर नकली लोकेशन ऐप मिला।' },
    ),
  },
  {
    key: 'device.revoked',
    name: 'Device revoked / wiped',
    module: 'Security',
    description: 'Device binding revoked; local data wiped on next handshake.',
    recipients: 'Employee, Org Admin',
    channels: ch(true, true, true, true, false),
    mandatory: true,
    overridden: false,
    templates: t({ subject: 'Device access revoked', body: 'Access from {{device}} was revoked by {{admin}}.' }, { subject: 'डिवाइस एक्सेस रद्द', body: '{{admin}} ने {{device}} का एक्सेस रद्द किया।' }),
  },
  {
    key: 'config.rolled_back',
    name: 'Configuration rolled back',
    module: 'Configuration',
    description: 'Config version rollback executed.',
    recipients: 'Org Admins',
    channels: ch(true, false, true, false, false),
    mandatory: true,
    overridden: false,
    templates: t(
      { subject: 'Config rolled back to v{{version}}', body: '{{admin}} restored configuration version {{version}}.' },
      { subject: 'कॉन्फ़िग v{{version}} पर लौटाया', body: '{{admin}} ने संस्करण {{version}} बहाल किया।' },
    ),
  },
  {
    key: 'subscription.expiry',
    name: 'Subscription expiry reminder',
    module: 'Platform',
    description: 'Sent 30 / 15 / 7 / 1 days before expiry.',
    recipients: 'Org Admins',
    channels: ch(true, false, true, true, false),
    mandatory: true,
    overridden: false,
    templates: t(
      { subject: 'Subscription expires in {{days}} days', body: 'Renew your {{plan}} plan to avoid suspension.' },
      { subject: 'सदस्यता {{days}} दिनों में समाप्त', body: 'निलंबन से बचने हेतु {{plan}} प्लान नवीनीकृत करें।' },
    ),
  },
];

export const DEFAULT_CHANNELS: ChannelConfig[] = [
  {
    key: 'push',
    label: 'Push (FCM Android · APNs iOS)',
    enabled: true,
    provider: 'Firebase Cloud Messaging + Apple Push Notification service',
    sender: 'Beatplan app',
    status: 'CONNECTED',
    lastTestAt: '2026-12-01T10:00:00.000Z',
  },
  {
    key: 'email',
    label: 'Email',
    enabled: true,
    provider: 'Pluggable email adapter — vendor to be selected',
    sender: 'no-reply@tenant-domain',
    status: 'CONNECTED',
    lastTestAt: '2026-11-28T09:00:00.000Z',
  },
  { key: 'sms', label: 'SMS', enabled: true, provider: 'Pluggable SMS adapter — vendor to be selected (DLT templates)', sender: 'BEATPL', status: 'CONNECTED', lastTestAt: '2026-11-20T09:00:00.000Z' },
  { key: 'whatsapp', label: 'WhatsApp', enabled: false, provider: 'Pluggable WhatsApp Business adapter — vendor to be selected', sender: '—', status: 'NOT_CONFIGURED' },
];
