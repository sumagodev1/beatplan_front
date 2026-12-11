export * from './platform';
export * from './config';
export * from './operations';
export * from './system';

import type {
  ApprovalRule,
  EntityDef,
  EntityRecord,
  FormDef,
  HierarchyLevel,
  HierarchyNode,
  KpiDef,
  NodeAssignment,
  PolicySettings,
  RestructureEvent,
  Role,
  RoleTemplate,
  Terminology,
  WorkflowDef,
} from './config';
import type {
  ApprovalRequest,
  AttendanceCorrection,
  AttendanceRecord,
  BeatPlan,
  Customer,
  CustomerClass,
  Delegation,
  Device,
  Employee,
  ExpenseClaim,
  ExpensePolicy,
  GeofenceEvent,
  Holiday,
  ImportJob,
  LeaveRequest,
  LeaveType,
  LiveLocation,
  OfficeLocation,
  SalesTarget,
  Shift,
  Task,
  TaskCategory,
  Visit,
} from './operations';
import type {
  ApiKey,
  AppNotification,
  AuditEntry,
  ChannelConfig,
  ConfigSnapshot,
  ExportJob,
  NotificationEvent,
  SavedReport,
  Webhook,
  WebhookDelivery,
} from './system';

/** Industry Blueprint — a JSON bundle Super Admin applies at onboarding (PRD §2.1, M12). */
export interface Blueprint {
  code: string;
  name: string;
  industry: string;
  fit: 'Strong Fit' | 'Good Fit';
  description: string;
  icon: string;
  version: string;
  status: 'PUBLISHED' | 'DRAFT';
  updatedAt: string;
  terminology: Partial<Terminology>;
  levels: { ORG_REPORTING: string[]; TERRITORY: string[] };
  customerTypes: string[];
  entities: EntityDef[];
  forms: FormDef[];
  workflows: WorkflowDef[];
  roleTemplates: RoleTemplate[];
  kpis: KpiDef[];
  features: string[];
  industryReports: string[];
  visitOutcomes: string[];
}

export interface CompanyProfile {
  legalName: string;
  displayName: string;
  gstin: string;
  pan: string;
  cin: string;
  address: string;
  city: string;
  state: string;
  country: string;
  phone: string;
  email: string;
  website: string;
  fiscalYearStart: string;
  employeeIdPrefix: string;
}

export interface Localization {
  timezone: string;
  language: string;
  languagesEnabled: string[];
  currency: string;
  distanceUnit: 'KM' | 'MI';
  dateFormat: 'DD MMM YYYY' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
}

/** Everything that belongs to one tenant. Every portal screen reads the *current* tenant's workspace. */
export interface Workspace {
  tenantId: string;
  demoDate: string; // the simulated "today" this workspace was generated for
  profile: 'FULL' | 'MEDIUM' | 'EMPTY';
  company: CompanyProfile;
  localization: Localization;
  terminology: Terminology;
  policies: PolicySettings;
  shifts: Shift[];
  holidays: Holiday[];
  officeLocations: OfficeLocation[];

  roles: Role[];
  employees: Employee[];
  devices: Device[];
  importJobs: ImportJob[];

  levels: HierarchyLevel[];
  nodes: HierarchyNode[];
  assignments: NodeAssignment[];
  restructureLog: RestructureEvent[];

  entities: EntityDef[];
  records: EntityRecord[];
  forms: FormDef[];
  workflows: WorkflowDef[];
  approvalRules: ApprovalRule[];
  kpis: KpiDef[];

  customers: Customer[];
  customerTypes: string[];
  visitNorms: Record<CustomerClass, number>; // visits per month
  visitOutcomes: string[];
  missedReasons: string[];

  beatPlans: BeatPlan[];
  visits: Visit[];
  taskCategories: TaskCategory[];
  tasks: Task[];

  attendance: AttendanceRecord[];
  leaveTypes: LeaveType[];
  leaves: LeaveRequest[];
  corrections: AttendanceCorrection[];

  live: LiveLocation[];
  geofenceEvents: GeofenceEvent[];

  expensePolicies: ExpensePolicy[];
  claims: ExpenseClaim[];
  targets: SalesTarget[];

  approvals: ApprovalRequest[];
  delegations: Delegation[];

  notifications: AppNotification[];
  notificationEvents: NotificationEvent[];
  channels: ChannelConfig[];

  webhooks: Webhook[];
  deliveries: WebhookDelivery[];
  apiKeys: ApiKey[];

  audit: AuditEntry[];
  configVersion: number;
  snapshots: ConfigSnapshot[];

  savedReports: SavedReport[];
  exports: ExportJob[];
}
