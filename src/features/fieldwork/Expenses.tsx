/**
 * Phase 9 expenses on the web (PHASE9_CONTRACT §8, A2.7 OA-21 / MG-09 / EW): claims review (filters, violations,
 * the claim with its items, receipts and policy violations; approve with per-item adjustments, reject or return
 * with a comment — the actions are what the tenant's published `expense_claim` workflow offers this caller), expense
 * policies (caps, rate per km, receipt thresholds, distance tolerance, who they apply to, effective dates) and the
 * finance export. Claims are filed on the phone; my expenses (employee portal) is read-only.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, Download, FileSpreadsheet, Plus, Receipt, ScrollText, ShieldCheck, Wallet } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { addDays, orgDayOf } from '@/lib/time';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FilterBar,
  Input,
  KeyValue,
  MultiSelect,
  NumberInput,
  PageHeader,
  SearchInput,
  Select,
  Tabs,
  Textarea,
  Timeline,
  type Column,
} from '@/components/ui';
import { ActionError, LoadingState, Pager, useAttemptKey, useDebounced, usePaged } from '@/features/platform/ui';
import { errorMessage } from '@/features/platform/errors';
import { useMaster } from '@/features/orgcore/ui';
import { labelOf } from '@/features/studio/hooks';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { confirm, toast } from '@/store/toast';
import { expensesApi, filesApi, type PolicyInput } from './api';
import { useFileViewer } from './FileViewer';
import { POLICY_PERIODS, type ClaimDetail, type ClaimRow, type ExpenseExportRow, type ExpensePolicy } from './schemas';
import { PlacesHidden } from './PlacesHidden';
import { codeWord, errorFacts, StateLabel, useData, useFieldFormat, useP9, useMyUserId, usePolicyValue, useWorkflowStateOptions, historyTitle, useStateLabel } from './ui';

/** §11.12: the workflow marks the claim actions that take item adjustments (no action code is known to the web). */
const takesAdjustments = (a: { allowsItemAdjustments: boolean }) => a.allowsItemAdjustments;
/** A move back to an open state (return) or to a cancelled one (reject) is shown as a danger action. */
const isBackward = (category: string | undefined) => category === 'CANCELLED' || category === 'OPEN';
/** Categories of the claim workflow's states (GET /admin/expense-claims/states), for the action buttons' emphasis. */
function useClaimStateCategories() {
  const res = useData(() => expensesApi.states(), []);
  return useMemo(() => new Map((res.data ?? []).map((x) => [x.code, x.category])), [res.data]);
}
const useMe = useMyUserId;
const moneyIn = (fmt: ReturnType<typeof useFieldFormat>, currency: string, v: number | null | undefined) => {
  if (v === null || v === undefined) return '—';
  try {
    return new Intl.NumberFormat(fmt.numberLocale ?? undefined, { style: 'currency', currency }).format(v);
  } catch {
    return `${currency} ${fmt.num(v)}`;
  }
};

/* ---------------- page (org / manager) ---------------- */
type Tab = 'claims' | 'policies' | 'exports';
export function ExpensesPage({ policies = false }: { policies?: boolean }) {
  const p = useP9();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const all: [Tab, boolean][] = policies
    ? [['policies', p.policyManage]]
    : [
        ['claims', p.claimView || p.claimApprove],
        ['exports', p.claimExport],
      ];
  const tabs = all.filter(([, ok]) => ok).map(([k]) => k);
  const raw = params.get('tab') as Tab | null;
  const tab = raw && tabs.includes(raw) ? raw : tabs[0];
  return (
    <>
      <PageHeader
        icon={policies ? ShieldCheck : Wallet}
        title={policies ? t('p9.exp.policiesTitle') : t('p9.exp.title')}
        description={policies ? t('p9.exp.policiesSubtitle') : t('p9.exp.subtitle', { employees: term.employees.toLowerCase() })}
      />
      {!tab ? (
        <DeniedState />
      ) : (
        <>
          {tabs.length > 1 && (
            <Tabs
              className="mb-4"
              value={tab}
              onChange={(k) => setParams({ tab: k }, { replace: true })}
              items={[
                { key: 'claims', label: t('p9.exp.claims'), icon: Receipt, hidden: !tabs.includes('claims') },
                { key: 'exports', label: t('p9.exp.exports'), icon: FileSpreadsheet, hidden: !tabs.includes('exports') },
              ]}
            />
          )}
          {tab === 'claims' && <ClaimsPanel />}
          {tab === 'policies' && <PoliciesPanel />}
          {tab === 'exports' && <ExportsPanel />}
        </>
      )}
    </>
  );
}

