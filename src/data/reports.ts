/**
 * Standard report catalogue — 33 reports (21 Core RPT-01..21 + 12 Industry RPT-30..41).
 *
 * IMPORTANT: PRD v2.0 specifies only the IDs, counts and grouping (Core vs Industry). The full
 * report definitions live in the baseline Functional Summary v1.1 / v1.2, which was not provided.
 * Titles below are mapped from each PRD module's stated capabilities and are flagged in the UI as
 * "title mapped from PRD module scope — confirm against Functional Summary v1.2".
 */
export interface ReportDef {
  id: string;
  name: string;
  kind: 'CORE' | 'INDUSTRY';
  module: string; // PRD module
  category: string;
  description: string;
  dataset: 'attendance' | 'leaves' | 'corrections' | 'beatStops' | 'beatPlans' | 'visits' | 'customers' | 'gpsDaily' | 'geofence' | 'tasks' | 'claims' | 'claimItems' | 'approvals' | 'scorecards' | 'records';
  entityKey?: string; // for 'records' datasets
  blueprints?: string[];
}

export const REPORT_CATALOG: ReportDef[] = [
  { id: 'RPT-01', name: 'Daily Attendance Register', kind: 'CORE', module: 'M7', category: 'Attendance', description: 'Check-in/out, selfie & geofence verification per employee per day.', dataset: 'attendance' },
  { id: 'RPT-02', name: 'Late Arrival & Early Exit', kind: 'CORE', module: 'M7', category: 'Attendance', description: 'Late / early / half-day thresholds against shift and grace.', dataset: 'attendance' },
  { id: 'RPT-03', name: 'Monthly Attendance Summary', kind: 'CORE', module: 'M7', category: 'Attendance', description: 'Present, absent, leave, weekly-off and holiday counts.', dataset: 'attendance' },
  { id: 'RPT-04', name: 'Leave Requests & Balances', kind: 'CORE', module: 'M7', category: 'Attendance', description: 'Leave applications, approvals and balances.', dataset: 'leaves' },
  { id: 'RPT-05', name: 'Missed-Punch Corrections', kind: 'CORE', module: 'M7', category: 'Attendance', description: 'Correction workflow requests and outcomes.', dataset: 'corrections' },
  { id: 'RPT-06', name: 'Beat Plan Adherence (Planned vs Actual)', kind: 'CORE', module: 'M5', category: 'Beat plans', description: 'Planned stops vs visited, missed and pending.', dataset: 'beatStops' },
  { id: 'RPT-07', name: 'Beat Plan Approval Status', kind: 'CORE', module: 'M5', category: 'Beat plans', description: 'Plans by state: draft, submitted, approved, rejected.', dataset: 'beatPlans' },
  { id: 'RPT-08', name: 'Visit Summary by Employee', kind: 'CORE', module: 'M8', category: 'Visits', description: 'Completed visits, durations and outcomes.', dataset: 'visits' },
  { id: 'RPT-09', name: 'Missed Visits & Reasons', kind: 'CORE', module: 'M8', category: 'Visits', description: 'Missed visits with the missed-visit reason master.', dataset: 'visits' },
  { id: 'RPT-10', name: 'Unplanned & Out-of-Radius Visits', kind: 'CORE', module: 'M8', category: 'Visits', description: 'Policy-gated unplanned visits and geo-radius flags.', dataset: 'visits' },
  { id: 'RPT-11', name: 'Customer Coverage & A/B/C Frequency Compliance', kind: 'CORE', module: 'M4', category: 'Customers', description: 'Visits against class-wise frequency norms.', dataset: 'customers' },
  { id: 'RPT-12', name: 'Customer Onboarding & Verification', kind: 'CORE', module: 'M4', category: 'Customers', description: 'Mobile onboarding, pending verification and duplicates.', dataset: 'customers' },
  { id: 'RPT-13', name: 'GPS Distance Travelled (Filtered)', kind: 'CORE', module: 'M6', category: 'GPS', description: 'Daily filtered path distance per employee.', dataset: 'gpsDaily' },
  { id: 'RPT-14', name: 'Location Tracking Compliance', kind: 'CORE', module: 'M6', category: 'GPS', description: 'Live / stale / offline freshness and mock-location flags.', dataset: 'gpsDaily' },
  { id: 'RPT-15', name: 'Geofence Enter / Exit Alerts', kind: 'CORE', module: 'M6', category: 'GPS', description: 'Customer, territory and office geofence events.', dataset: 'geofence' },
  { id: 'RPT-16', name: 'Task Status & Ageing', kind: 'CORE', module: 'M9', category: 'Tasks', description: 'Tasks by status, priority and age.', dataset: 'tasks' },
  { id: 'RPT-17', name: 'Overdue Tasks', kind: 'CORE', module: 'M9', category: 'Tasks', description: 'Tasks past due date.', dataset: 'tasks' },
  { id: 'RPT-18', name: 'Expense Claims Register', kind: 'CORE', module: 'M13', category: 'Expenses', description: 'Claims by status for payroll / accounting export.', dataset: 'claims' },
  { id: 'RPT-19', name: 'Expense Policy Violations', kind: 'CORE', module: 'M13', category: 'Expenses', description: 'Items exceeding grade caps or missing receipts; GPS km mismatches.', dataset: 'claimItems' },
  { id: 'RPT-20', name: 'Approval Turnaround & SLA', kind: 'CORE', module: 'Cross-cutting', category: 'Approvals', description: 'Approval cycle time, SLA breaches and escalations.', dataset: 'approvals' },
  { id: 'RPT-21', name: 'Employee Productivity Scorecard', kind: 'CORE', module: 'M10', category: 'Productivity', description: 'KPI-engine weighted score per employee.', dataset: 'scorecards' },
  { id: 'RPT-30', name: 'Outlet Coverage & Productive Calls', kind: 'INDUSTRY', module: 'M12', category: 'FMCG', description: 'Outlet universe coverage and productive-call ratio.', dataset: 'visits', blueprints: ['FMCG'] },
  { id: 'RPT-31', name: 'Order Capture Summary', kind: 'INDUSTRY', module: 'M12', category: 'FMCG / SFA', description: 'Offline orders by outlet, value and status.', dataset: 'records', entityKey: 'order', blueprints: ['FMCG'] },
  { id: 'RPT-32', name: 'Shelf, Stock & Competitor Feedback', kind: 'INDUSTRY', module: 'M12', category: 'FMCG', description: 'Facings, stock status and competitor activity.', dataset: 'records', entityKey: 'shelf_audit', blueprints: ['FMCG'] },
  { id: 'RPT-33', name: 'Doctor Call Average & Class-wise Frequency', kind: 'INDUSTRY', module: 'M12', category: 'Pharma', description: 'Call average and A/B/C call-norm compliance.', dataset: 'visits', blueprints: ['PHARMA'] },
  { id: 'RPT-34', name: 'Sample Distribution Register', kind: 'INDUSTRY', module: 'M12', category: 'Pharma', description: 'Samples issued by doctor, product and batch.', dataset: 'records', entityKey: 'sample_issue', blueprints: ['PHARMA'] },
  { id: 'RPT-35', name: 'Joint Field Work', kind: 'INDUSTRY', module: 'M12', category: 'Pharma', description: 'Joint calls with managers.', dataset: 'visits', blueprints: ['PHARMA'] },
  { id: 'RPT-36', name: 'Work Order SLA Compliance', kind: 'INDUSTRY', module: 'M12', category: 'Engineering services', description: 'Work orders against SLA timers.', dataset: 'records', entityKey: 'work_order', blueprints: ['ENG_SERVICE'] },
  { id: 'RPT-37', name: 'Preventive Maintenance Compliance', kind: 'INDUSTRY', module: 'M12', category: 'Engineering services', description: 'PM schedules done vs due by asset.', dataset: 'records', entityKey: 'asset', blueprints: ['ENG_SERVICE'] },
  { id: 'RPT-38', name: 'Enquiry Conversion Funnel', kind: 'INDUSTRY', module: 'M12', category: 'Dealer & distribution', description: 'Enquiries through to conversion.', dataset: 'records', entityKey: 'enquiry', blueprints: ['DDM'] },
  { id: 'RPT-39', name: 'Collections & Ageing', kind: 'INDUSTRY', module: 'M12', category: 'Dealer & distribution / BFSI', description: 'Collections by ageing bucket.', dataset: 'records', entityKey: 'collection', blueprints: ['DDM', 'BFSI'] },
  { id: 'RPT-40', name: 'Inspection Scores & Findings', kind: 'INDUSTRY', module: 'M12', category: 'Manufacturing quality', description: 'Weighted inspection scores and finding severity.', dataset: 'records', entityKey: 'finding', blueprints: ['MFG_QUALITY'] },
  { id: 'RPT-41', name: 'Corrective Action (CAPA) Status', kind: 'INDUSTRY', module: 'M12', category: 'Manufacturing quality', description: 'CAPA closure and on-time status.', dataset: 'records', entityKey: 'capa', blueprints: ['MFG_QUALITY'] },
];

export const REPORT_TITLE_NOTE =
  'PRD v2.0 defines report IDs and counts only (21 Core RPT-01..21, 12 Industry RPT-30..41). Titles here are mapped from PRD module scope — confirm against Functional Summary v1.2.';
