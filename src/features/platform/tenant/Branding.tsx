/**
 * Branding with live preview (J.2 SA-10, GET/PUT /platform/tenants/:id/branding): primary / secondary colour, logo
 * URL, app name. Contrast is checked live (WCAG AA 4.5:1 against white); the server's warnings are advisory too.
 */
import { useState } from 'react';
import { Save } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { contrastRatio, isValidHex } from '@/lib/utils';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, ColorInput, Field, Input, Panel } from '@/components/ui';
import { BrandPreview } from '@/features/sa/BrandPreview';
import { platformApi } from '../api';
import { HEX_COLOR, type BrandingResponse } from '../schemas';
import { Async, ReasonDialog } from '../ui';

export function BrandingPanel({ tenantId, tenantName, orgCode, onChanged }: { tenantId: string; tenantName: string; orgCode: string; onChanged?: () => void }) {
  const brand = useAsync(() => platformApi.branding(tenantId), [tenantId]);
  return (
    <Async state={brand}>
      {(b) => (
        <BrandingEditor
          key={`${tenantId}:${b.configVersion}`}
          tenantId={tenantId}
          tenantName={tenantName}
          orgCode={orgCode}
          initial={b}
          onSaved={() => {
            brand.reload();
            onChanged?.();
          }}
        />
      )}
    </Async>
  );
}

const AA = 4.5;

function BrandingEditor({ tenantId, tenantName, orgCode, initial, onSaved }: { tenantId: string; tenantName: string; orgCode: string; initial: BrandingResponse; onSaved: () => void }) {
  const [primary, setPrimary] = useState(initial.branding.primaryColor);
  const [secondary, setSecondary] = useState(initial.branding.secondaryColor ?? '');
  const [logoUrl, setLogoUrl] = useState(initial.branding.logoUrl ?? '');
  const [appName, setAppName] = useState(initial.branding.appName ?? '');
  const [saving, setSaving] = useState(false);
  const errs = {
    primary: HEX_COLOR.test(primary) ? null : t('v.hex'),
    secondary: !secondary || HEX_COLOR.test(secondary) ? null : t('v.hex'),
    logo: !logoUrl || /^https:\/\/\S+$/.test(logoUrl) ? null : t('v.https'),
    app: appName.length <= 40 ? null : t('v.appName'),
  };
  const valid = Object.values(errs).every((e) => !e);
  const dirty =
    primary !== initial.branding.primaryColor || secondary !== (initial.branding.secondaryColor ?? '') || logoUrl !== (initial.branding.logoUrl ?? '') || appName !== (initial.branding.appName ?? '');
  const ratios = [
    { pair: t('sa.brand.pairPrimary'), ratio: isValidHex(primary) ? contrastRatio(primary, '#ffffff') : null },
    { pair: t('sa.brand.pairSecondary'), ratio: secondary && isValidHex(secondary) ? contrastRatio(secondary, '#ffffff') : null },
  ].filter((r) => r.ratio !== null) as { pair: string; ratio: number }[];
  const low = ratios.filter((r) => r.ratio < AA);

  const save = async (reason: string) => {
    const r = await platformApi.updateBranding(tenantId, { primaryColor: primary, secondaryColor: secondary || null, logoUrl: logoUrl || null, appName: appName || null, reason });
    toast.success(t('sa.brand.saved', { v: r.configVersion }), r.warnings.length ? t('sa.brand.savedWarnings', { n: r.warnings.length }) : undefined);
    setSaving(false);
    onSaved();
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Card className="self-start">
        <CardHeader
          title={t('sa.brand.title')}
          description={t('sa.brand.version', { v: initial.configVersion })}
          actions={
            <Button size="sm" variant="primary" icon={Save} disabled={!dirty || !valid} onClick={() => setSaving(true)}>
              {t('p.save')}
            </Button>
          }
        />
        <div className="space-y-3">
          <Field label={t('sa.brand.primary')} error={errs.primary}>
            <ColorInput value={primary} onChange={setPrimary} />
          </Field>
          <Field label={t('sa.brand.secondary')} error={errs.secondary} hint={t('p.optional')}>
            <ColorInput value={secondary || '#ffffff'} onChange={setSecondary} />
          </Field>
          <Field label={t('sa.brand.logoUrl')} error={errs.logo} hint={t('sa.brand.logoHint')}>
            <Input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value.trim())} placeholder="https://" />
          </Field>
          <Field label={t('sa.brand.appName')} error={errs.app}>
            <Input value={appName} maxLength={40} onChange={(e) => setAppName(e.target.value)} />
          </Field>
          <div aria-live="polite" data-testid="contrast-check">
            {ratios.map((r) => (
              <div key={r.pair} className="flex items-center justify-between text-[13px]">
                <span>{r.pair}</span>
                <Badge tone={r.ratio >= AA ? 'green' : 'red'}>{t('sa.brand.ratio', { ratio: r.ratio.toFixed(2) })}</Badge>
              </div>
            ))}
            {low.length > 0 && (
              <Callout tone="warning" className="mt-2" title={t('sa.brand.lowContrast')}>
                {t('sa.brand.lowContrastBody', { required: AA })}
              </Callout>
            )}
            {initial.warnings.length > 0 && !dirty && (
              <Callout tone="warning" className="mt-2" title={t('sa.brand.serverWarnings')}>
                {initial.warnings.map((w) => `${w.pair}: ${w.ratio} < ${w.required}`).join(' · ')}
              </Callout>
            )}
          </div>
        </div>
      </Card>
      <Panel title={t('sa.brand.preview')} description={t('sa.brand.previewHint')}>
        <div data-a11y-preview>
          <BrandPreview
            branding={{ appName: appName || tenantName, logoText: (appName || tenantName).slice(0, 2).toUpperCase(), primary, secondary: secondary || primary }}
            tenantName={tenantName}
            orgCode={orgCode}
          />
        </div>
        {logoUrl && !errs.logo && (
          <div className="mt-3 flex items-center gap-2 text-xs text-ink-3">
            <img src={logoUrl} alt={t('sa.brand.logoAlt', { name: tenantName })} className="h-8 max-w-[160px] object-contain" referrerPolicy="no-referrer" />
            {t('sa.brand.logoPreview')}
          </div>
        )}
      </Panel>
      <ReasonDialog
        open={saving}
        title={t('sa.brand.saveTitle')}
        description={low.length ? t('sa.brand.saveLow') : undefined}
        confirmLabel={t('p.save')}
        onClose={() => setSaving(false)}
        onConfirm={save}
      />
    </div>
  );
}
