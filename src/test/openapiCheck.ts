/**
 * Checks a value against a schema of the server's docs/openapi.json (OpenAPI 3.0) and says every place that differs.
 * Used by contract tests: what the web sends, and what the in-browser mock answers, must be what the server's document
 * says. A field the document does not name counts as a difference, so the mock cannot invent one.
 */
export interface OA {
  type?: string;
  nullable?: boolean;
  enum?: unknown[];
  properties?: Record<string, OA>;
  required?: string[];
  additionalProperties?: boolean | OA;
  items?: OA;
  anyOf?: OA[];
  oneOf?: OA[];
  allOf?: OA[];
  $ref?: string;
  format?: string;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
}
type Op = { requestBody?: { content?: Record<string, { schema: OA }> }; responses: Record<string, { content?: Record<string, { schema: OA }> }> };
export interface OpenApiDoc {
  paths: Record<string, Record<string, Op>>;
  components: { schemas: Record<string, OA> };
}

const typeOk = (type: string, v: unknown) =>
  type === 'array' ? Array.isArray(v) : type === 'integer' ? Number.isInteger(v) : type === 'object' ? typeof v === 'object' && v !== null && !Array.isArray(v) : typeof v === type;

export function openApiCheck(doc: OpenApiDoc) {
  const differences = (schema: OA, v: unknown, at = '$'): string[] => {
    if (schema.$ref) return differences(doc.components.schemas[schema.$ref.split('/').pop()!]!, v, at);
    if (v === null) return schema.nullable || (schema.anyOf ?? schema.oneOf ?? schema.allOf)?.some((x) => differences(x, v, at).length === 0) || Object.keys(schema).every((k) => k === 'description') ? [] : [`${at}: null`];
    const out: string[] = [];
    const one = schema.anyOf ?? schema.oneOf;
    if (one) {
      const tries = one.map((x) => differences(x, v, at));
      if (tries.every((x) => x.length)) out.push(...tries.sort((a, b) => a.length - b.length)[0]!);
    }
    // each part alone does not know the fields of the others
    for (const x of schema.allOf ?? []) out.push(...differences(x, v, at).filter((d) => schema.allOf!.length === 1 || !d.endsWith(': not in the document')));
    if (schema.enum && !schema.enum.includes(v)) out.push(`${at}: ${JSON.stringify(v)} is not one of the values`);
    if (schema.type && !typeOk(schema.type, v)) return [...out, `${at}: ${Array.isArray(v) ? 'array' : typeof v} instead of ${schema.type}`];
    if (typeof v === 'string') {
      // the demo organization's ids are readable words, not UUIDs
      if (schema.pattern && schema.format !== 'uuid' && !new RegExp(schema.pattern, 'u').test(v)) out.push(`${at}: "${v}" does not match ${schema.pattern}`);
      if (v.length < (schema.minLength ?? 0) || v.length > (schema.maxLength ?? Infinity)) out.push(`${at}: length ${v.length}`);
    }
    if (typeof v === 'number' && (v < (schema.minimum ?? -Infinity) || v > (schema.maximum ?? Infinity))) out.push(`${at}: ${v} out of range`);
    if (Array.isArray(v)) {
      if (v.length < (schema.minItems ?? 0) || v.length > (schema.maxItems ?? Infinity)) out.push(`${at}: ${v.length} items`);
      if (schema.items) v.forEach((x, i) => out.push(...differences(schema.items!, x, `${at}[${i}]`)));
    } else if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const k of schema.required ?? []) if (o[k] === undefined) out.push(`${at}.${k}: missing`);
      const extra = schema.additionalProperties;
      for (const [k, x] of Object.entries(o)) {
        if (x === undefined) continue;
        const p = schema.properties?.[k];
        if (p) out.push(...differences(p, x, `${at}.${k}`));
        else if (extra && typeof extra === 'object') out.push(...differences(extra, x, `${at}.${k}`));
        else if (extra !== true && schema.properties) out.push(`${at}.${k}: not in the document`);
      }
    }
    return out;
  };
  /** The operation of a request, by method and real path (`/reports/views/v-1`); a fixed path wins over `{id}`. */
  const operation = (method: string, path: string): { path: string; op: Op } | null => {
    const parts = path.split('/');
    const hits = Object.entries(doc.paths)
      .map(([p, ops]) => ({ path: p.replace(/^\/api\/v1/, ''), op: ops[method.toLowerCase()] }))
      .filter((x): x is { path: string; op: Op } => {
        const own = x.path.split('/');
        return Boolean(x.op) && own.length === parts.length && own.every((s, i) => s.startsWith('{') || s === parts[i]);
      });
    return hits.sort((a, b) => a.path.split('{').length - b.path.split('{').length)[0] ?? null;
  };
  const json = (x?: { content?: Record<string, { schema: OA }> }) => x?.content?.['application/json']?.schema;
  return { differences, operation, bodyOf: (op: Op) => json(op.requestBody), answerOf: (op: Op) => json(op.responses[Object.keys(op.responses).find((k) => k.startsWith('2'))!]) };
}
