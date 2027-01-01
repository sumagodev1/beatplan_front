/**
 * Organization → Terminology (PHASE6_CONTRACT §1, §11.2; F.3.6): the platform term catalogue with the organization's
 * own words per language. The grey text of an empty field is the word the screens show (`wordOf`), never saved. PUT replaces the whole override set (a term left empty goes back to the default), under the
 * terminology version, with an audit reason.
 */
import { useMemo, useState } from 'react';
import { BookA, RotateCcw } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Callout, Card, EmptyState, IconButton, Input, PageHeader, SearchInput } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { toast } from '@/store/toast';
import { terminologyApi } from './api';
import { refreshTerminology } from './terminologySync';
import { tenantAuth } from '@/auth';
import { wordOf } from '@/lib/terminology';
import { invalidateStudio, labelOf, useStudioCached, useStudioPerms } from './hooks';
import { Gate } from './ui';
import type { Term } from './schemas';

type Draft = Record<string, { en: string; hi: string; mr: string }>;
const LANGS = ['en', 'hi', 'mr'] as const;
const draftOf = (terms: Term[]): Draft => Object.fromEntries(terms.map((x) => [x.key, { en: x.labels?.en ?? '', hi: x.labels?.hi ?? '', mr: x.labels?.mr ?? '' }]));

export function TerminologyWorkspace() {
  const perms = useStudioPerms();
  const data = useStudioCached('terminology', () => terminologyApi.get(), perms.terminologyView);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [q, setQ] = useState('');
  const save = useDialog();
  const base = useMemo(() => (data.data ? draftOf(data.data.terms) : {}), [data.data]);
  const current = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const customized = Object.values(current).filter((d) => LANGS.some((l) => d[l].trim())).length;
  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = new Map<string, Term[]>();
    for (const term of data.data?.terms ?? []) {
      if (s && !term.key.includes(s) && !labelOf(term.effective, term.key).toLowerCase().includes(s) && !labelOf(term.defaultLabels).toLowerCase().includes(s)) continue;
      out.set(term.group, [...(out.get(term.group) ?? []), term]);
    }
    return [...out.entries()];
  }, [data.data, q]);
  const set = (key: string, lang: (typeof LANGS)[number], v: string) => setDraft({ ...current, [key]: { ...current[key], [lang]: v } });
  const groupName = (g: string) => {
    const k = `tm.group.${g}` as MessageKey;
    return t(k) === k ? g : t(k);
  };

  return (
    <Gate allowed={perms.terminologyView} permission="terminology.term.manage">
      <PageHeader
        icon={BookA}
        title={t('tm.title')}
        description={t('tm.subtitle')}
        actions={perms.terminologyManage && data.data && (
          <div className="flex gap-2">
            <Button variant="ghost" icon={RotateCcw} disabled={!customized} onClick={() => setDraft(Object.fromEntries(Object.keys(current).map((k) => [k, { en: '', hi: '', mr: '' }])))} data-testid="tm-reset-all">
              {t('tm.resetAll')}
            </Button>
            <Button disabled={!dirty} onClick={() => save.open(true)} data-testid="tm-save">
              {t('st.save')}
            </Button>
          </div>
        )}
      />
      {!perms.terminologyManage && <Callout tone="info" className="mb-3">{t('st.readOnly')}</Callout>}
      {dirty && (
        <Callout tone="warning" className="mb-3" action={<Button size="sm" variant="ghost" onClick={() => setDraft(null)}>{t('tm.discard')}</Button>}>
          {t('tm.unsaved')}
        </Callout>
      )}
      {data.error && !data.data ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingState />
      ) : !data.data.terms.length ? (
        <EmptyState icon={BookA} title={t('tm.title')} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <SearchInput value={q} onChange={setQ} placeholder={t('tm.filter')} className="w-72" />
            <Badge tone="blue">{t('tm.customized', { n: customized })}</Badge>
          </div>
          {groups.map(([g, terms]) => (
            <Card key={g} padded={false} className="mb-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm" data-testid={`tm-group-${g}`}>
                <caption className="px-4 pt-3 text-left text-sm font-semibold text-ink-1">{groupName(g)}</caption>
                <thead>
                  <tr className="text-left text-xs text-ink-3">
                    <th scope="col" className="px-4 py-2 font-medium">{t('tm.term')}</th>
                    <th scope="col" className="px-2 py-2 font-medium">{t('tm.default')}</th>
                    {LANGS.map((l) => (
                      <th key={l} scope="col" className="px-2 py-2 font-medium">{t('tm.yours')} · {t(`st.labels.${l}` as MessageKey)}</th>
                    ))}
                    <th scope="col" className="px-2 py-2"><span className="sr-only">{t('tm.reset')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {terms.map((term) => {
                    const d = current[term.key];
                    const def = labelOf(term.defaultLabels, term.key);
                    return (
                      <tr key={term.key} className="border-t border-line" data-testid={`tm-row-${term.key}`}>
                        <th scope="row" className="px-4 py-2 text-left font-mono text-xs font-normal text-ink-3">{term.key}</th>
                        <td className="px-2 py-2 text-ink-2">{def}</td>
                        {LANGS.map((l) => (
                          <td key={l} className="px-2 py-1.5">
                            <Input
                              lang={l}
                              value={d[l]}
                              maxLength={120}
                              placeholder={wordOf(d, term.defaultLabels, l, term.key)}
                              disabled={!perms.terminologyManage}
                              aria-label={`${def} · ${t(`st.labels.${l}` as MessageKey)}`}
                              onChange={(e) => set(term.key, l, e.target.value)}
                              data-testid={`tm-${term.key}-${l}`}
                            />
                          </td>
                        ))}
                        <td className="px-2 py-1.5">
                          {perms.terminologyManage && LANGS.some((l) => d[l]) && (
                            <IconButton icon={RotateCcw} size="sm" label={`${t('tm.reset')}: ${def}`} onClick={() => setDraft({ ...current, [term.key]: { en: '', hi: '', mr: '' } })} />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ))}
        </>
      )}
      <ReasonDialog
        open={save.isOpen}
        title={t('tm.saveTitle')}
        description={t('tm.saveBody', { n: customized })}
        confirmLabel={t('st.save')}
        onClose={save.close}
        onConfirm={async (reason) => {
          const terms: Record<string, { en?: string; hi?: string; mr?: string } | null> = {};
          for (const [k, d] of Object.entries(current)) {
            const o = Object.fromEntries(LANGS.filter((l) => d[l].trim()).map((l) => [l, d[l].trim()]));
            terms[k] = Object.keys(o).length ? o : null;
          }
          await terminologyApi.put({ terms, version: data.data!.version, reason });
          save.close();
          setDraft(null);
          invalidateStudio();
          // §11.9.2: the menus and screens follow the new terms at once (the save moved the config version).
          const st = tenantAuth.store.getState();
          if (st.user) void refreshTerminology(st.user.tenant.id, true);
          toast.success(t('st.saved'));
        }}
      />
    </Gate>
  );
}
