/**
 * Real answers of the server for the reports and dashboard cards (`answers.json`): recorded from beatplan_back c884a66
 * while its own integration tests ran (test/integration/phase11-reports*.int-spec.ts, phase11-dashboards), shortened to
 * a few rows, nothing changed by hand; RPT-14, 21 and 23 again from 701ad46 (the employee filter, P11-B214), the two cards of targets from 05144f6. The people and shops in them are those of the server's test organizations.
 *
 * The in-browser mock never makes up a figure (P11-W85), so it cannot show places as rows, charts, or the rows behind a
 * group. With `setRecordedAnswers(true)` (browser tests: `__bp.recordedAnswers`) it answers the reports it does not
 * have itself with these. Off by default: nobody trying the sample organization sees figures of other people.
 */
import type { ReportRunRequest } from '../reports/schemas';

export interface RecordedRun {
  /** The test of the server that asked. */
  from: string;
  ask: Partial<ReportRunRequest> | null;
  answer: Record<string, unknown>;
}
export interface RecordedReport {
  /** Only when recorded from another version than `server` of the whole file. */
  server?: string;
  definition: Record<string, unknown> & { code: string; title: string; description: string | null; group: { code: string; label: string }; pickers: string[] };
  runs: RecordedRun[];
}
export interface RecordedAnswers {
  server: string;
  reports: RecordedReport[];
  /** One answer per reason why a value is empty, and one with columns left out; only the unit test draws them. */
  reasons: (RecordedRun & { what: string; code: string })[];
  /** One answer per card type the server was asked for: POST /dashboards/widgets/:id/data. */
  cards: { server?: string; from: string; answer: Record<string, unknown> & { widget: string } }[];
}

const KEY = 'beatplan.v2.mockRecordedAnswers';
export function setRecordedAnswers(on: boolean) {
  if (on) localStorage.setItem(KEY, '1');
  else localStorage.removeItem(KEY);
}
const wanted = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

/** The recorded answers, or null when no test asked for them (then the file is not even loaded). */
export async function recordedAnswers(): Promise<RecordedAnswers | null> {
  if (!wanted()) return null;
  return (await import('./answers.json')).default as unknown as RecordedAnswers;
}

/** The recorded answer nearest to a question: the same kind of choice (rows behind a group, a chosen place, a level). */
export function nearestRun(r: RecordedReport, ask: Partial<ReportRunRequest>): RecordedRun {
  const f = (x: Partial<ReportRunRequest> | null) => (x?.filters ?? {}) as Record<string, unknown>;
  const kind = (x: Partial<ReportRunRequest> | null) => [Boolean(x?.groupKey), Boolean(f(x).nodeId ?? f(x).territoryNodeId), f(x).level !== undefined];
  const want = kind(ask);
  const fits = (x: RecordedRun) => kind(x.ask).reduce((n, v, i) => n + (v === want[i] ? 1 : 0), 0) + (ask.groupKey && x.ask?.groupKey === ask.groupKey ? 1 : 0);
  return r.runs.reduce((best, x) => (fits(x) > fits(best) ? x : best));
}
