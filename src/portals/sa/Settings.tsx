/**
 * Super Admin → platform system settings (PHASE3_CLOSEOUT_CONTRACT E3, SA-11) on GET / PATCH /platform/settings:
 * billing policy, platform security and quota alert thresholds. Each section is its own validated form saved with a
 * reason (min 5) and the settings `version` (optimistic: 409 CONFLICT → reload and redo); the change history comes
 * from GET /platform/settings/history (filter by setting, page in the URL).
 */
import { useState } from 'react';
import { History, RefreshCw, RotateCcw, Save, Settings2 } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { t, type MessageKey } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Button, Callout, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, Panel, Select } from '@/components/ui';
import { MapSettingsPanel } from '@/features/maps/MapSettings';
import { platformApi } from '@/features/platform/api';
import { isMissingEndpoint } from '@/features/platform/errors';
import { CLOSEOUT_REASON_MIN, SETTING_KEYS, type PlatformSettings, type SettingKey, type SettingValues, type SettingsHistoryRow } from '@/features/platform/schemas';
import { FIELDS, fromDraft, settingErrors, toDraft, type Draft } from '@/features/platform/rules';
import { Async, DiffTable, ErrorState, Pager, ReasonDialog, ReadOnlyNotice, WriteButton, useCanWritePlatform, usePaged, useUrlFilters, useUrlPage } from '@/features/platform/ui';

const isConflict = (e: unknown) => e instanceof ApiError && e.code === 'CONFLICT';

export default function SettingsPage() {
  const st = useAsync(() => platformApi.settings(), []);
  const [historyNonce, setHistoryNonce] = useState(0);
  return (
    <>
      <PageHeader
        title={t('sa.set.title')}
        icon={Settings2}
        description={st.data?.updatedAt ? t('sa.set.lastSaved', { at: fmtDateTime(st.data.updatedAt), by: updatedByName(st.data.updatedBy) }) : t('sa.set.description')}
        actions={
          <Button size="sm" icon={RefreshCw} onClick={st.reload} loading={st.loading && Boolean(st.data)}>
            {t('p.refresh')}
          </Button>
        }
      />
      <ReadOnlyNotice />
      <Async state={st} missingAsPending>
        {(data) => (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            {SETTING_KEYS.map((k) => (
              <SettingSection
                key={`${k}:${JSON.stringify(data.settings[k])}`}
                settingKey={k}
                data={data}
                onSaved={() => {
                  st.reload();
                  setHistoryNonce((n) => n + 1);
                }}
                onReload={st.reload}
              />
            ))}
          </div>
        )}
      </Async>
      <div className="mt-4">
        <MapSettingsPanel />
      </div>
      {!isMissingEndpoint(st.error) && <SettingsHistory nonce={historyNonce} />}
    </>
  );
}

function updatedByName(v: PlatformSettings['updatedBy']): string {
  return v?.name ?? t('sa.set.system');
}

