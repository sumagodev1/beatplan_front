/**
 * Typed Phase 4 API (PHASE4_CONTRACT.md) on the tenant realm: permission catalogue, roles, templates, access matrix,
 * user role assignments and user updates (status, reports-to), users CSV export, policies (Organization → Role →
 * Employee, effective policy) and navigation. Every response is validated with ./schemas. In VITE_API_MODE=mock the
 * in-browser mock (./mock) answers with the same shapes and errors as the server.
 */
import { z, type ZodType } from 'zod';
import type { DownloadResult, QueryValue } from '@/api';
import { tenantAuth } from '@/auth';
import { DEFAULT_PAGE_SIZE, orgAdminApi, toPage, type PageResult } from '@/features/platform/api';
import {
  adminUserDetailSchema,
  auditRowSchema,
  catalogueSchema,
  effectivePolicySchema,
  navigationSchema,
  orgPolicySchema,
  policyOverrideSchema,
  roleDetailSchema,
  roleHistoryRowSchema,
  roleDeleteResponseSchema,
  roleMatrixSchema,
  roleRowSchema,
  roleTemplateSchema,
  roleWriteResponseSchema,
  userRolesResponseSchema,
  type AdminUserUpdateRequest,
  type AuditQuery,
  type AuditRow,
  type PartialPolicy,
  type RoleCreateRequest,
  type RoleHistoryRow,
} from './schemas';
import type { DataScope, RoleChannel } from './channel';

const enc = encodeURIComponent;
/** Query without empty values. */
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) as Record<string, QueryValue>;
const tc = () => tenantAuth.client;

async function get<T>(path: string, schema: ZodType<T>, query?: Record<string, QueryValue>): Promise<T> {
  return (await tc().get(path, { schema, query })).data;
}
async function post<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().post(path, body, { schema })).data;
}
async function put<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().put(path, body, { schema })).data;
}
async function patch<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().patch(path, body, { schema })).data;
}

export interface RoleUpdateRequest {
  name?: string;
  description?: string;
  dataScope?: DataScope;
  /** CR-002: 1…20 or null (whole subtree), only with a subtree scope; a scope change without it clears it. */
  scopeMaxDepth?: number | null;
  permissionKeys?: string[];
  policyPriority?: number;
  reason: string;
  version: number;
}

export type NavigationSurface = 'WEB_ORG' | 'WEB_MANAGER' | 'WEB_EMPLOYEE';

const r = (id: string) => `/admin/roles/${enc(id)}`;
const u = (id: string) => `/admin/users/${enc(id)}`;

