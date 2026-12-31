/**
 * Phase 11 W5: the report schemas of this web against the server's (backend docs/openapi.json, or OPENAPI_SPEC). Every
 * field the server always sends is read here; every list of values the server can send is known here. Values the web
 * knows and the server does not send yet are the ones of B6c.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { HIDDEN_WHY, NO_CELL_REASONS, REPORT_COLUMN_TYPES, reportColumnSchema, reportDefinitionSchema, reportListSchema, reportResultSchema, reportSettingsSchema } from './schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'Report schemas');

type OA = { type?: string; enum?: unknown[]; properties?: Record<string, OA>; required?: string[]; items?: OA; additionalProperties?: OA };
/** With B6c (§13.B6c); a server before it sends none of them, a later one all. */
const B6C_COLUMN_TYPES = ['NODE', 'SUBJECT'];
const B6C_REASONS = ['WHOLE_MONTHS', 'PARTIAL', 'NOT_OPEN'];

const keysOf = (s: z.ZodType) => Object.keys((s as unknown as { shape: Record<string, unknown> }).shape);

describe.skipIf(!available)('report schemas match the server', () => {
  const schemas = available ? (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, OA> } }).components.schemas : {};
  const s = (name: string) => {
    const x = schemas[name];
    expect(x, name).toBeTruthy();
    return x!;
  };

  it.each([
    ['ReportList', reportListSchema],
    ['ReportDefinition', reportDefinitionSchema],
    ['ReportResult', reportResultSchema],
    ['ReportSettings', reportSettingsSchema],
  ] as const)('%s: every field the server always sends is read', (name, schema) => {
    const mine = keysOf(schema);
    expect((s(name).required ?? []).filter((k) => !mine.includes(k))).toEqual([]);
  });

  it('a column: its fields, and every column type the server can send', () => {
    const col = s('ReportResult').properties!.columns!.items!;
    expect((col.required ?? []).filter((k) => !keysOf(reportColumnSchema).includes(k))).toEqual([]);
    const server = col.properties!.type!.enum as string[];
    expect(server.filter((x) => !(REPORT_COLUMN_TYPES as readonly string[]).includes(x))).toEqual([]);
    expect(REPORT_COLUMN_TYPES.filter((x) => !server.includes(x))).toEqual(server.includes('NODE') ? [] : B6C_COLUMN_TYPES);
  });

  it('reasons for an empty cell, people left out and rows that can be missing', () => {
    const r = s('ReportResult').properties!;
    for (const reasons of [r.rows!.items!.properties!.reasons!, r.totals!.properties!.reasons!]) {
      const server = reasons.additionalProperties!.enum as string[];
      expect(server.filter((x) => !(NO_CELL_REASONS as readonly string[]).includes(x))).toEqual([]);
      expect(NO_CELL_REASONS.filter((x) => !server.includes(x))).toEqual(server.includes('NOT_OPEN') ? [] : B6C_REASONS);
    }
    expect(r.hiddenPeopleWhy!.items!.enum).toEqual([...HIDDEN_WHY]);
    const incomplete = r.incomplete!.enum as string[];
    for (const v of incomplete) expect(reportResultSchema.shape.incomplete.parse(v)).toBe(v);
  });
});
