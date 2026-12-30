/**
 * PHASE11 §2.4 (P11-C51, P11-C65): what the preview and the answer of an exit, deactivation or transfer say about the
 * person's phones and about moves of work that wait for this person.
 *
 * - MOVES_WAITING_FOR_PERSON { count, moves: [{ requestId, date, fromUserId }] (at most 20) }: once the person has left,
 *   approving such a move is refused (409 RECEIVER_NOT_AVAILABLE); the request stays open, to be rejected.
 * - UNSENT_WORK { operations, files, oldestAt, reportedAt }: what the phones last reported as not sent yet.
 * - NO_CONTACT_SINCE_WORKING_DAY { lastContactAt | null, lastWorkingDay }.
 * - `contact` (PhoneContact): the phones one by one. `unsent: null` = not known (older app), never 0; and 0 never means
 *   that nothing is left on the phone, because drafts that were never queued are not counted.
 * Never a reason to refuse the move: these are warnings only.
 */
import { Smartphone } from 'lucide-react';
import { formatList, t, tn } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { Badge } from '@/components/ui';
import type { Coded, PhoneContact } from '@/features/orgcore/schemas';

export type UnsentAfter = PhoneContact['unsentAfter'];
/** The codes this module words (the rest goes through the general move warnings). */
export const HANDOVER_WARNINGS = new Set(['MOVES_WAITING_FOR_PERSON', 'UNSENT_WORK', 'NO_CONTACT_SINCE_WORKING_DAY']);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** "3 changes and 2 files": only the parts that are not 0; null when both are 0. */
export function unsentCounts(operations: number, files: number): string | null {
  const parts = [operations ? tn('handover.unsent.operations', operations) : null, files ? tn('handover.unsent.files', files) : null].filter((x): x is string => !!x);
  return parts.length ? formatList(parts) : null;
}

/** One warning of this module in words (preview: what would happen; done: what is so now). */
export function handoverWarningLine(w: Coded, nameOf: (id: string) => string | undefined, done: boolean, after?: UnsentAfter): string {
  const p = w.params;
  if (w.code === 'MOVES_WAITING_FOR_PERSON') {
    const moves = Array.isArray(p.moves) ? (p.moves as { date?: unknown; fromUserId?: unknown }[]) : [];
    const count = Math.max(num(p.count), moves.length);
    const listed = moves.map((m) => {
      const from = str(m.fromUserId);
      const name = (from && nameOf(from)) || t('handover.someone');
      return str(m.date) ? t('handover.waiting.item', { date: fmtDate(str(m.date)), name }) : t('handover.waiting.itemNoDate', { name });
    });
    if (count > listed.length) listed.push(tn('handover.waiting.more', count - listed.length));
    const head = tn(done ? 'handover.waiting.done' : 'handover.waiting', count);
    return listed.length ? `${head} ${t('handover.waiting.list', { list: formatList(listed) })}` : head;
  }
  if (w.code === 'UNSENT_WORK') {
    const what = unsentCounts(num(p.operations), num(p.files)) ?? t('handover.unsent.some');
    const oldest = str(p.oldestAt);
    const line = t(oldest ? 'handover.unsent' : 'handover.unsent.noOldest', { what, oldest: fmtDateTime(oldest), reported: fmtDateTime(str(p.reportedAt)) });
    const then = after === 'CANNOT_BE_SENT' ? t(done ? 'handover.after.CANNOT_BE_SENT.done' : 'handover.after.CANNOT_BE_SENT') : after === 'STILL_ACCEPTED' ? t('handover.after.STILL_ACCEPTED') : null;
    return then ? `${line} ${then}` : line;
  }
  // NO_CONTACT_SINCE_WORKING_DAY
  const last = str(p.lastContactAt);
  const day = fmtDate(str(p.lastWorkingDay));
  return last ? t('handover.noContact', { last: fmtDateTime(last), day }) : t('handover.noContact.never', { day });
}

