/* Cross-cutting services: notifications, integrations, audit, reports, config versioning */
import type {
  ApprovalRule,
  EntityDef,
  FormDef,
  HierarchyLevel,
  HierarchyNode,
  PolicySettings,
  Role,
  Terminology,
  WorkflowDef,
} from './config';
import type { Holiday, Shift } from './operations';

export interface AppNotification {
  id: string;
  userId: string; // recipient (or '*' for everyone in tenant)
  title: string;
  body: string;
  eventKey: string;
  module: string;
  link: string; // deep link path inside the portal
  read: boolean;
  at: string;
  priority: 'NORMAL' | 'HIGH';
  mandatory: boolean; // security/approval alerts cannot be muted by quiet hours
}

export type ChannelKey = 'inApp' | 'push' | 'email' | 'sms' | 'whatsapp';

export interface NotificationEvent {
  key: string;
  name: string;
  module: string;
  description: string;
  recipients: string;
  channels: Record<ChannelKey, boolean>;
  mandatory: boolean;
  overridden: boolean; // tenant override of platform default
  templates: Record<string, { subject: string; body: string }>; // by locale
}

export interface ChannelConfig {
  key: Exclude<ChannelKey, 'inApp'>;
  label: string;
  enabled: boolean;
  provider: string;
  sender: string;
  status: 'CONNECTED' | 'NOT_CONFIGURED' | 'ERROR';
  lastTestAt?: string;
}

export interface Webhook {
  id: string;
  name: string;
  eventKeys: string[];
  targetUrl: string;
  secretPreview: string;
  active: boolean;
  createdAt: string;
  maxAttempts: number;
  lastDeliveryAt?: string;
  successRate: number;
}

export interface WebhookDelivery {
  id: string;
  webhookId: string;
  eventKey: string;
  at: string;
  status: 'SUCCESS' | 'FAILED' | 'RETRYING';
  httpStatus: number;
  attempt: number;
  durationMs: number;
  payload: string;
  signature: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  createdBy: string;
  lastUsedAt?: string;
  expiresAt?: string;
  status: 'ACTIVE' | 'REVOKED';
  callsThisMonth: number;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  actorType: 'PLATFORM' | 'TENANT_USER' | 'SYSTEM' | 'API_KEY';
  tenantId?: string;
  module: string;
  action: string;
  target: string;
  before?: unknown;
  after?: unknown;
  ip: string;
  deviceId: string;
  reason?: string;
}

export interface ReportFilter {
  id: string;
  column: string;
  operator: 'eq' | 'neq' | 'contains' | 'gt' | 'lt' | 'between' | 'in';
  value: string;
}

export interface SavedReport {
  id: string;
  name: string;
  dataset: string;
  columns: string[];
  filters: ReportFilter[];
  groupBy?: string;
  sort?: { column: string; dir: 'asc' | 'desc' };
  createdBy: string;
  createdAt: string;
  shared: boolean;
}

export interface ExportJob {
  id: string;
  reportName: string;
  format: 'XLSX' | 'CSV' | 'PDF';
  requestedBy: string;
  at: string;
  status: 'QUEUED' | 'PROCESSING' | 'READY' | 'FAILED';
  rows: number;
  sizeKb: number;
}

export type ConfigArea =
  | 'ROLES'
  | 'HIERARCHY'
  | 'ENTITIES'
  | 'FORMS'
  | 'WORKFLOWS'
  | 'APPROVALS'
  | 'POLICIES'
  | 'TERMINOLOGY'
  | 'CALENDAR'
  | 'ORGANIZATION'
  | 'ROLLBACK'
  | 'BLUEPRINT';

/** The metadata captured by every config version (tenant_config_snapshots.snapshot_data). */
export interface ConfigBundle {
  roles: Role[];
  levels: HierarchyLevel[];
  nodes: HierarchyNode[];
  entities: EntityDef[];
  forms: FormDef[];
  workflows: WorkflowDef[];
  approvalRules: ApprovalRule[];
  policies: PolicySettings;
  terminology: Terminology;
  shifts: Shift[];
  holidays: Holiday[];
}

export interface ConfigSnapshot {
  version: number;
  at: string;
  by: string;
  area: ConfigArea;
  summary: string;
  data: ConfigBundle | null; // null = older snapshot archived out of the local demo store
}