/* ---------------- claims ---------------- */
export function ClaimsPanel({ mine = false }: { mine?: boolean }) {
  const fmt = useFieldFormat();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [violation, setViolation] = useState(false);
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const open = params.get('claim');
  const setOpen = (id: string | null) =>
    setParams(
      (x) => {
        if (id) x.set('claim', id);
        else x.delete('claim');
        return x;
      },
      { replace: true },
    );
  const list = usePaged(
    (pg) => expensesApi.claims({ status: status || undefined, violation: violation || undefined, mine: mine || undefined, q: dq || undefined, page: pg, pageSize: 25 }),
    [status, violation, mine, dq],
  );
  // §11.8: the claim workflow's states are tenant data (GET /admin/expense-claims/states).
  const stateOptions = useWorkflowStateOptions(expensesApi.states);
  const cols: Column<ClaimRow>[] = [
    {
      key: 'number',
      header: t('p9.exp.claim'),
      cell: (r) => (
        <button type="button" className="text-left font-medium text-brand-700 hover:underline" onClick={() => setOpen(r.id)} data-testid="p9-claim-open">
          {r.number}
          {r.title && <span className="block text-xs font-normal text-ink-3">{r.title}</span>}
        </button>
      ),
    },
    ...(mine ? [] : [{ key: 'who', header: t('p9.person'), cell: (r: ClaimRow) => r.userName }]),
    { key: 'period', header: t('p9.exp.period'), cell: (r) => fmt.range(r.periodFrom, r.periodTo), hideBelow: 'md' },
    { key: 'amount', header: t('p9.exp.amount'), cell: (r) => moneyIn(fmt, r.currency, r.totalAmount), align: 'right' },
    { key: 'approved', header: t('p9.exp.approvedAmount'), cell: (r) => moneyIn(fmt, r.currency, r.approvedAmount), align: 'right', hideBelow: 'lg' },
    { key: 'items', header: t('p9.exp.items'), cell: (r) => String(r.itemCount), align: 'right', hideBelow: 'xl' },
    { key: 'viol', header: t('p9.exp.violations'), cell: (r) => (r.violationCount ? <Badge tone="red">{r.violationCount}</Badge> : '—'), hideBelow: 'sm' },
    {
      key: 'status',
      header: t('p9.status'),
      cell: (r) => (
        <div className="min-w-0">
          <StateLabel code={r.status} labels={r.statusLabels} category={r.statusCategory} />
          {/* round 3: why it was decided this way (returned / rejected / approved with a note) */}
          {r.decisionComment && (
            <span className="mt-0.5 block max-w-[16rem] truncate text-xs text-ink-3" title={r.decisionComment} data-testid="p9-claim-reason">
              {r.decisionComment}
            </span>
          )}
        </div>
      ),
    },
  ];
  return (
    <div data-testid="p9-claims">
      <FilterBar>
        <SearchInput value={q} onChange={setQ} placeholder={t('p9.exp.search')} className="w-56" />
        <Select value={status} onChange={setStatus} options={[{ value: '', label: t('p9.allStatuses') }, ...stateOptions]} aria-label={t('p9.status')} />
        <Checkbox checked={violation} onChange={setViolation} label={t('p9.exp.onlyViolations')} />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={Receipt} title={t('p9.exp.empty')} description={t(mine ? 'p9.exp.emptyMine' : 'p9.exp.emptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {open && <ClaimDrawer id={open} readOnly={mine} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
}

function ClaimDrawer({ id, readOnly, onClose, onChanged }: { id: string; readOnly: boolean; onClose: () => void; onChanged: () => void }) {
  const stateCats = useClaimStateCategories();
  const stateLabel = useStateLabel(expensesApi.states);
  const fmt = useFieldFormat();
  const types = useMaster('expense_type');
  const me = useMe();
  const res = useData(() => expensesApi.claim(id), [id]);
  const [acting, setActing] = useState<ClaimDetail['actions'][number] | null>(null);
  const [adjust, setAdjust] = useState<Record<string, number | null>>({});
  const d = res.data;
  const [viewFile, viewer] = useFileViewer();
  const canAct = !readOnly && d && d.userId !== me && d.actions.length > 0;
  // Review UI M5: an approved amount above the claimed one is an inline error (approve stays disabled), and the
  // running "approving A of B" total sits above the actions.
  const canAdjust = Boolean(canAct && d?.actions.some(takesAdjustments));
  // §11.12: above the claimed amount only when the organization policy expense.approveAboveClaimed allows it
  // (the server applies the approver's effective policy and answers MAX otherwise).
  const aboveAllowed = usePolicyValue<boolean>('expense.approveAboveClaimed') === true;
  const valueOf = (it: ClaimDetail['items'][number]) => (adjust[it.id] !== undefined && adjust[it.id] !== null ? adjust[it.id]! : (it.approvedAmount ?? it.amount));
  const overOf = (it: ClaimDetail['items'][number]) => !aboveAllowed && valueOf(it) > it.amount;
  const anyOver = Boolean(d?.items.some(overOf));
  const approvingTotal = d ? d.items.reduce((sum, it) => sum + (aboveAllowed ? valueOf(it) : Math.min(valueOf(it), it.amount)), 0) : 0;
  return (
    <Drawer
      open
      onClose={onClose}
      title={d ? t('p9.exp.claimTitle', { number: d.number, name: d.userName ?? '—' }) : t('common.loading')}
      width="xl"
      description={d ? <StateLabel code={d.status} labels={d.statusLabels} category={d.statusCategory} testId="p9-claim-state" /> : undefined}
    >
      {res.error && !d ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !d ? (
        <LoadingState />
      ) : (
        <div className="space-y-4" data-testid="p9-claim-detail">
          {d.positionsHidden && <PlacesHidden />}
          <KeyValue
            items={[
              { label: t('p9.exp.period'), value: fmt.range(d.periodFrom, d.periodTo) },
              { label: t('p9.exp.amount'), value: moneyIn(fmt, d.currency, d.totalAmount) },
              { label: t('p9.exp.approvedAmount'), value: moneyIn(fmt, d.currency, d.approvedAmount) },
              { label: t('p9.exp.submitted'), value: fmt.dateTime(d.submittedAt) },
              ...(d.decidedByName ? [{ label: t('p10.exp.decidedBy'), value: d.decidedAt ? t('p10.exp.decidedByAt', { name: d.decidedByName, at: fmt.dateTime(d.decidedAt) }) : d.decidedByName }] : []),
              ...(d.paidAt ? [{ label: t('p9.exp.paid'), value: fmt.dateTime(d.paidAt) }] : []),
              ...(d.exportedAt ? [{ label: t('p9.exp.exported'), value: fmt.dateTime(d.exportedAt) }] : []),
            ]}
          />
          {d.decisionComment && (
            <p className="rounded bg-surface-2 p-2 text-sm text-ink-2" data-testid="p9-claim-decision">
              <span className="font-medium">{t('p10.exp.decisionReason')}</span> {d.decisionComment}
            </p>
          )}
          {d.violationCount > 0 && <Callout tone="warning">{tn('p9.exp.violationHint', d.violationCount)}</Callout>}
          <Card padded={false}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('p9.exp.itemsRegion')}>
              <table className="w-full text-sm" data-testid="p9-claim-items">
                <caption className="sr-only">{t('p9.exp.itemsCaption')}</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs text-ink-3">
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('p9.date')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('p9.exp.type')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('p9.exp.details')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t('p9.exp.amount')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t('p9.exp.approvedAmount')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.items.map((it) => (
                    <tr key={it.id} className="border-b border-line align-top last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap">{fmt.date(it.date)}</td>
                      <td className="px-3 py-2">{types.label(it.typeCode)}</td>
                      <td className="px-3 py-2">
                        {it.description && <span className="block">{it.description}</span>}
                        {it.distanceKm !== null && (
                          <span className="block text-xs text-ink-3">
                            {t('p9.exp.distance', { claimed: fmt.km(it.distanceKm), tracked: fmt.km(it.autoDistanceKm) })}
                            {it.ratePerKm !== null && ` · ${t('p9.exp.rate', { rate: moneyIn(fmt, d.currency, it.ratePerKm) })}`}
                          </span>
                        )}
                        {it.violations.map((v, i) => (
                          <span key={i} className="mt-1 flex items-center gap-1 text-xs text-red-700">
                            <AlertTriangle size={12} aria-hidden /> {codeWord('violation', v.code)}
                          </span>
                        ))}
                        {it.receiptFileIds.length > 0 && (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {it.receiptFileIds.map((f, i) => (
                              <Button key={f} size="xs" variant="ghost" onClick={() => void viewFile(f, t('p9.exp.receiptN', { n: i + 1 }))}>
                                {t('p9.exp.receiptN', { n: i + 1 })}
                              </Button>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{moneyIn(fmt, d.currency, it.amount)}</td>
                      <td className="px-3 py-2 text-right">
                        {canAdjust ? (
                          <>
                            <NumberInput
                              value={adjust[it.id] !== undefined ? adjust[it.id] : (it.approvedAmount ?? it.amount)}
                              onChange={(v) => setAdjust((x) => ({ ...x, [it.id]: v }))}
                              min={0}
                              max={aboveAllowed ? undefined : it.amount}
                              step={1}
                              aria-label={t('p9.exp.approveItem', { type: types.label(it.typeCode), date: fmt.date(it.date) })}
                              aria-invalid={overOf(it) ? true : undefined}
                              className="ml-auto w-28"
                              data-testid="p9-claim-adjust"
                            />
                            {overOf(it) && (
                              <span role="alert" className="mt-1 block text-xs text-red-700" data-testid="p9-claim-adjust-error">
                                {t('p9.exp.overClaimed', { max: moneyIn(fmt, d.currency, it.amount) })}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="tabular-nums">{moneyIn(fmt, d.currency, it.approvedAmount)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {canAdjust && (
            <p className="text-sm text-ink-1" aria-live="polite" data-testid="p9-claim-approving">
              {t('p9.exp.approvingOf', {
                approved: moneyIn(fmt, d.currency, approvingTotal),
                total: moneyIn(
                  fmt,
                  d.currency,
                  d.items.reduce((sum, it) => sum + it.amount, 0),
                ),
              })}
            </p>
          )}
          {canAct && (
            <div className="flex flex-wrap gap-2">
              {d.actions.map((a) => (
                <Button
                  key={a.action}
                  size="sm"
                  variant={isBackward(stateCats.get(a.to)) ? 'danger' : ['IN_PROGRESS', 'DONE'].includes(stateCats.get(a.to) ?? '') ? 'primary' : 'secondary'}
                  onClick={() => setActing(a)}
                  disabled={takesAdjustments(a) && anyOver}
                  data-testid={`p9-claim-act-${a.action}`}
                >
                  {labelOf(a.labels, a.action)}
                </Button>
              ))}
            </div>
          )}
          {d.history.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">{t('p9.exp.history')}</h3>
              <Timeline
                items={[...d.history].reverse().map((h) => ({
                  id: h.id,
                  title: historyTitle(h, 'claimHistory', stateLabel, (a) => {
                    const x = d.actions.find((y) => y.action === a);
                    return x ? labelOf(x.labels, a) : null;
                  }),
                  meta: fmt.dateTime(h.at),
                  body: h.comment ?? undefined,
                }))}
              />
            </section>
          )}
        </div>
      )}
      {viewer}
      {d && acting && (
        <ClaimActionDialog
          claim={d}
          action={acting}
          danger={isBackward(stateCats.get(acting.to))}
          adjustments={
            takesAdjustments(acting)
              ? d.items.flatMap((it) => {
                  const v = adjust[it.id];
                  return v !== undefined && v !== null && v !== it.amount ? [{ itemId: it.id, approvedAmount: v }] : [];
                })
              : []
          }
          onClose={() => setActing(null)}
          onDone={(next) => {
            setActing(null);
            setAdjust({});
            res.setData(next);
            onChanged();
            toast.success(t('p9.exp.updated'));
          }}
        />
      )}
    </Drawer>
  );
}

export function ClaimActionDialog({
  claim,
  action,
  danger = false,
  adjustments,
  onClose,
  onDone,
}: {
  claim: ClaimDetail;
  action: ClaimDetail['actions'][number];
  danger?: boolean;
  adjustments: { itemId: string; approvedAmount: number }[];
  onClose: () => void;
  onDone: (c: ClaimDetail) => void;
}) {
  const fmt = useFieldFormat();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const needComment = action.reasonRequired || adjustments.length > 0;
  const [overMax, setOverMax] = useState(false);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(
        await expensesApi.transition(claim.id, {
          action: action.action,
          version: claim.version,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
          ...(adjustments.length ? { itemAdjustments: adjustments } : {}),
        }),
      );
    } catch (e) {
      // §11.12 (UI M5): an approved amount above the claimed one → VALIDATION_FAILED MAX on itemAdjustments.
      const f = errorFacts(e);
      const over = f.issues.find((i) => i.code === 'MAX' && String(i.path ?? '').startsWith('itemAdjustments'));
      if (over) setOverMax(true);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.exp.confirmAction', { action: labelOf(action.labels, action.action), number: claim.number })}
      tone={danger ? 'danger' : 'default'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={needComment && !comment.trim()} onClick={() => void go()} data-testid="p9-claim-act-confirm">
            {labelOf(action.labels, action.action)}
          </Button>
        </>
      }
    >
      {adjustments.length > 0 && (
        <p className="mb-3 text-sm text-ink-2">
          {tn('p9.exp.adjusting', adjustments.length, {
            total: moneyIn(
              fmt,
              claim.currency,
              claim.items.reduce((sum, it) => sum + (adjustments.find((a) => a.itemId === it.id)?.approvedAmount ?? it.amount), 0),
            ),
          })}
        </p>
      )}
      <Field label={needComment ? t('p9.commentRequired') : t('p9.commentOptional')} required={needComment} htmlFor="p9-claim-comment">
        <Textarea id="p9-claim-comment" rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
      {overMax && (
        <div data-testid="p9-claim-over-max">
          <Callout tone="danger">{t('p9.exp.overMaxServer')}</Callout>
        </div>
      )}
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- policies (OA-21) ---------------- */
function PoliciesPanel() {
  const fmt = useFieldFormat();
  const types = useMaster('expense_type');
  const res = useData(() => expensesApi.policies(), []);
  const [editing, setEditing] = useState<ExpensePolicy | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Review UI H3: deactivating says what stops, asks first (danger) and toasts the result.
  const deactivate = async (pol: ExpensePolicy) => {
    const ok = await confirm({
      title: t('p9.exp.deactivateTitle', { name: pol.name }),
      message: t('p9.exp.deactivateBody', { type: types.label(pol.typeCode), date: fmt.date(orgDayOf()) }),
      confirmLabel: t('p9.deactivate'),
      cancelLabel: t('p9.exp.keepActive'),
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(pol.id);
    try {
      await expensesApi.deactivatePolicy(pol.id, { version: pol.version });
      toast.success(t('p9.exp.policyOff', { name: pol.name }));
      res.reload();
    } catch (e) {
      toast.failed(e, errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  // §11.12: a deactivated policy is switched back on (versioned, audited) after a confirm.
  const activate = async (pol: ExpensePolicy) => {
    const ok = await confirm({
      title: t('p9.exp.activateTitle', { name: pol.name }),
      message: t('p9.exp.activateBody', { type: types.label(pol.typeCode), date: fmt.date(orgDayOf()) }),
      confirmLabel: t('p9.exp.activate'),
      cancelLabel: t('common.cancel'),
      tone: 'primary',
    });
    if (!ok) return;
    setBusy(pol.id);
    try {
      await expensesApi.activatePolicy(pol.id, { version: pol.version });
      toast.success(t('p9.exp.policyOn', { name: pol.name }));
      res.reload();
    } catch (e) {
      toast.failed(e, errorMessage(e));
      res.reload();
    } finally {
      setBusy(null);
    }
  };
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <LoadingState />;
  const cols: Column<ExpensePolicy>[] = [
    { key: 'name', header: t('p9.exp.policy'), cell: (r) => <span className="font-medium text-ink-1">{r.name}</span> },
    { key: 'type', header: t('p9.exp.type'), cell: (r) => types.label(r.typeCode) },
    { key: 'period', header: t('p9.exp.capPeriod'), cell: (r) => codeWord('policyPeriod', r.period), hideBelow: 'md' },
    { key: 'cap', header: t('p9.exp.cap'), cell: (r) => (r.ratePerKm !== null ? t('p9.exp.rate', { rate: fmt.money(r.ratePerKm) }) : fmt.money(r.capAmount)), align: 'right' },
    { key: 'receipt', header: t('p9.exp.receiptAbove'), cell: (r) => fmt.money(r.receiptRequiredAbove), align: 'right', hideBelow: 'lg' },
    { key: 'from', header: t('p9.exp.effective'), cell: (r) => `${fmt.date(r.effectiveFrom)}${r.effectiveTo ? ` – ${fmt.date(r.effectiveTo)}` : ''}`, hideBelow: 'lg' },
    { key: 'active', header: t('p9.status'), cell: (r) => <Badge tone={r.active ? 'green' : 'neutral'}>{r.active ? t('p9.active') : t('p9.inactive')}</Badge> },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (r) =>
        r.active ? (
          <span className="flex justify-end gap-1">
            <Button size="xs" variant="secondary" onClick={() => setEditing(r)} aria-label={t('p9.exp.editPolicy', { name: r.name })}>
              {t('p9.edit')}
            </Button>
            <Button size="xs" variant="ghost" loading={busy === r.id} onClick={() => void deactivate(r)} aria-label={t('p9.exp.deactivate', { name: r.name })} data-testid="p9-policy-deactivate">
              {t('p9.deactivate')}
            </Button>
          </span>
        ) : (
          <span className="flex justify-end gap-1">
            <Button size="xs" variant="secondary" loading={busy === r.id} onClick={() => void activate(r)} aria-label={t('p9.exp.activateOf', { name: r.name })} data-testid="p9-policy-activate">
              {t('p9.exp.activate')}
            </Button>
          </span>
        ),
    },
  ];
  return (
    <div data-testid="p9-policies">
      <FilterBar
        right={
          <Button size="sm" icon={Plus} onClick={() => setEditing('new')} data-testid="p9-policy-new">
            {t('p9.exp.newPolicy')}
          </Button>
        }
      >
        <p className="text-sm text-ink-2">{t('p9.exp.policyHint')}</p>
      </FilterBar>
      {res.data.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t('p9.exp.noPolicies')} description={t('p9.exp.noPoliciesHint')} />
      ) : (
        <DataTable rows={res.data} columns={cols} rowKey={(r) => r.id} pageSize={50} />
      )}
      {editing && (
        <PolicyDialog
          policy={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            res.reload();
          }}
        />
      )}
    </div>
  );
}

export function PolicyDialog({ policy, onClose, onDone }: { policy: ExpensePolicy | null; onClose: () => void; onDone: () => void }) {
  const types = useMaster('expense_type');
  const gradeMaster = useMaster('grade');
  const src = policy;
  const [code, setCode] = useState(policy?.code ?? '');
  const [name, setName] = useState(src?.name ?? '');
  const [typeCode, setType] = useState(src?.typeCode ?? '');
  const [period, setPeriod] = useState<PolicyInput['period']>(src?.period ?? 'PER_DAY');
  const [capAmount, setCap] = useState<number | null>(src?.capAmount ?? null);
  const [ratePerKm, setRate] = useState<number | null>(src?.ratePerKm ?? null);
  const [receiptRequiredAbove, setReceipt] = useState<number | null>(src?.receiptRequiredAbove ?? null);
  const [distanceTolerancePct, setTol] = useState<number | null>(src?.distanceTolerancePct ?? null);
  // Review UI M12: grades are picked from the `grade` master (labels), never typed as codes.
  const [grades, setGrades] = useState<string[]>(src?.appliesTo.gradeCodes ?? []);
  const [effectiveFrom, setFrom] = useState(policy?.effectiveFrom ?? orgDayOf());
  const [effectiveTo, setTo] = useState(policy?.effectiveTo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Phase 9 review H2: distance-based types are master data (`expense_type` metadata `distanceBased`), never a code.
  const perKm = types.metaOf(typeCode)?.distanceBased === true;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: PolicyInput = {
        code: code.trim(),
        name: name.trim(),
        typeCode,
        period,
        appliesTo: { gradeCodes: grades },
        capAmount,
        ratePerKm: perKm ? ratePerKm : null,
        receiptRequiredAbove,
        distanceTolerancePct: perKm ? distanceTolerancePct : null,
        effectiveFrom,
        effectiveTo: effectiveTo || null,
      };
      if (policy) {
        const { code: _code, ...rest } = body;
        void _code;
        await expensesApi.updatePolicy(policy.id, { ...rest, version: policy.version });
      } else await expensesApi.createPolicy(body);
      toast.success(t('p9.exp.policySaved'));
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={policy ? t('p9.exp.editPolicy', { name: policy.name }) : t('p9.exp.newPolicy')}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!code.trim() || !name.trim() || !typeCode || !effectiveFrom} onClick={() => void go()} data-testid="p9-policy-save">
            {t('p9.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('p9.code')} required htmlFor="p9-pol-code">
          <Input id="p9-pol-code" value={code} disabled={Boolean(policy)} maxLength={40} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="p9-policy-code" />
        </Field>
        <Field label={t('p9.name')} required htmlFor="p9-pol-name">
          <Input id="p9-pol-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="p9-policy-name" />
        </Field>
        <Field label={t('p9.exp.type')} required>
          <Select value={typeCode} onChange={setType} options={types.options} placeholder={t('p7.choose')} aria-label={t('p9.exp.type')} data-testid="p9-policy-type" />
        </Field>
        <Field label={t('p9.exp.capPeriod')} required>
          <Select
            value={period}
            onChange={(v) => setPeriod(v as PolicyInput['period'])}
            options={POLICY_PERIODS.map((x) => ({ value: x, label: codeWord('policyPeriod', x) }))}
            aria-label={t('p9.exp.capPeriod')}
          />
        </Field>
        <Field label={t('p9.exp.cap')}>
          <NumberInput value={capAmount} onChange={setCap} min={0} aria-label={t('p9.exp.cap')} />
        </Field>
        <Field label={t('p9.exp.receiptAbove')}>
          <NumberInput value={receiptRequiredAbove} onChange={setReceipt} min={0} aria-label={t('p9.exp.receiptAbove')} />
        </Field>
        {perKm && (
          <>
            <Field label={t('p9.exp.ratePerKm')}>
              <NumberInput value={ratePerKm} onChange={setRate} min={0} step={0.5} aria-label={t('p9.exp.ratePerKm')} />
            </Field>
            <Field label={t('p9.exp.tolerance')} hint={t('p9.exp.toleranceHint')}>
              <NumberInput value={distanceTolerancePct} onChange={setTol} min={0} max={100} aria-label={t('p9.exp.tolerance')} />
            </Field>
          </>
        )}
        <Field label={t('p9.exp.grades')} hint={t('p9.exp.gradesHint')} className="sm:col-span-2">
          <MultiSelect
            options={[...gradeMaster.options, ...grades.filter((g) => !gradeMaster.labels.has(g)).map((g) => ({ value: g, label: g }))]}
            value={grades}
            onChange={setGrades}
            placeholder={t('p9.exp.allGrades')}
          />
        </Field>
        <Field label={t('p9.exp.effectiveFrom')} required htmlFor="p9-pol-from">
          <Input id="p9-pol-from" type="date" value={effectiveFrom} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('p9.exp.effectiveTo')} htmlFor="p9-pol-to">
          <Input id="p9-pol-to" type="date" value={effectiveTo} min={effectiveFrom} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- exports ---------------- */
function ExportsPanel() {
  const fmt = useFieldFormat();
  const [open, setOpen] = useState(false);
  const list = usePaged((pg) => expensesApi.exports({ page: pg, pageSize: 25 }), []);
  const download = async (r: ExpenseExportRow) => {
    if (!r.fileId) return;
    try {
      const ticket = await filesApi.download(r.fileId);
      window.open(ticket.url, '_blank', 'noopener');
    } catch (e) {
      toast.failed(e, errorMessage(e));
    }
  };
  return (
    <div data-testid="p9-exp-exports">
      <FilterBar
        right={
          <Button size="sm" icon={Download} onClick={() => setOpen(true)} data-testid="p9-exp-export-new">
            {t('p9.exp.newExport')}
          </Button>
        }
      >
        <p className="text-sm text-ink-2">{t('p9.exp.exportHint')}</p>
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={ScrollText} title={t('p9.exp.noExports')} description={t('p9.exp.noExportsHint')} />
      ) : (
        <>
          <DataTable
            rows={list.data.rows}
            rowKey={(r) => r.id}
            pageSize={100}
            sortMode="none"
            columns={[
              { key: 'at', header: t('p9.trk.when'), cell: (r) => fmt.dateTime(r.createdAt) },
              { key: 'status', header: t('p9.status'), cell: (r) => <Badge tone={r.status === 'DONE' ? 'green' : r.status === 'FAILED' ? 'red' : 'amber'}>{codeWord('export', r.status)}</Badge> },
              { key: 'claims', header: t('p9.exp.claims'), cell: (r) => String(r.claimCount), align: 'right' },
              { key: 'rows', header: t('p9.exp.rows'), cell: (r) => (r.rowCount === null ? '—' : String(r.rowCount)), align: 'right', hideBelow: 'sm' },
              {
                key: 'file',
                header: <span className="sr-only">{t('p9.exp.download')}</span>,
                align: 'right',
                cell: (r) =>
                  r.fileId ? (
                    <Button size="xs" variant="secondary" onClick={() => void download(r)}>
                      {t('p9.exp.download')}
                    </Button>
                  ) : null,
              },
            ]}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {open && (
        <ExpenseExportDialog
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function ExpenseExportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const today = orgDayOf();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const [format, setFormat] = useState<'CSV'>('CSV');
  // §11.8: export profiles are master data (`expense_export_profile`: PAYROLL per claim, ACCOUNTING per item, …).
  const profiles = useMaster('expense_export_profile');
  const [profile, setProfile] = useState('');
  const chosenProfile = profile || profiles.options[0]?.value || '';
  const fmt = useFieldFormat();
  // Review UI M9: marking claims as exported locks them, so it is a choice, not the default.
  const [markExported, setMark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useAttemptKey();
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { from, to, format, profile: chosenProfile, markExported };
      const job = await expensesApi.export(body, key('expenses.export', null, body));
      toast.success(job.status === 'DONE' ? tn('p9.att.exportDone', job.rowCount ?? 0) : t('p9.att.exportQueued'));
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.exp.newExport')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!from || !to || to < from || !chosenProfile} onClick={() => void go()} data-testid="p9-exp-export-run">
            {t('p9.exp.runExport')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('p9.from')} htmlFor="p9-xe-from" hint={from ? fmt.date(from) : undefined}>
          <Input id="p9-xe-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('p9.to')} htmlFor="p9-xe-to" hint={to ? fmt.date(to) : undefined}>
          <Input id="p9-xe-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('p9.format')}>
          <Select value={format} onChange={(v) => setFormat(v as 'CSV')} options={[{ value: 'CSV', label: 'CSV' }]} aria-label={t('p9.format')} />
        </Field>
        <Field label={t('p9.exp.profile')}>
          <Select value={chosenProfile} onChange={setProfile} options={profiles.options} aria-label={t('p9.exp.profile')} data-testid="p9-exp-profile" />
        </Field>
      </div>
      <div className="mt-3">
        <Checkbox checked={markExported} onChange={setMark} label={t('p9.exp.markExported')} data-testid="p9-exp-mark" />
      </div>
      {markExported && (
        <Callout tone="warning" className="mt-2">
          {t('p9.exp.markExportedWarn', { from: fmt.date(from), to: fmt.date(to) })}
        </Callout>
      )}
      <p className="mt-2 text-xs text-ink-3">{t('p9.exp.exportScope')}</p>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- my expenses (EW, read-only) ---------------- */
export function MyExpensesPage() {
  const p = useP9();
  return (
    <>
      <PageHeader icon={Wallet} title={t('p9.exp.myTitle')} description={t('p9.exp.mySubtitle')} />
      <Callout tone="info" className="mb-3">
        {t('p9.exp.phoneOnly')}
      </Callout>
      {p.claimView || p.claimSubmit ? <ClaimsPanel mine /> : <DeniedState />}
    </>
  );
}
