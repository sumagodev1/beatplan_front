/**
 * Typed Phase 5 API (PHASE5_CONTRACT §7, `/admin/hierarchy/*`) on the tenant realm. Every response is validated with
 * ./schemas. In VITE_API_MODE=mock the in-browser mock (./mock) answers with the same shapes and errors as the server.
 */
import { z, type ZodType } from 'zod';
import type { QueryValue } from '@/api';
import type { Page } from '@/api/envelope';
import { tenantAuth } from '@/auth';
import { toPage, type PageResult } from '@/features/platform/api';
import {
  assignmentSchema,
  fullTreeSchema,
  historyRowSchema,
  integritySchema,
  levelSchema,
  levelUpdateResponseSchema,
  nodeDeletedSchema,
  nodeDetailSchema,
  nodeSchema,
  ancestorSchema,
  previewSchema,
  quotaUsageSchema,
  restructureOperationSchema,
  transferResultSchema,
  treeSchema,
  unplacedSchema,
  type HNode,
  type HistoryRow,
  type Labels,
  type LevelSettings,
  type RestructureBody,
  type UnplacedUser,
} from './schemas';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, QueryValue>;
const BASE = '/admin/hierarchy';

async function get<T>(path: string, schema: ZodType<T>, query?: object): Promise<T> {
  return (await tc().get(path, { schema, query: query ? clean(query) : undefined })).data;
}
async function post<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().post(path, body, { schema })).data;
}
async function patch<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().patch(path, body, { schema })).data;
}
async function paged<T>(path: string, row: ZodType<T>, query: object, page: number, pageSize: number): Promise<PageResult<T>> {
  const res = await tc().get(path, { schema: z.array(row), query: clean({ ...query, page, pageSize }) });
  return toPage(res.data, res.pagination, page, pageSize);
}

/** Children are loaded this many at a time (lazy expansion; "show more" for wide nodes). */
export const CHILD_PAGE = 100;
/** "Open all below": nodes per descendants page, and at most this many in all. */
export const DESCENDANTS_PAGE = 500;
export const DESCENDANTS_CAP = 2000;

const tree = (k: string) => `${BASE}/trees/${enc(k)}`;
const node = (id: string) => `${BASE}/nodes/${enc(id)}`;

export interface NodeQuery {
  parentId?: string;
  /** Only nodes without a parent (the top level). */
  root?: boolean;
  levelId?: string;
  search?: string;
  status?: 'ACTIVE' | 'INACTIVE';
}

