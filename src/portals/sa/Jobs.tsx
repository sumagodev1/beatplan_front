/** Super Admin → scheduled jobs (GET /platform/jobs, POST /platform/jobs/:key/run): last run and "run now" with a reason. */
import { useState } from 'react';
import { Play, Timer } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, DataTable, EmptyState, Field, Input, PageHeader, Panel } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel } from '@/features/platform/errors';
import { jobAsOfError, platformToday, type JobRow } from '@/features/platform/schemas';
import { Async, ReasonDialog, TEXT_TONE, WriteButton } from '@/features/platform/ui';

export default function JobsPage() {
  const jobs = useAsync(() => platformApi.jobs(), []);
  const [running, setRunning] = useState<JobRow | null>(null);
  const [asOf, setAsOf] = useState('');
  const today = platformToday();
  // D4: the server refuses a future day (400); say so before sending.
  const asOfError = jobAsOfError(asOf, today);
  // P10-W49: the day the run is for, as the field is now (an empty or half-cleared field runs for today).
  const runDay = asOf || today;
  return (
    <>
      <PageHeader title={t('sa.jobs.title')} icon={Timer} description={t('sa.jobs.description')} />
      <Panel title={t('sa.jobs.list')} bodyClassName="p-0">
        <Async state={jobs} isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Timer} title={t('sa.jobs.none')} compact />}>
          {(rows) => (
            <DataTable
              rows={rows}
              rowKey={(r) => r.key}
              dense
              columns={[
                {
                  key: 'key',
                  header: t('sa.jobs.job'),
                  cell: (r) => (
                    <span>
                      <span className="block font-mono text-xs">{r.key}</span>
                      <span className="text-xs text-ink-3">{r.description}</span>
                    </span>
                  ),
                  sortValue: (r) => r.key,
                },
                { key: 'schedule', header: t('sa.jobs.schedule'), cell: (r) => r.schedule, hideBelow: 'md' },
                { key: 'status', header: t('sa.jobs.lastRun'), cell: (r) => (r.lastRun ? <Badge tone={r.lastRun.status === 'SUCCEEDED' ? 'green' : r.lastRun.status === 'FAILED' ? 'red' : 'amber'}>{codeLabel('p.jobStatus', r.lastRun.status)}</Badge> : <Badge tone="neutral">{t('sa.jobs.never')}</Badge>), sortable: false },
                { key: 'when', header: t('p.col.when'), cell: (r) => (r.lastRun ? `${fmtDateTime(r.lastRun.startedAt)} · ${codeLabel('p.trigger', r.lastRun.trigger)}` : '—'), sortable: false, hideBelow: 'md' },
                { key: 'err', header: t('sa.jobs.result'), cell: (r) => (r.lastRun?.error ? <span className={TEXT_TONE.danger}>{r.lastRun.error}</span> : r.lastRun?.summary ? <code className="text-xs break-all">{JSON.stringify(r.lastRun.summary)}</code> : '—'), sortable: false, hideBelow: 'lg' },
                {
                  key: 'run',
                  header: <span className="sr-only">{t('p.col.actions')}</span>,
                  sortable: false,
                  cell: (r) => (
                    <WriteButton size="xs" icon={Play} onClick={() => setRunning(r)} aria-label={t('sa.jobs.runNamed', { key: r.key })}>
                      {t('sa.jobs.run')}
                    </WriteButton>
                  ),
                },
              ]}
            />
          )}
        </Async>
      </Panel>
      <ReasonDialog
        open={Boolean(running)}
        title={running ? t('sa.jobs.runNamed', { key: running.key }) : ''}
        description={t('sa.jobs.runBody')}
        confirmLabel={t('sa.jobs.run')}
        missing={asOfError ? [t('sa.jobs.asOf')] : []}
        footerNote={t(runDay === today ? 'sa.jobs.runsForToday' : 'sa.jobs.runsFor', { day: fmtDate(runDay) })}
        onClose={() => {
          setRunning(null);
          setAsOf('');
        }}
        onConfirm={async (reason) => {
          const started = await platformApi.runJob(running!.key, { asOf: asOf || undefined, reason });
          // D4: the run continues in the background; follow it briefly, the table shows the final state either way.
          let r = started;
          for (let i = 0; i < 20 && r.status === 'RUNNING'; i++) {
            await new Promise((res) => setTimeout(res, 1000));
            r = await platformApi.getJobRun(started.id).catch(() => r);
          }
          toast.success(t('sa.jobs.ran', { key: r.jobKey, status: codeLabel('p.jobStatus', r.status) }));
          setRunning(null);
          setAsOf('');
          jobs.reload();
        }}
      >
        <Field label={t('sa.jobs.asOf')} hint={t('sa.jobs.asOfHint')} error={asOfError ? t(asOfError as 'v.notFuture') : null} path="asOf">
          <Input type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} data-testid="sa-job-asof" />
        </Field>
      </ReasonDialog>
    </>
  );
}
