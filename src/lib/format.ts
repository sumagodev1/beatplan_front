const numberFmt = new Intl.NumberFormat('en-IN');
const compactFmt = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

export function fmtNumber(n?: number | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return numberFmt.format(n);
}

export function fmtCompact(n?: number | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return compactFmt.format(n);
}

const currencyCache = new Map<string, Intl.NumberFormat>();
export function fmtMoney(n?: number | null, currency = 'INR', fractionDigits = 0): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  const key = `${currency}:${fractionDigits}`;
  let f = currencyCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: fractionDigits, minimumFractionDigits: fractionDigits });
    currencyCache.set(key, f);
  }
  return f.format(n);
}

export function fmtMoneyCompact(n?: number | null, currency = 'INR'): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  const symbol = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency + ' ';
  if (currency === 'INR') {
    if (Math.abs(n) >= 1e7) return `${symbol}${(n / 1e7).toFixed(2)} Cr`;
    if (Math.abs(n) >= 1e5) return `${symbol}${(n / 1e5).toFixed(2)} L`;
  }
  return `${symbol}${compactFmt.format(n)}`;
}

export function fmtPct(n?: number | null, digits = 0): string {
  if (n === undefined || n === null || Number.isNaN(n) || !Number.isFinite(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

export function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

/** IN_PROGRESS → In progress */
export function humanize(value?: string | null): string {
  if (!value) return '—';
  const s = value.replace(/[_.]+/g, ' ').toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function plural(n: number, one: string, many?: string): string {
  return `${fmtNumber(n)} ${n === 1 ? one : many ?? one + 's'}`;
}

export function maskMobile(m: string): string {
  if (m.length < 6) return m;
  return m.slice(0, 2) + '••••' + m.slice(-4);
}

export function fmtBytesKb(kb: number): string {
  if (kb < 1024) return `${kb} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/* ---------------- organization currency (Phase 6 review L2) ---------------- */
let orgCurrency: string | null = null;
/** The organization's ISO currency (workspace / tenant localization); set where the workspace is read. */
export function setOrgCurrency(code: string | null | undefined) {
  orgCurrency = code && /^[A-Z]{3}$/.test(code) ? code : null;
}
/** Symbol of a currency (default: the organization's) — for the currency field prefix. Unknown → the code. */
export function currencySymbol(code: string | null = orgCurrency): string {
  if (!code) return '';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? code;
  } catch {
    return code;
  }
}
