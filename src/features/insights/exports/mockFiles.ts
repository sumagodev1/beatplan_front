/**
 * What the exports mock asks the mocks of the reports and of the builder for: they enter themselves here when they are
 * installed. The exports mock doesn't import them, because the insights mocks import each other and are loaded side by
 * side (src/auth), so one of them could be used before it was ready.
 */
type Caller = { tenantId: string; userId: string };
export interface MockFileContent {
  title: string;
  count: number;
  header: string[];
  rows: unknown[][];
}
export const mockFiles: {
  report?: (c: Caller, code: string, body: Record<string, unknown>) => MockFileContent;
  query?: (c: Caller, raw: unknown) => MockFileContent;
  view?: (c: Caller, id: string) => { name: string; report: string | null; query: Record<string, unknown> };
} = {};
