/**
 * Typed Phase 4 API (PHASE4_CONTRACT.md) on the tenant realm: permission catalogue, roles, templates, access matrix,
 * user role assignments, policies and navigation. Every response is validated with ./schemas. In VITE_API_MODE=mock
 * the in-browser mock (./mock) answers. Until the backend serves an endpoint (404), callers degrade gracefully
 * (`isMissingEndpoint`).
 */
import { z, type ZodType } from 'zod';
import type { QueryValue } from '@/api';
import { tenantAuth } from '@/auth';
import { DEFAULT_PAGE_SIZE, toPage, type PageResult } from '@/features/platform/api';
import {
  adminUserDetailSchema,
  catalogueSchema,
  effectivePolicySchema,
  navigationSchema,
  policyDocSchema,
  roleDetailSchema,
  roleHistoryRowSchema,
  roleDeleteResponseSchema,
  roleMatrixSchema,
  roleRowSchema,
  roleTemplateSchema,
  roleWriteResponseSchema,
  userRolesResponseSchema,
  type PartialPolicy,
  type RoleCreateRequest,
  type RoleHistoryRow,
} from './schemas';
import type { DataScope, RoleChannel } from './channel';

const enc = encodeURIComponent;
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
  permissionKeys?: string[];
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
  deleteRole: (id: string, body: { reason: string; version: number }) => tc().delete(r(id), { body, schema: roleDeleteResponseSchema }).then((x) => x.data),
  templates: () => get('/admin/role-templates', z.array(roleTemplateSchema)),
  matrix: () => get('/admin/roles/matrix', roleMatrixSchema),

  /* §4 users */
  user: (id: string) => get(u(id), adminUserDetailSchema),
  setUserRoles: (id: string, body: { roleIds: string[]; reason: string; version: number }) => put(`${u(id)}/roles`, body, userRolesResponseSchema),
  setReportsTo: (id: string, body: { reportsToUserId: string | null; reason: string; version: number }) => patch(u(id), body, adminUserDetailSchema),

  /* §6 policies */
  orgPolicy: () => get('/admin/policies', policyDocSchema),
  putOrgPolicy: (body: { policy: PartialPolicy; reason: string; version: number }) => put('/admin/policies', body, policyDocSchema),
  rolePolicy: (id: string) => get(`${r(id)}/policy-overrides`, policyDocSchema),
  putRolePolicy: (id: string, body: { policy: PartialPolicy; reason: string; version: number }) => put(`${r(id)}/policy-overrides`, body, policyDocSchema),
  userPolicy: (id: string) => get(`${u(id)}/policy-overrides`, policyDocSchema),
  putUserPolicy: (id: string, body: { policy: PartialPolicy; reason: string; version: number }) => put(`${u(id)}/policy-overrides`, body, policyDocSchema),
  effectivePolicy: (id: string) => get(`${u(id)}/effective-policy`, effectivePolicySchema),

  /* §8 navigation */
  navigation: (surface: NavigationSurface) => get('/me/navigation', navigationSchema, { surface }),
};