function SettingSection({ settingKey, data, onSaved, onReload }: { settingKey: SettingKey; data: PlatformSettings; onSaved: () => void; onReload: () => void }) {
  const canWrite = useCanWritePlatform();
  const initial = toDraft(settingKey, data.settings[settingKey]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const errors = settingErrors(settingKey, draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const valid = Object.keys(errors).length === 0;
  const slug = settingKey.replace('.', '-');
  const label = (f: string) => t(`sa.set.${settingKey}.${f}` as MessageKey);
  return (
    <Panel
      title={t(`sa.set.${settingKey}` as MessageKey)}
      description={t(`sa.set.${settingKey}.hint` as MessageKey)}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button size="sm" variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={() => setDraft(initial)}>
            {t('p.discard')}
          </Button>
          <WriteButton size="sm" variant="primary" icon={Save} disabled={!dirty || !valid} onClick={() => setSaving(true)} data-testid={`save-${slug}`}>
            {t('p.save')}
          </WriteButton>
        </div>
      }
    >
      <form
        className="space-y-3"
        data-testid={`setting-${slug}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && valid && canWrite) setSaving(true);
        }}
      >
        {FIELDS[settingKey].map((f) => {
          const id = `${slug}-${f.name}`;
          return (
            <Field
              key={f.name}
              label={label(f.name)}
              htmlFor={id}
              required
              error={errors[f.name] ?? null}
              hint={f.kind === 'list' ? t('sa.set.listHint', { unit: f.unit ? t(f.unit) : '' }) : f.unit ? t(f.unit) : undefined}
            >
              <Input
                id={id}
                inputMode={f.kind === 'int' ? 'numeric' : 'text'}
                value={draft[f.name] ?? ''}
                disabled={!canWrite}
                aria-invalid={errors[f.name] ? true : undefined}
                onChange={(e) => setDraft((d) => ({ ...d, [f.name]: e.target.value }))}
              />
            </Field>
          );
        })}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
      {conflict && (
        <Callout
          tone="warning"
          className="mt-3"
          title={t('err.CONFLICT.title')}
          action={
            <Button
              size="xs"
              icon={RefreshCw}
              onClick={() => {
                setConflict(false);
                onReload();
              }}
            >
              {t('sa.set.reload')}
            </Button>
          }
        >
          <span data-testid="settings-conflict">{t('err.CONFLICT.VERSION_CONFLICT')}</span>
        </Callout>
      )}
      <ReasonDialog
        open={saving}
        title={t('sa.set.saveTitle', { name: t(`sa.set.${settingKey}` as MessageKey) })}
        description={t('sa.set.saveBody')}
        confirmLabel={t('p.save')}
        minReason={CLOSEOUT_REASON_MIN}
        onClose={() => setSaving(false)}
        onConfirm={async (reason) => {
          try {
            await platformApi.updateSetting(settingKey, fromDraft(settingKey, draft) as SettingValues[typeof settingKey], reason, data.version);
          } catch (e) {
            if (!isConflict(e)) throw e;
            // Someone saved a newer version: keep the draft, explain, offer a reload.
            setSaving(false);
            setConflict(true);
            return;
          }
          setSaving(false);
          toast.success(t('sa.set.saved', { name: t(`sa.set.${settingKey}` as MessageKey) }));
          onSaved();
        }}
      >
        <DiffTable before={data.settings[settingKey]} after={valid ? fromDraft(settingKey, draft) : data.settings[settingKey]} beforeLabel={t('sa.set.current')} afterLabel={t('sa.set.new')} />
      </ReasonDialog>
    </Panel>
  );
}

function SettingsHistory({ nonce }: { nonce: number }) {
  const { get, set } = useUrlFilters('hpage');
  const key = get('hkey');
  const rows = usePaged((page) => platformApi.settingsHistory({ key: key || undefined, page }), [key, nonce], useUrlPage('hpage'));
  return (
    <Panel
      className="mt-4"
      title={t('sa.set.history')}
      description={t('sa.set.historyHint')}
      bodyClassName="p-0"
      actions={
        <FilterBar>
          <Select
            selectSize="sm"
            aria-label={t('sa.set.historyKey')}
            value={key}
            onChange={(v) => set('hkey', v)}
            placeholder={t('sa.set.allSettings')}
            options={SETTING_KEYS.map((k) => ({ value: k, label: t(`sa.set.${k}` as MessageKey) }))}
            className="w-48"
          />
        </FilterBar>
      }
      footer={rows.data ? <Pager page={rows.page} pageSize={rows.data.pageSize} total={rows.data.total} hasMore={rows.data.hasMore} onPage={rows.setPage} className="px-0 py-0" /> : undefined}
    >
      {rows.error ? (
        <ErrorState error={rows.error} onRetry={rows.reload} missingAsPending compact />
      ) : (
        <DataTable<SettingsHistoryRow>
          rows={rows.data?.rows ?? []}
          rowKey={(r) => r.id}
          pageSize={100}
          dense
          empty={rows.loading ? <EmptyState title={t('common.loading')} compact /> : <EmptyState icon={History} title={t('sa.set.noHistory')} compact />}
          columns={[
            { key: 'when', header: t('p.col.when'), sortable: false, cell: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.createdAt)}</span> },
            { key: 'key', header: t('sa.set.historyKey'), sortable: false, cell: (r) => ((SETTING_KEYS as readonly string[]).includes(r.key) ? t(`sa.set.${r.key}` as MessageKey) : r.key) },
            { key: 'change', header: t('sa.set.change'), sortable: false, cell: (r) => <DiffTable before={r.before} after={r.after} beforeLabel={t('sa.set.before')} afterLabel={t('sa.set.after')} /> },
            { key: 'by', header: t('sa.set.by'), sortable: false, cell: (r) => r.actorName ?? '—', hideBelow: 'md' },
            { key: 'reason', header: t('p.col.reason'), sortable: false, cell: (r) => r.reason ?? '—', hideBelow: 'lg' },
          ]}
        />
      )}
    </Panel>
  );
}