export const hierarchyApi = {
  trees: () => get(`${BASE}/trees`, z.array(treeSchema)),
  levels: (treeKey: string) => get(`${tree(treeKey)}/levels`, z.array(levelSchema)),
  /**
   * Labels apply at once; settings are saved as a draft (the answer carries the quota preview) and go live with
   * `publish: true`; `discardDraft` drops the draft; `active` (de)activates the level (409 LEVEL_IN_USE with live nodes).
   */
  updateLevel: (treeKey: string, id: string, body: { labels?: Labels; settings?: LevelSettings; publish?: boolean; discardDraft?: boolean; active?: boolean; reason: string; version: number }) =>
    patch(`${tree(treeKey)}/levels/${enc(id)}`, body, levelUpdateResponseSchema),

  nodes: (treeKey: string, q: NodeQuery, page = 1, pageSize = CHILD_PAGE): Promise<PageResult<HNode>> =>
    paged(`${tree(treeKey)}/nodes`, nodeSchema, { ...q, root: q.root ? 'true' : undefined }, page, pageSize),
  node: (id: string) => get(node(id), nodeDetailSchema),
  createNode: (body: { treeKey: string; parentId: string | null; levelId?: string; code: string; name: string; reason: string }) => post(`${BASE}/nodes`, body, nodeDetailSchema),
  updateNode: (id: string, body: { name?: string; code?: string; status?: 'ACTIVE' | 'INACTIVE'; metadata?: Record<string, unknown>; reason: string; version: number }) =>
    patch(node(id), body, nodeDetailSchema),
  moveNode: (id: string, body: { newParentId: string; reason: string; version: number }) => post(`${node(id)}/move`, body, nodeDetailSchema),
  deleteNode: (id: string, body: { reason: string; version: number }) =>
    tc()
      .delete(node(id), { body, schema: nodeDeletedSchema })
      .then((x) => x.data),
  /**
   * One keyset page of the nodes below (in the caller's scope), ordered by (depth, name, id): `limit` (server default
   * 2000, max 5000) and `cursor` = the previous page's `nextCursor`.
   */
  descendants: (id: string, q: { depth?: number; asOf?: string; limit?: number; cursor?: string | null } = {}): Promise<Page<HNode>> => {
    const { cursor, limit, ...rest } = q;
    return tc().getPage(`${node(id)}/descendants`, { schema: z.array(nodeSchema), query: clean(rest), cursor, limit });
  },
  /** Every node below, following `nextCursor` until `cap` nodes are loaded (`truncated` = there were more). */
  async descendantsUpTo(id: string, q: { depth?: number; asOf?: string } = {}, cap = DESCENDANTS_CAP, pageSize = DESCENDANTS_PAGE): Promise<{ nodes: HNode[]; truncated: boolean }> {
    const nodes: HNode[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<HNode> = await hierarchyApi.descendants(id, { ...q, cursor, limit: Math.min(pageSize, cap - nodes.length) });
      nodes.push(...page.items);
      cursor = page.hasMore ? page.nextCursor : null;
    } while (cursor && nodes.length < cap);
    return { nodes, truncated: Boolean(cursor) };
  },
  /** In-scope ancestors only (root of the caller's view first); higher names come from the node's `breadcrumb`. */
  ancestors: (id: string, q: { asOf?: string } = {}) => get(`${node(id)}/ancestors`, z.array(ancestorSchema), q),
  full: (treeKey: string, q: { asOf?: string; levelId?: string; cursor?: string; limit?: number } = {}) => get(`${tree(treeKey)}/full`, fullTreeSchema, q),

  nodeAssignments: (id: string, q: { asOf?: string } = {}) => get(`${node(id)}/assignments`, z.array(assignmentSchema), q),
  assign: (body: { nodeId: string; userId: string; roleId?: string | null; isPrimary: boolean; effectiveFrom: string; reason: string }) => post(`${BASE}/assignments`, body, assignmentSchema),
  endAssignment: (id: string, body: { effectiveTo: string; reason: string; version: number }) => post(`${BASE}/assignments/${enc(id)}/end`, body, assignmentSchema),
  transfer: (userId: string, body: { treeKey: string; toNodeId: string; effectiveFrom: string; roleId?: string | null; reason: string }) =>
    post(`${BASE}/users/${enc(userId)}/transfer`, body, transferResultSchema),
  userAssignments: (userId: string, q: { treeKey?: string } = {}) => get(`${BASE}/users/${enc(userId)}/assignments`, z.array(assignmentSchema), q),
  unplaced: (q: { search?: string } = {}, page = 1, pageSize = 20): Promise<PageResult<UnplacedUser>> => paged(`${BASE}/unplaced`, unplacedSchema, q, page, pageSize),

  quotaUsage: () => get(`${BASE}/quotas/usage`, quotaUsageSchema),
  preview: (treeKey: string, body: RestructureBody) => post(`${tree(treeKey)}/restructure/preview`, body, previewSchema),
  apply: (treeKey: string, body: RestructureBody & { previewToken: string }) => post(`${tree(treeKey)}/restructure/apply`, body, restructureOperationSchema),
  operation: (id: string) => get(`${BASE}/restructure-operations/${enc(id)}`, restructureOperationSchema),
  history: (treeKey: string, page = 1, pageSize = 20): Promise<PageResult<HistoryRow>> => paged(`${tree(treeKey)}/history`, historyRowSchema, {}, page, pageSize),
  integrityCheck: (treeKey: string, body: { repair?: boolean; reason?: string } = {}) => post(`${tree(treeKey)}/integrity-check`, body, integritySchema),
};
