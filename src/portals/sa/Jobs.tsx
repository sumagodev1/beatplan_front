/** Super Admin → scheduled jobs (GET /platform/jobs, POST /platform/jobs/:key/run): last run and "run now" with a reason. */
import { useState } from 'react';
import { Play, Timer } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, DataTable, EmptyState, Field, Input, PageHeader, Panel } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel } from '@/features/platform/errors';
import type { JobRow } from '@/features/platform/schemas';
import { Async, ReasonDialog } from '@/features/platform/ui';

export default function JobsPage() {
  const jobs = useAsync(() => platformApi.jobs(), []);
  const [running, setRunning] = useState<JobRow | null>(null);
  const [asOf, setAsOf] = useState('');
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
                { key: 'err', header: t('sa.jobs.result'), cell: (r) => (r.lastRun?.error ? <span className="text-red-700">{r.lastRun.error}</span> : r.lastRun?.summary ? <code className="text-xs break-all">{JSON.stringify(r.lastRun.summary)}</code> : '—'), sortable: false, hideBelow: 'lg' },
                {
                  key: 'run',
                  header: <span className="sr-only">{t('p.col.actions')}</span>,
                  sortable: false,
                  cell: (r) => (
                    <Button size="xs" icon={Play} onClick={() => setRunning(r)} aria-label={t('sa.jobs.runNamed', { key: r.key })}>
                      {t('sa.jobs.run')}
                    </Button>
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
        onClose={() => {
          setRunning(null);
          setAsOf('');
        }}
        onConfirm={async (reason) => {
          const r = await platformApi.runJob(running!.key, { asOf: asOf || undefined, reason });
          toast.success(t('sa.jobs.ran', { key: r.jobKey, status: codeLabel('p.jobStatus', r.status) }));
          setRunning(null);
          setAsOf('');
          jobs.reload();
        }}
      >
        <Field label={t('sa.jobs.asOf')} hint={t('sa.jobs.asOfHint')}>
          <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
      </ReasonDialog>
    </>
  );
}
