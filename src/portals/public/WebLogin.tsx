import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, Building2, KeyRound, Lock, MessageSquareText, ShieldCheck } from 'lucide-react';
import type { Tenant } from '@/types';
import { cn } from '@/lib/utils';
import { maskMobile } from '@/lib/format';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs, mutateWs } from '@/store/workspaces';
import { acceptInvite } from '@/features/org-admin/employeeOps';
import { permissionView, personasOf, switchTenant } from '@/hooks';
import { useBrandColor } from '@/components/layout/PortalShell';
import { Button, Callout, Field, Input, Segmented, SimulatedBadge } from '@/components/ui';

type Step = 'org' | 'identify' | 'verify';
const DEMO_OTP = '123456';

/** Web sign-in: organization code → mobile/email → OTP or password (all simulated). */
export default function WebLogin() {
  const tenants = usePlatform((s) => s.tenants);
  const navigate = useNavigate();
  const [mode, setMode] = useState<'tenant' | 'platform'>('tenant');
  const [step, setStep] = useState<Step>('org');
  const [code, setCode] = useState('');
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [ident, setIdent] = useState('');
  const [method, setMethod] = useState<'OTP' | 'PASSWORD'>('OTP');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  useBrandColor(tenant?.branding.primary);

  const ws = useMemo(() => (tenant ? getWs(tenant.id) : null), [tenant]);
  const personas = useMemo(() => (ws ? personasOf(ws) : []), [ws]);

  const checkOrg = () => {
    const t = tenants.find((x) => x.code.toLowerCase() === code.trim().toLowerCase());
    if (!t) return setError('No organization found with this code.');
    if (t.status === 'SUSPENDED') return setError(`${t.name} is suspended. Sign-in is blocked — contact your administrator.`);
    if (t.status === 'ARCHIVED') return setError(`${t.name} has been archived and no longer accepts sign-ins.`);
    setError(null);
    setTenant(t);
    setStep('identify');
  };

  const findUser = () => {
    if (!ws) return null;
    const q = ident.trim().toLowerCase();
    return ws.employees.find((e) => e.mobile === q || e.email.toLowerCase() === q) ?? null;
  };

  const sendCode = () => {
    const u = findUser();
    if (!u) return setError('No active user with this mobile number or email in this organization.');
    if (u.status === 'INACTIVE') return setError('This user account is deactivated.');
    setError(null);
    setStep('verify');
  };

  const verify = () => {
    const u = findUser();
    if (!u || !tenant || !ws) return;
    if (method === 'OTP' && secret !== DEMO_OTP) return setError('Incorrect OTP. (Demo OTP is 123456.)');
    if (method === 'PASSWORD' && secret.length < 6) return setError('Incorrect password. (Any 6+ characters work in this demo.)');
    if (u.status === 'INVITED') {
      const ok = mutateWs((d) => void acceptInvite(d, { actor: u.fullName, tenant }, u.id, 'first sign-in on web'), {
        tenantId: tenant.id,
        actor: { id: u.id, name: u.fullName, type: 'TENANT_USER' },
        audit: { module: 'Employees', action: 'employee.invite_accepted', target: `${u.fullName} (${u.employeeCode})`, before: { status: 'INVITED' }, after: { status: 'ACTIVE', via: 'First sign-in (web)' } },
      });
      if (!ok) return;
    }
    switchTenant(tenant.id, u.id);
    useSession.setState({ webSignedIn: true });
    const pv = permissionView(ws, u.id);
    navigate(pv.has('portal.org.access') ? '/org' : pv.has('portal.manager.access') ? '/mgr' : '/me');
  };

  const platformSignIn = () => {
    if (secret !== DEMO_OTP) return setError('Incorrect MFA code. (Demo code is 123456.)');
    useSession.setState({ webSignedIn: true });
    navigate('/sa');
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-[420px]">
        <div className="mb-5 flex items-center justify-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-brand-contrast">{tenant ? tenant.branding.logoText : 'SB'}</span>
          <div>
            <div className="text-[15px] leading-5 font-semibold">{tenant ? tenant.branding.appName : 'Sumago Beatplan'}</div>
            <div className="text-xs text-ink-3">{tenant ? tenant.branding.loginTagline : 'Sign in to your workspace'}</div>
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
          <div className="mb-4 flex items-center justify-between">
            <Segmented
              size="sm"
              value={mode}
              onChange={(m) => {
                setMode(m);
                setError(null);
                setSecret('');
              }}
              options={[
                { key: 'tenant', label: 'Organization' },
                { key: 'platform', label: 'Sumago team' },
              ]}
            />
            <SimulatedBadge />
          </div>

          {mode === 'platform' ? (
            <div className="space-y-3">
              <Field label="Work email">
                <Input defaultValue="rakesh@sumago.example" />
              </Field>
              <Field label="MFA code" hint="Platform accounts require MFA. Demo code: 123456">
                <Input value={secret} onChange={(e) => setSecret(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" className="tabular tracking-[0.4em]" placeholder="••••••" />
              </Field>
              {error && <Callout tone="danger">{error}</Callout>}
              <Button variant="primary" block icon={ShieldCheck} onClick={platformSignIn}>
                Sign in to platform console
              </Button>
            </div>
          ) : step === 'org' ? (
            <div className="space-y-3">
              <Field label="Organization code" hint="Every company has a unique code issued at onboarding.">
                <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && checkOrg()} placeholder="e.g. NOVACP" className="font-mono uppercase" autoFocus />
              </Field>
              {error && <Callout tone="danger">{error}</Callout>}
              <Button variant="primary" block icon={Building2} onClick={checkOrg} disabled={!code.trim()}>
                Continue
              </Button>
              <div className="pt-1 text-xs text-ink-3">
                Demo codes:{' '}
                {tenants.slice(0, 6).map((t, i) => (
                  <button key={t.id} type="button" onClick={() => setCode(t.code)} className="font-mono text-ink-2 hover:text-brand-700 hover:underline">
                    {t.code}
                    {i < 5 ? ', ' : ''}
                  </button>
                ))}
              </div>
            </div>
          ) : step === 'identify' ? (
            <div className="space-y-3">
              <BackTo onClick={() => setStep('org')} label={`${tenant!.name} · ${tenant!.code}`} />
              <Field label="Mobile number or email">
                <Input value={ident} onChange={(e) => setIdent(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendCode()} placeholder="10-digit mobile or work email" autoFocus />
              </Field>
              <Segmented
                size="sm"
                value={method}
                onChange={setMethod}
                options={[
                  { key: 'OTP', label: 'One-time code', icon: MessageSquareText },
                  { key: 'PASSWORD', label: 'Password', icon: KeyRound },
                ]}
              />
              {error && <Callout tone="danger">{error}</Callout>}
              <Button variant="primary" block onClick={sendCode} disabled={!ident.trim()}>
                {method === 'OTP' ? 'Send code' : 'Continue'}
              </Button>
              <div className="border-t border-line pt-3">
                <div className="mb-1.5 text-xs text-ink-3">Demo users — click to fill:</div>
                <div className="flex flex-col gap-1">
                  {personas.slice(0, 6).map((p) => {
                    const e = ws!.employees.find((x) => x.id === p.userId)!;
                    return (
                      <button key={p.userId} type="button" onClick={() => setIdent(e.mobile)} className={cn('flex items-center justify-between rounded-md px-2 py-1 text-left text-xs hover:bg-slate-50', ident === e.mobile && 'bg-brand-50')}>
                        <span className="font-medium text-ink-2">{p.name}</span>
                        <span className="text-ink-3">{p.roleName}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <BackTo onClick={() => setStep('identify')} label={ident} />
              <Field label={method === 'OTP' ? `Code sent to ${/^\d+$/.test(ident) ? maskMobile(ident) : ident}` : 'Password'} hint={method === 'OTP' ? 'Simulated SMS — the demo code is 123456. Valid for 5 minutes, 3 attempts.' : 'Any 6+ characters work in this demo.'}>
                <Input
                  type={method === 'OTP' ? 'text' : 'password'}
                  value={secret}
                  onChange={(e) => setSecret(method === 'OTP' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && verify()}
                  inputMode={method === 'OTP' ? 'numeric' : undefined}
                  className={method === 'OTP' ? 'tabular tracking-[0.4em]' : undefined}
                  autoFocus
                />
              </Field>
              {error && <Callout tone="danger">{error}</Callout>}
              <Button variant="primary" block icon={Lock} onClick={verify}>
                Verify & sign in
              </Button>
            </div>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-ink-3">
          <button type="button" onClick={() => navigate('/')} className="hover:text-ink hover:underline">
            Back to portal home
          </button>
        </p>
      </div>
    </div>
  );
}

function BackTo({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 text-xs text-ink-3 hover:text-ink">
      <ArrowLeft size={13} /> {label}
    </button>
  );
}