/** The ids named in the warnings of this module (for the names lookup). */
export const handoverWarningIds = (ws: readonly Coded[]): string[] =>
  ws.flatMap((w) =>
    w.code === 'MOVES_WAITING_FOR_PERSON' && Array.isArray(w.params.moves) ? (w.params.moves as { fromUserId?: unknown }[]).flatMap((m) => (str(m.fromUserId) ? [m.fromUserId as string] : [])) : [],
  );

/**
 * `notStored` of a visit hand-over conflict (P11-C49): names of what was sent and could not be stored, never values. A
 * name the server does not know is `*` (or ends in `.*`), because it could say anything: it is never shown as sent.
 * `labelOf` gives the words of a known name (a form field's label); without words the name itself is shown.
 */
export function notStoredText(names: readonly string[], labelOf?: (name: string) => string | null | undefined): string | null {
  if (!names.length) return null;
  const isUnknown = (n: string) => n === '*' || n.endsWith('.*');
  const known = [...new Set(names.filter((n) => !isUnknown(n)).map((n) => labelOf?.(n) || n))];
  const unknown = names.some(isUnknown) ? [t('handover.notStored.unknown')] : [];
  return t('handover.notStored', { list: formatList([...known, ...unknown]) });
}

/** What one phone may still hold. */
export function deviceUnsentText(u: PhoneContact['devices'][number]['unsent']): string {
  if (!u) return t('handover.device.unsentUnknown');
  const what = unsentCounts(u.operations, u.files);
  return what ? t('handover.device.unsent', { what, reported: fmtDateTime(u.reportedAt) }) : t('handover.device.nothingQueued', { reported: fmtDateTime(u.reportedAt) });
}

/** The person's phones before the move: last contact, last work received, the last working day and each phone. */
export function PhoneContactBlock({ contact }: { contact: PhoneContact }) {
  const when = (v: string | null | undefined) => (v ? fmtDateTime(v) : t('handover.never'));
  return (
    <section className="rounded-lg border border-line p-3" aria-labelledby="handover-phones-title" data-testid="handover-phones">
      <h3 id="handover-phones-title" className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-ink-1">
        <Smartphone size={14} aria-hidden className="text-ink-3" />
        {t('handover.phones')}
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-ink-3">{t('handover.lastContact')}</dt>
        <dd data-testid="handover-last-contact">{when(contact.lastContactAt)}</dd>
        <dt className="text-ink-3">{t('handover.lastWork')}</dt>
        <dd>{when(contact.lastWorkReceivedAt)}</dd>
        <dt className="text-ink-3">{t('handover.lastWorkingDay')}</dt>
        <dd>{contact.lastWorkingDay ? fmtDate(contact.lastWorkingDay) : '—'}</dd>
      </dl>
      {contact.devices.length === 0 ? (
        <p className="mt-1.5 text-xs text-ink-3">{t('handover.noPhones')}</p>
      ) : (
        <ul className="mt-2 space-y-1.5 text-xs" data-testid="handover-devices">
          {contact.devices.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium text-ink-1">{d.model ? `${d.platform} · ${d.model}` : d.platform}</span>
              {d.status !== 'ACTIVE' && <Badge>{t('handover.device.ended')}</Badge>}
              <span className="text-ink-3">{t('handover.device.lastSeen', { when: when(d.lastSeenAt) })}</span>
              <span className="basis-full text-ink-2" data-testid="handover-device-unsent">
                {deviceUnsentText(d.unsent)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {/* only about phones that can still be used: no sentence about work on a phone for nobody's or an ended phone */}
      {contact.unsentAfter && contact.devices.some((d) => d.status === 'ACTIVE') && (
        <p className="mt-2 text-xs text-ink-2">{t(contact.unsentAfter === 'CANNOT_BE_SENT' ? 'handover.phones.after.CANNOT_BE_SENT' : 'handover.phones.after.STILL_ACCEPTED')}</p>
      )}
    </section>
  );
}
