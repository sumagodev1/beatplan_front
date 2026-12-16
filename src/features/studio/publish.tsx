/**
 * Publish with impact preview (PHASE6_CONTRACT §11.3 / §11.4): the preview is the server's dry run of the same publish
 * call (next version, field diff, breaking changes, records / submissions affected, records per state). Save-time
 * problems come back as 400 VALIDATION_FAILED details and block publishing; breaking changes need an explicit
 * confirmation (acceptBreaking). Records keep the version they were created with.
 */
import { useEffect, useState } from 'react';
import { Rocket } from 'lucide-react';
import { getLocale, t, type MessageKey } from '@/i18n';
import { ApiError } from '@/api/errors';
import { Badge, Callout, Checkbox } from '@/components/ui';
import { ActionError, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { entitiesApi, loadSourceOptions, mastersApi } from './api';
import { labelOf, useStudioCached, useStudioPerms } from './hooks';
import type { PublishResult } from './schemas';
import { issueText, schemaPathLabel, type DesignerSources } from '@/features/forms/SchemaDesigner';
import { labelIn, type FormSchema, type SchemaIssue } from '@/features/forms/engine';
import type { OptionLoader } from '@/features/forms/FormRenderer';

const codeText = (prefix: string, code: string, params?: Record<string, unknown>) => {
  const k = `${prefix}.${code}` as MessageKey;
  const vars = Object.fromEntries(Object.entries(params ?? {}).map(([a, b]) => [a, Array.isArray(b) ? b.join(', ') : typeof b === 'object' && b ? Object.entries(b).map(([x, y]) => `${x} ${String(y)}`).join(', ') : String(b)]));
  return t(k) === k ? code : t(k, vars);
};
type Detail = { path?: string; code?: string; message?: string; params?: Record<string, unknown> };
/** 400 VALIDATION_FAILED details of a definition (paths like `definition.schema.fields.0.type`). */
export function problemDetails(e: unknown): Detail[] | null {
  if (!(e instanceof ApiError) || e.code !== 'VALIDATION_FAILED' || !Array.isArray(e.details)) return null;
  return e.details as Detail[];
}
/**
 * Problems in plain language: what is wrong, on which field / state / step (its label, not the engine path — the
 * path stays in the tooltip). `onPick` turns the name into a link that selects the item.
 */
export function ProblemList({ details, testId, pathLabel, onPick }: { details: Detail[]; testId?: string; pathLabel?: (path: string) => string | null; onPick?: (path: string) => void }) {
  return (
    <ul className="list-disc pl-4 text-xs" data-testid={testId}>
      {details.map((d, i) => {
        const name = d.path ? (pathLabel?.(d.path) ?? null) : null;
        const text = d.code ? issueText({ path: d.path ?? '', code: d.code, params: d.params } as SchemaIssue) : d.message;
        return (
          <li key={i} title={d.path || undefined}>
            {name &&
              (onPick ? (
                <button type="button" className="font-medium text-brand-700 underline-offset-2 hover:underline" onClick={() => onPick(d.path!)}>
                  {name}
                </button>
              ) : (
                <span className="font-medium">{name}</span>
              ))}
            {name ? ': ' : ''}
            {text}
          </li>
        );
      })}
    </ul>
  );
}

export type PublishRun = (body: { reason: string; dryRun: boolean; acceptBreaking?: boolean }) => Promise<PublishResult>;

export function PublishDialog({ open, title, run, onClose, onPublished, schema }: { open: boolean; title: string; run: PublishRun; onClose: () => void; onPublished: (r: PublishResult) => void; schema?: FormSchema | null }) {
  const [preview, setPreview] = useState<PublishResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [accept, setAccept] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setPreview(null);
    setError(null);
    setAccept(false);
    run({ reason: t('pub.previewReason'), dryRun: true }).then(
      (p) => live && setPreview(p),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const problems = problemDetails(error);
  const needsAccept = Boolean(preview?.breaking.length);
  // a field that becomes unique while records repeat a value cannot be published (409 UNIQUE_DUPLICATES)
  const blocked = !preview || (needsAccept && !accept) || Boolean(preview.impact.duplicates.length);
  const changed = preview?.diff.changed ?? [];
  /** Field key → its label in the draft (removed fields keep their key). */
  const fieldName = (k: string): string => {
    // repeat children come as `<repeat>.<child>` (§11.8.2)
    const [head, child] = k.split('.');
    const f = schema?.fields.find((x) => x.key === head);
    const name = f ? labelIn(f.labels, getLocale(), head) : head;
    if (child === undefined) return name;
    const c = f?.fields?.find((x) => x.key === child);
    return `${name} › ${c ? labelIn(c.labels, getLocale(), child) : child}`;
  };
  /** A change kind; `fields.<child>.<change>` is a change of a repeat's child field. */
  const changeText = (key: string, x: string) => {
    const m = /^fields\.([^.]+)\.(.+)$/.exec(x);
    return m ? `${fieldName(`${key}.${m[1]}`).split(' › ').pop()}: ${codeText('pub.change', m[2])}` : codeText('pub.change', x);
  };
  const duplicates = preview?.impact.duplicates ?? [];
  return (
    <ReasonDialog
      open={open}
      title={title}
      confirmLabel={t('pub.confirm')}
      onClose={onClose}
      canConfirm={!blocked}
      missing={!preview ? [t('pub.fixProblems')] : preview.impact.duplicates.length ? [t('pub.duplicatesTitle')] : needsAccept && !accept ? [t('pub.acceptBreaking')] : []}
      onConfirm={async (reason) => {
        const r = await run({ reason, dryRun: false, acceptBreaking: needsAccept ? accept : undefined });
        onPublished(r);
      }}
    >
      <div data-testid="publish-preview">
        {problems ? (
          <Callout tone="danger" title={t('pub.problems')}>
            <ProblemList details={problems} testId="publish-problems" pathLabel={(p) => schemaPathLabel(schema, p)} />
          </Callout>
        ) : error ? (
          <ActionError error={error} />
        ) : !preview ? (
          <LoadingState />
        ) : (
          <div className="space-y-2 text-sm">
            <p className="flex items-center gap-2 text-ink-1">
              <Rocket className="h-4 w-4 text-ink-3" aria-hidden />
              {preview.fromVersion ? t('pub.fromTo', { from: preview.fromVersion, n: preview.toVersion }) : t('pub.toVersion', { n: preview.toVersion })}
            </p>
            <ul className="flex flex-wrap gap-1.5">
              <li><Badge tone="green">{t('pub.added', { n: preview.diff.added.length })}</Badge></li>
              <li><Badge tone="amber">{t('pub.changed', { n: changed.length })}</Badge></li>
              <li><Badge tone="red">{t('pub.removed', { n: preview.diff.removed.length })}</Badge></li>
            </ul>
            {(preview.diff.added.length > 0 || preview.diff.removed.length > 0 || changed.length > 0) && (
              <ul className="space-y-0.5 text-xs text-ink-2" data-testid="publish-diff">
                {preview.diff.added.map((k) => <li key={`a${k}`} title={k}>+ {fieldName(k)}</li>)}
                {changed.map((c) => <li key={`c${c.key}`} title={c.key}>~ {fieldName(c.key)} ({c.changes.map((x) => changeText(c.key, x)).join(', ')})</li>)}
                {preview.diff.removed.map((k) => <li key={`r${k}`} title={k}>− {fieldName(k)}</li>)}
              </ul>
            )}
            <Impact preview={preview} />
            {duplicates.length > 0 && (
              <Callout tone="danger" title={t('pub.duplicatesTitle')}>
                <ul className="list-disc pl-4 text-xs" data-testid="publish-duplicates">
                  {duplicates.map((d) => (
                    <li key={d.field}>
                      <span className="font-medium" title={d.field}>{fieldName(d.field)}</span> — {t('pub.duplicates', { values: d.values.join(', ') })}
                    </li>
                  ))}
                </ul>
              </Callout>
            )}
            {needsAccept && (
              <Callout tone="warning" title={t('pub.breaking')}>
                <ul className="list-disc pl-4 text-xs" data-testid="publish-breaking">
                  {preview.breaking.map((b, i) => <li key={i}><span className="font-medium" title={b.key}>{fieldName(b.key)}</span> — {codeText('pub.code', b.reason, b.params)}</li>)}
                </ul>
                <div className="mt-2">
                  <Checkbox checked={accept} onChange={setAccept} label={t('pub.acceptBreaking')} />
                </div>
              </Callout>
            )}
          </div>
        )}
      </div>
    </ReasonDialog>
  );
}

function Impact({ preview }: { preview: PublishResult }) {
  const i = preview.impact;
  const lines: string[] = [];
  if (i.records !== undefined) lines.push(t('pub.records', { n: i.records }));
  if (i.recordsOnOlderVersions) lines.push(t('pub.inFlight', { n: i.recordsOnOlderVersions }));
  if (i.byVersion.length > 1) lines.push(`${t('pub.byVersion')}: ${i.byVersion.map((v) => t('pub.versionCount', { v: v.version, n: v.records })).join(' · ')}`);
  if (i.submissions !== undefined) lines.push(t('pub.submissions', { n: i.submissions }));
  if (i.pendingRequests) lines.push(t('pub.pendingRequests', { n: i.pendingRequests }));
  return (
    <div className="space-y-1 text-xs text-ink-2" data-testid="publish-impact">
      {lines.map((l) => <p key={l}>{l}</p>)}
      {i.perState.length > 0 && <p>{t('pub.perState')}: {i.perState.map((s) => `${s.stateKey} ${s.count}`).join(' · ')}</p>}
    </div>
  );
}

/** Master lists and entities the designer can point option sources / lookups to, plus the option loader. */
export function useDesignerSources(): { sources: DesignerSources; loadOptions: OptionLoader } {
  const perms = useStudioPerms();
  const masters = useStudioCached('masters', () => mastersApi.lists(), perms.mastersView);
  const entities = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  return {
    sources: {
      masters: (masters.data ?? []).map((m) => ({ key: m.key, label: labelOf(m.labels, m.key) })),
      entities: [
        ...(entities.data ?? []).filter((e) => e.status !== 'INACTIVE').map((e) => ({ key: e.key, label: labelOf(e.labels, e.key) })),
        { key: 'customer', label: t('st.core.customer') },
        { key: 'user', label: t('st.core.user') },
      ],
    },
    loadOptions,
  };
}
export const loadOptions: OptionLoader = (source) => loadSourceOptions(source).then((rows) => rows.map((r) => ({ value: r.value, label: labelOf(r.labels, r.value), color: r.color, parent: r.parentCode ?? r.parentValueId })));