export const rbacApi = {
  /* §1 catalogue */
  catalogue: () => get('/admin/permissions', catalogueSchema),

  /* §3 roles */
  roles: () => get('/admin/roles', z.array(roleRowSchema)),
  role: (id: string) => get(r(id), roleDetailSchema),
  roleHistory: async (id: string, page = 1): Promise<PageResult<RoleHistoryRow>> => {
    const res = await tc().get(`${r(id)}/history`, { schema: z.array(roleHistoryRowSchema), query: { page, pageSize: DEFAULT_PAGE_SIZE } });
    return toPage(res.data, res.pagination, page, DEFAULT_PAGE_SIZE);
  },
  createRole: (body: RoleCreateRequest) => post('/admin/roles', body, roleWriteResponseSchema),
  createFromTemplate: (body: { templateKey: string; key?: string; name?: string; reason: string }) => post('/admin/roles/from-template', body, roleWriteResponseSchema),
  cloneRole: (id: string, body: { key: string; name: string; reason: string }) => post(`${r(id)}/clone`, body, roleWriteResponseSchema),
  updateRole: (id: string, body: RoleUpdateRequest) => patch(r(id), body, roleWriteResponseSchema),
  confirmChannel: (id: string, body: { channel: RoleChannel; reason: string; version: number }) => post(`${r(id)}/confirm-channel`, body, roleWriteResponseSchema),
  deactivateRole: (id: string, body: { reason: string; version: number; reassignToRoleId?: string }) => post(`${r(id)}/deactivate`, body, roleWriteResponseSchema),
  activateRole: (id: string, body: { reason: string; version: number }) => post(`${r(id)}/activate`, body, roleWriteResponseSchema),
  deleteRole: (id: string, body: { reason: string; version: number }) =>
    tc()
      .delete(r(id), { body, schema: roleDeleteResponseSchema })
      .then((x) => x.data),
  templates: () => get('/admin/role-templates', z.array(roleTemplateSchema)),
  matrix: () => get('/admin/roles/matrix', roleMatrixSchema),

  /* §4 users */
  user: (id: string) => get(u(id), adminUserDetailSchema),
  setUserRoles: (id: string, body: { roleIds: string[]; reason: string; version: number }) => put(`${u(id)}/roles`, body, userRolesResponseSchema),
  updateUser: (id: string, body: AdminUserUpdateRequest) => patch(u(id), body, adminUserDetailSchema),
  setReportsTo: (id: string, body: { reportsToUserId: string | null; reason: string; version: number }) => patch(u(id), body, adminUserDetailSchema),
  setUserStatus: (id: string, body: { status: 'ACTIVE' | 'INACTIVE'; reason: string; version: number }) => patch(u(id), body, adminUserDetailSchema),
  /** Audit close-out: the holders of a role (scoped like the list). */
  roleHolders: (roleId: string, q: { search?: string; page?: number } = {}) => orgAdminApi.users({ roleId, ...q }),
  /** CSV of the users in the caller's scope (employee.record.view + report.export.run; audited `user.exported`). */
  exportUsers: async (q: { search?: string; status?: string } = {}): Promise<DownloadResult> => {
    const query = Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as Record<string, QueryValue>;
    return (await tc().get<DownloadResult>('/admin/users/export.csv', { query, responseType: 'blob', headers: { Accept: 'text/csv, application/json' } })).data;
  },

  /* audit close-out: the organization's audit trail (audit.log.view; export also audit.log.export) */
  auditLogs: async (q: AuditQuery & { page?: number }): Promise<PageResult<AuditRow>> => {
    const page = q.page ?? 1;
    const res = await tc().get('/admin/audit-logs', { schema: z.array(auditRowSchema), query: { ...clean(q), page, pageSize: DEFAULT_PAGE_SIZE } });
    return toPage(res.data, res.pagination, page, DEFAULT_PAGE_SIZE);
  },
  exportAuditLogs: async (q: AuditQuery): Promise<DownloadResult> =>
    (await tc().get<DownloadResult>('/admin/audit-logs/export.csv', { query: clean(q), responseType: 'blob', headers: { Accept: 'text/csv, application/json' } })).data,

  /* §6 policies */
  orgPolicy: () => get('/admin/policies', orgPolicySchema),
  /** Replaces the organization's values (paths not sent → platform default); version = the config version. */
  putOrgPolicy: (body: { policy: PartialPolicy; reason: string; version: number }) => put('/admin/policies', body, orgPolicySchema),
  rolePolicy: (id: string) => get(`${r(id)}/policy-overrides`, policyOverrideSchema),
  putRolePolicy: (id: string, body: { policy: PartialPolicy; reason: string; version: number }) => put(`${r(id)}/policy-overrides`, body, policyOverrideSchema),
  userPolicy: (id: string) => get(`${u(id)}/policy-overrides`, policyOverrideSchema),
  putUserPolicy: (id: string, body: { policy: PartialPolicy; reason: string; version: number }) => put(`${u(id)}/policy-overrides`, body, policyOverrideSchema),
  effectivePolicy: (id: string) => get(`${u(id)}/effective-policy`, effectivePolicySchema),

  /* §8 navigation */
  navigation: (surface: NavigationSurface) => get('/me/navigation', navigationSchema, { surface }),
};
