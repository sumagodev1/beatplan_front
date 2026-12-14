import { Bell, Check, ClipboardCheck, LayoutDashboard, MapPin, Route, Users, X } from 'lucide-react';
import type { Branding } from '@/types';
import { cn, contrastRatio, isValidHex } from '@/lib/utils';
import { DEFAULT_BRAND, DEFAULT_BRAND_SECONDARY } from '@/lib/theme';

/** Text colour on a brand background: whichever of white / ink contrasts more (small preview text needs 4.5:1). */
function textOn(bg: string) {
  if (!isValidHex(bg)) return '#0f1f1e';
  return contrastRatio(bg, '#ffffff') >= contrastRatio(bg, '#0f1f1e') ? '#ffffff' : '#0f1f1e';
}

/** A brand colour used as text on white, or ink when it is too light to read (WCAG AA 4.5:1). */
function readableOnWhite(c: string) {
  return isValidHex(c) && contrastRatio(c, '#ffffff') >= 4.5 ? c : '#0f1f1e';
}

function tint(hex: string, alpha: number) {
  if (!isValidHex(hex)) return 'rgba(15,92,87,0.08)';
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Side-by-side live preview of the white-label web portal and mobile login screen. */
export function BrandPreview({ branding, tenantName, orgCode, compact }: { branding: Branding; tenantName: string; orgCode: string; compact?: boolean }) {
  const p = isValidHex(branding.primary) ? branding.primary : DEFAULT_BRAND;
  const s = isValidHex(branding.secondary) ? branding.secondary : DEFAULT_BRAND_SECONDARY;
  const on = textOn(p);
  return (
    <div className={cn('grid gap-4', compact ? 'grid-cols-1 sm:grid-cols-[1fr_180px]' : 'grid-cols-1 md:grid-cols-[1fr_200px]')}>
      {/* web portal mock */}
      <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-canvas shadow-card" aria-label="Web portal preview">
        <div className="flex items-center gap-1.5 border-b border-line bg-white px-2.5 py-1.5">
          <span className="h-2 w-2 rounded-full bg-slate-300" />
          <span className="h-2 w-2 rounded-full bg-slate-300" />
          <span className="h-2 w-2 rounded-full bg-slate-300" />
          <span className="ml-2 truncate rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-ink-3">{branding.customDomain || `${orgCode.toLowerCase() || 'tenant'}.beatplan.sumago.example`}</span>
        </div>
        <div className="flex h-[210px]">
          <div className="flex w-[118px] shrink-0 flex-col border-r border-line bg-white p-2">
            <div className="mb-3 flex items-center gap-1.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-md text-[9px] font-bold" style={{ background: p, color: on }}>
                {branding.logoText || '?'}
              </span>
              <span className="min-w-0 truncate text-[10px] font-semibold">{branding.appName || 'App name'}</span>
            </div>
            {[
              { i: LayoutDashboard, l: 'Dashboard', a: true },
              { i: Route, l: 'Beat plans' },
              { i: MapPin, l: 'Live tracking' },
              { i: ClipboardCheck, l: 'Visits' },
              { i: Users, l: 'Employees' },
            ].map((n) => (
              <div key={n.l} className="mb-0.5 flex items-center gap-1.5 rounded px-1.5 py-1 text-[9px]" style={n.a ? { background: tint(p, 0.1), color: readableOnWhite(p), fontWeight: 600 } : { color: '#475467' }}>
                <n.i size={10} />
                {n.l}
              </div>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between border-b border-line bg-white px-2.5 py-1.5">
              <span className="truncate text-[10px] font-semibold">{tenantName || 'Organization'}</span>
              <Bell size={10} className="text-ink-3" />
            </div>
            <div className="space-y-2 p-2.5">
              <div className="grid grid-cols-3 gap-1.5">
                {['Present', 'Visits', 'Coverage'].map((k, i) => (
                  <div key={k} className="rounded border border-line bg-white p-1.5">
                    <div className="text-[8px] text-ink-3">{k}</div>
                    <div className="text-[11px] font-semibold">{[86, 142, 73][i]}{i === 1 ? '' : '%'}</div>
                  </div>
                ))}
              </div>
              <div className="flex h-12 items-end gap-1 rounded border border-line bg-white p-1.5">
                {[40, 65, 50, 80, 72, 90, 60].map((h, i) => (
                  <span key={i} className="flex-1 rounded-t-sm" style={{ height: `${h}%`, background: i === 5 ? p : tint(p, 0.35) }} />
                ))}
              </div>
              <div className="flex gap-1.5">
                <span className="rounded px-2 py-1 text-[9px] font-medium" style={{ background: p, color: on }}>
                  Primary action
                </span>
                <span className="rounded border px-2 py-1 text-[9px] font-medium" style={{ borderColor: s, color: readableOnWhite(s) }}>
                  Secondary
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
      {/* mobile login mock */}
      <div className="mx-auto w-[180px] shrink-0 rounded-[26px] border-[5px] border-slate-800 bg-white shadow-card" aria-label="Mobile login preview">
        <div className="flex h-[300px] flex-col items-center rounded-[20px] px-3 pt-8 pb-3" style={{ background: tint(p, 0.06) }}>
          <span className="flex h-11 w-11 items-center justify-center rounded-xl text-sm font-bold shadow" style={{ background: p, color: on }}>
            {branding.logoText || '?'}
          </span>
          <div className="mt-2 text-center text-[11px] font-semibold">{branding.appName || 'App name'}</div>
          <div className="text-center text-[9px] text-ink-3">{branding.loginTagline || 'Tagline'}</div>
          <div className="mt-5 w-full">
            <div className="mb-1 text-[8px] font-medium text-ink-2">Organization code</div>
            <div className="rounded-md border border-line-strong px-2 py-1.5 font-mono text-[10px]">{orgCode || 'CODE'}</div>
          </div>
          <div className="mt-2 w-full rounded-md py-1.5 text-center text-[10px] font-semibold" style={{ background: p, color: on }}>
            Continue
          </div>
          <div className="mt-auto text-[8px] text-ink-4">Powered by Sumago Beatplan</div>
        </div>
      </div>
    </div>
  );
}

/** WCAG contrast checks for the brand colours against white text/surfaces. */
export function ContrastCheck({ primary, secondary }: { primary: string; secondary: string }) {
  const rows = [
    { label: 'White text on primary', ratio: isValidHex(primary) ? contrastRatio(primary, '#ffffff') : 0 },
    { label: 'Primary text on white', ratio: isValidHex(primary) ? contrastRatio(primary, '#ffffff') : 0, large: true },
    { label: 'Secondary on white (icons, outlines)', ratio: isValidHex(secondary) ? contrastRatio(secondary, '#ffffff') : 0, ui: true },
  ];
  return (
    <ul className="space-y-1.5 text-[13px]">
      {rows.map((r) => {
        const need = r.ui ? 3 : 4.5;
        const ok = r.ratio >= need;
        return (
          <li key={r.label} className="flex items-center justify-between gap-3">
            <span className="text-ink-2">{r.label}</span>
            <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular ring-1 ring-inset', ok ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-700 ring-red-200')}>
              {ok ? <Check size={11} /> : <X size={11} />}
              {r.ratio ? r.ratio.toFixed(2) : '—'}:1 {ok ? (r.ui ? 'AA (UI)' : 'AA') : `needs ${need}:1`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function brandIssues(b: Branding): string[] {
  const out: string[] = [];
  if (!b.appName.trim()) out.push('App name is required.');
  if (!b.logoText.trim() || b.logoText.length > 3) out.push('Logo text must be 1–3 characters.');
  if (!isValidHex(b.primary)) out.push('Primary colour must be a hex value like #1D4ED8.');
  if (!isValidHex(b.secondary)) out.push('Secondary colour must be a hex value.');
  if (isValidHex(b.primary) && contrastRatio(b.primary, '#ffffff') < 4.5) out.push('Primary colour fails WCAG AA (4.5:1) with white text — pick a darker shade.');
  if (b.smsSenderId && !/^[A-Z]{6}$/.test(b.smsSenderId)) out.push('SMS sender ID must be exactly 6 letters (DLT header).');
  if (b.customDomain && !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(b.customDomain)) out.push('Custom domain is not a valid host name.');
  return out;
}
