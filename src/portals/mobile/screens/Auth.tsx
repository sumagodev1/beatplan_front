import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { AlertTriangle, ArrowLeft, Building2, Delete, Fingerprint, KeyRound, Lock, MessageSquareText, ScanFace, ShieldCheck, Smartphone, Download } from 'lucide-react';
import type { Tenant } from '@/types';
import { cn, contrastRatio, uid } from '@/lib/utils';
import { maskMobile } from '@/lib/format';
import { fmtDate, nowISO } from '@/lib/time';
import { resolvePolicy } from '@/lib/policy';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs, mutateWs, useWorkspace } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { permissionView, switchTenant, useTenant } from '@/hooks';
import { Avatar } from '@/components/ui';
import { useMobile, mobile } from '../store';
import { cmpVersion, deviceOf, mobilePersonas } from '../lib';
import { MButton, Sheet, SimTag } from '../ui';
import { acceptInvite } from '@/features/org-admin/employeeOps';

const DEMO_OTP = '123456';
const DEVICE_MODELS = { ANDROID: { model: 'Samsung Galaxy M34', os: 'Android 14' }, IOS: { model: 'iPhone 13', os: 'iOS 17.6' } };

function BrandMark({ tenant, size = 56 }: { tenant: Tenant; size?: number }) {
  const fg = contrastRatio(tenant.branding.primary, '#ffffff') >= 3 ? '#fff' : '#101828';
  return (
    <span className="flex shrink-0 items-center justify-center rounded-2xl font-bold" style={{ width: size, height: size, background: tenant.branding.primary, color: fg, fontSize: size * 0.34 }}>
      {tenant.branding.logoText}
    </span>
  );
}

type Step = 'org' | 'identify' | 'verify' | 'device';

/** Organization-code login → mobile + OTP / password → device binding → biometric opt-in. */
export function LoginScreen() {
  const tenants = usePlatform((s) => s.tenants);
  const sessionTenant = useTenant();
  const prefill = useMobile((s) => s.prefillOrgCode);
  const platformOs = useMobile((s) => s.platform);
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('org');
  const [code, setCode] = useState(prefill || sessionTenant.code);
  const [mobileNo, setMobileNo] = useState('');
  const [method, setMethod] = useState<'OTP' | 'PASSWORD'>('OTP');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [resendIn, setResendIn] = useState(0);
  const [userId, setUserId] = useState<string | null>(null);

  const resolved = useMemo(() => tenants.find((t) => t.code.toLowerCase() === code.trim().toLowerCase()) ?? null, [tenants, code]);
  const ws = useWorkspace();
  const personas = useMemo(() => mobilePersonas(ws), [ws]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const continueOrg = () => {
    if (!resolved) return setError('No organization found with this code. Check with your administrator.');
    if (resolved.status === 'SUSPENDED') return setError(`${resolved.name} is suspended. Sign-in is blocked until your company's account is reactivated.`);
    if (resolved.status === 'ARCHIVED') return setError(`${resolved.name} has been archived and no longer accepts sign-ins.`);
    setError(null);
    if (resolved.id !== sessionTenant.id) switchTenant(resolved.id);
    mobile.set({ prefillOrgCode: resolved.code });
    setStep('identify');
  };

  const sendCode = () => {
    const w = getWs();
    const emp = w.employees.find((e) => e.mobile === mobileNo.trim());
    if (!emp) return setError('This mobile number is not registered with your organization.');
    if (emp.status === 'INACTIVE') return setError('Your account is deactivated. Contact your administrator.');
    if (!permissionView(w, emp.id).has('portal.mobile.access')) return setError('Your role does not include mobile app access.');
    setError(null);
    setUserId(emp.id);
    setSecret('');
    setAttempts(0);
    setResendIn(method === 'OTP' ? 30 : 0);
    setStep('verify');
    if (method === 'OTP') toast.info('OTP sent (simulated)', `SMS to ${maskMobile(emp.mobile)} — demo code ${DEMO_OTP}`);
  };

  const verify = () => {
    if (method === 'OTP' && secret !== DEMO_OTP) {
      const n = attempts + 1;
      setAttempts(n);
      if (n >= 3) {
        setStep('identify');
        return setError('Too many incorrect attempts. Request a new code.');
      }
      return setError(`Incorrect code — ${3 - n} attempt(s) left. (Demo code ${DEMO_OTP})`);
    }
    if (method === 'PASSWORD' && secret.length < 6) return setError('Incorrect password. (Any 6+ characters work in this demo.)');
    const invited = userId ? getWs().employees.find((e) => e.id === userId && e.status === 'INVITED') : undefined;
    if (invited && userId) {
      const ok = mutateWs((d) => void acceptInvite(d, { actor: invited.fullName, tenant: sessionTenant }, userId, 'first sign-in on mobile'), {
        actor: { id: userId, name: invited.fullName, type: 'TENANT_USER' },
        audit: { module: 'Employees', action: 'employee.invite_accepted', target: `${invited.fullName} (${invited.employeeCode})`, before: { status: 'INVITED' }, after: { status: 'ACTIVE', via: 'First sign-in (mobile)' } },
      });
      if (!ok) return;
      toast.success('Welcome aboard', 'Invitation accepted — your account is now active.');
    }
    setError(null);
    setStep('device');
  };

  const w = getWs();
  const emp = userId ? w.employees.find((e) => e.id === userId) : undefined;
  const dev = userId ? deviceOf(w, userId) : undefined;
  const pol = userId ? resolvePolicy(w, userId).effective.device : null;
  const activeCount = userId ? w.devices.filter((d) => d.employeeId === userId && d.status === 'ACTIVE').length : 0;
  const revoked = userId ? w.devices.find((d) => d.employeeId === userId && (d.status === 'WIPE_PENDING' || d.status === 'REVOKED')) : undefined;

  const finish = (withBinding: boolean) => {
    if (!userId || !emp) return;
    if (withBinding) {
      const spec = DEVICE_MODELS[platformOs];
      const latest = usePlatform.getState().appVersions.find((v) => v.platform === platformOs)?.latestVersion ?? '2.8.1';
      const ok = mutateWs(
        (d) => {
          d.devices.push({ id: uid('dev'), employeeId: userId, deviceName: `${emp.fullName.split(' ')[0]}'s phone`, model: spec.model, os: platformOs, osVersion: spec.os, appVersion: latest, boundAt: nowISO(), lastSeenAt: nowISO(), status: 'ACTIVE', isPrimary: true, mockLocationDetected: false, rooted: false, biometricEnabled: false });
        },
        { actor: { id: userId, name: emp.fullName, type: 'TENANT_USER', deviceId: `MOBILE-${spec.model.replace(/\s+/g, '-')}` }, audit: { module: 'Devices (mobile)', action: 'device.bound', target: `${spec.model} · ${emp.fullName}` } },
      );
      if (!ok) return;
    }
    mobile.set({ signedIn: true, userId, tenantId: useSession.getState().tenantId, locked: false });
    // The biometric opt-in sheet is shown by the signed-in shell (see BiometricOptInGate).
    navigate('/m/home');
  };

  const t = step === 'org' ? resolved : sessionTenant;

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-10 pb-6">
        <div className="mb-8 flex flex-col items-center text-center">
          {t ? <BrandMark tenant={t} /> : <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-ink-3"><Building2 size={26} /></span>}
          <h1 className="mt-3 text-[20px] font-semibold">{t ? t.branding.appName : 'Field app'}</h1>
          <p className="text-[13px] text-ink-3">{t ? t.branding.loginTagline || t.name : 'Sign in with your organization code'}</p>
        </div>

        {step !== 'org' && (
          <button type="button" onClick={() => setStep(step === 'verify' ? 'identify' : step === 'device' ? 'verify' : 'org')} className="mb-4 inline-flex h-10 items-center gap-1.5 text-[14px] text-ink-3">
            <ArrowLeft size={16} /> Back
          </button>
        )}

        {step === 'org' && (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-[14px] font-medium text-ink-2">Organization code</span>
              <input
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.toUpperCase());
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && continueOrg()}
                className="h-12 w-full rounded-xl border border-line-strong px-4 font-mono text-[17px] tracking-wider uppercase focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none"
                placeholder="Your organization code"
                autoCapitalize="characters"
              />
            </label>
            {resolved && (
              <div className="flex items-center gap-3 rounded-xl border border-line bg-slate-50 p-3">
                <BrandMark tenant={resolved} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold">{resolved.name}</div>
                  <div className="text-[12px] text-ink-3">{resolved.industry}</div>
                </div>
              </div>
            )}
            {resolved?.status === 'EXPIRED' && <Notice tone="amber">The subscription of {resolved.name} has expired — the app opens in read-only mode.</Notice>}
            {error && <Notice tone="red">{error}</Notice>}
            <MButton icon={Building2} onClick={continueOrg} disabled={!code.trim()}>
              Continue
            </MButton>
            <p className="text-center text-[12px] text-ink-3">The code is shared by your company administrator. The app re-brands itself for your company.</p>
          </div>
        )}

        {step === 'identify' && (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-[14px] font-medium text-ink-2">Mobile number</span>
              <div className="flex h-12 items-center rounded-xl border border-line-strong focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
                <span className="border-r border-line px-3 text-[15px] text-ink-3">+91</span>
                <input
                  value={mobileNo}
                  onChange={(e) => {
                    setMobileNo(e.target.value.replace(/\D/g, '').slice(0, 10));
                    setError(null);
                  }}
                  inputMode="numeric"
                  className="h-full min-w-0 flex-1 rounded-r-xl px-3 text-[17px] tracking-wide focus:outline-none"
                  placeholder="10-digit mobile"
                />
              </div>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['OTP', 'PASSWORD'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMethod(m)} className={cn('flex h-11 items-center justify-center gap-2 rounded-xl border text-[14px] font-medium', method === m ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2')}>
                  {m === 'OTP' ? <MessageSquareText size={16} /> : <KeyRound size={16} />}
                  {m === 'OTP' ? 'One-time code' : 'Password'}
                </button>
              ))}
            </div>
            {error && <Notice tone="red">{error}</Notice>}
            <MButton onClick={sendCode} disabled={mobileNo.length !== 10}>
              {method === 'OTP' ? 'Send OTP' : 'Continue'}
            </MButton>
            <div className="rounded-xl border border-dashed border-line-strong p-3">
              <div className="mb-2 flex items-center justify-between text-[12px] text-ink-3">
                <span>Demo users — tap to fill</span>
                <SimTag>Demo</SimTag>
              </div>
              <div className="space-y-1">
                {personas.slice(0, 5).map((p) => {
                  const e = ws.employees.find((x) => x.id === p.userId)!;
                  return (
                    <button key={p.userId} type="button" onClick={() => setMobileNo(e.mobile)} className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left', mobileNo === e.mobile ? 'bg-brand-50' : 'active:bg-slate-50')}>
                      <Avatar name={p.name} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium">{p.name}</span>
                        <span className="block truncate text-[12px] text-ink-3">{p.roleName}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {step === 'verify' && (
          <div className="space-y-4">
            {method === 'OTP' ? (
              <>
                <p className="text-[14px] text-ink-2">
                  Enter the 6-digit code sent by SMS to <span className="font-medium">{maskMobile(mobileNo)}</span>. <SimTag>Simulated SMS</SimTag>
                </p>
                <input
                  value={secret}
                  onChange={(e) => {
                    setSecret(e.target.value.replace(/\D/g, '').slice(0, 6));
                    setError(null);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && verify()}
                  inputMode="numeric"
                  autoFocus
                  aria-label="One-time code"
                  className="h-14 w-full rounded-xl border border-line-strong text-center font-mono text-[26px] tracking-[0.5em] focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none"
                  placeholder="••••••"
                />
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-ink-3">Demo code: {DEMO_OTP} · valid 5 min</span>
                  <button
                    type="button"
                    disabled={resendIn > 0}
                    onClick={() => {
                      setResendIn(30);
                      setAttempts(0);
                      toast.info('OTP re-sent (simulated)', `Demo code ${DEMO_OTP}`);
                    }}
                    className="font-medium text-brand-700 disabled:text-ink-4"
                  >
                    {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
                  </button>
                </div>
              </>
            ) : (
              <label className="block">
                <span className="mb-1.5 block text-[14px] font-medium text-ink-2">Password</span>
                <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && verify()} autoFocus className="h-12 w-full rounded-xl border border-line-strong px-4 text-[16px] focus:border-brand-500 focus:outline-none" />
                <span className="mt-1 block text-[12px] text-ink-3">Any 6+ characters work in this demo.</span>
              </label>
            )}
            {error && <Notice tone="red">{error}</Notice>}
            <MButton icon={ShieldCheck} onClick={verify}>
              Verify
            </MButton>
          </div>
        )}

        {step === 'device' && emp && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <Avatar name={emp.fullName} size="lg" />
              <div>
                <div className="text-[16px] font-semibold">Welcome, {emp.fullName.split(' ')[0]}</div>
                <div className="text-[13px] text-ink-3">{emp.designation}</div>
              </div>
            </div>
            <div className="rounded-2xl border border-line p-4">
              <div className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
                <Smartphone size={18} /> Device binding <SimTag />
              </div>
              {dev ? (
                <p className="text-[14px] text-ink-2">
                  This phone (<span className="font-medium">{dev.model}</span>, app {dev.appVersion}) is registered to you since {fmtDate(dev.boundAt)}. Your organization {pol?.bindingRequired ? 'requires' : 'allows'} device binding.
                </p>
              ) : pol && activeCount >= pol.maxDevicesPerUser ? (
                <p className="text-[14px] text-red-700">You already have {activeCount} active device(s) — the limit is {pol.maxDevicesPerUser}. Ask your administrator to revoke the old device first.</p>
              ) : (
                <p className="text-[14px] text-ink-2">
                  {pol?.bindingRequired ? 'Your organization requires each user to use one registered phone.' : 'Register this phone for faster sign-in.'} This {DEVICE_MODELS[platformOs].model} will be bound to your account (max {pol?.maxDevicesPerUser ?? 1}).
                  {revoked && <span className="mt-1 block text-amber-700">Your previous device ({revoked.model}) was {revoked.status === 'WIPE_PENDING' ? 'revoked with a remote wipe pending' : 'revoked'} by your administrator.</span>}
                </p>
              )}
            </div>
            {dev ? (
              <MButton onClick={() => finish(false)}>Continue</MButton>
            ) : pol && activeCount >= pol.maxDevicesPerUser ? (
              <MButton variant="secondary" onClick={() => toast.info('Request sent (simulated)', 'Your administrator was asked to approve a device change.')}>
                Request device change
              </MButton>
            ) : (
              <MButton icon={Smartphone} onClick={() => finish(true)}>
                Bind this device & continue
              </MButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function BiometricOptIn({ open, userId, onDone }: { open: boolean; userId: string | null; onDone: () => void }) {
  const platformOs = useMobile((s) => s.platform);
  const done = (enable: boolean) => {
    mobile.set({ biometricAsked: true, biometricEnabled: enable });
    if (enable && userId) {
      const w = getWs();
      const dev = deviceOf(w, userId);
      if (dev) mutateWs((d) => { const x = d.devices.find((y) => y.id === dev.id); if (x) x.biometricEnabled = true; }, { quiet: true, actor: { id: userId, name: w.employees.find((e) => e.id === userId)?.fullName ?? 'User', deviceId: 'MOBILE' } });
      toast.success(platformOs === 'IOS' ? 'Face ID unlock enabled' : 'Fingerprint unlock enabled');
    }
    onDone();
  };
  return (
    <Sheet open={open} onClose={() => done(false)} title={platformOs === 'IOS' ? 'Use Face ID?' : 'Use fingerprint unlock?'}>
      <div className="flex flex-col items-center py-4 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-brand-50 text-brand-700">{platformOs === 'IOS' ? <ScanFace size={40} /> : <Fingerprint size={40} />}</span>
        <p className="mt-3 text-[14px] text-ink-2">Unlock the app quickly without an OTP. Your biometric data never leaves the phone. <SimTag>Simulated prompt</SimTag></p>
      </div>
      <div className="space-y-2">
        <MButton onClick={() => done(true)}>Enable</MButton>
        <MButton variant="ghost" onClick={() => done(false)}>
          Not now
        </MButton>
      </div>
    </Sheet>
  );
}

/** Cold-start lock: simulated fingerprint / Face ID with PIN fallback. */
export function LockScreen() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const userId = useMobile((s) => s.userId);
  const platformOs = useMobile((s) => s.platform);
  const pin = useMobile((s) => s.pin);
  const me = ws.employees.find((e) => e.id === userId);
  const [mode, setMode] = useState<'bio' | 'pin'>('bio');
  const [scan, setScan] = useState<'idle' | 'scanning' | 'fail'>('idle');
  const [fails, setFails] = useState(0);
  const [entered, setEntered] = useState('');
  const [pinError, setPinError] = useState(false);
  const Bio = platformOs === 'IOS' ? ScanFace : Fingerprint;

  const attempt = (success: boolean) => {
    setScan('scanning');
    setTimeout(() => {
      if (success) {
        mobile.set({ locked: false });
        return;
      }
      const n = fails + 1;
      setFails(n);
      setScan('fail');
      if (n >= 3) setMode('pin');
    }, 900);
  };

  const press = (k: string) => {
    setPinError(false);
    if (k === 'del') return setEntered((e) => e.slice(0, -1));
    const next = (entered + k).slice(0, 4);
    setEntered(next);
    if (next.length === 4) {
      if (next === pin) mobile.set({ locked: false });
      else {
        setPinError(true);
        setTimeout(() => setEntered(''), 400);
      }
    }
  };

  return (
    <div className="flex h-full flex-col items-center bg-surface px-6 pt-12 pb-8 text-center">
      <BrandMark tenant={tenant} size={44} />
      <div className="mt-6">{me && <Avatar name={me.fullName} size="xl" />}</div>
      <div className="mt-3 text-[18px] font-semibold">{me?.fullName}</div>
      <div className="flex items-center gap-1 text-[13px] text-ink-3">
        <Lock size={13} /> {tenant.branding.appName} is locked
      </div>
      {mode === 'bio' ? (
        <div className="mt-auto flex w-full flex-col items-center">
          <button type="button" onClick={() => attempt(true)} aria-label="Unlock with biometrics" className={cn('flex h-24 w-24 items-center justify-center rounded-full border-2 transition-colors', scan === 'fail' ? 'border-red-300 bg-red-50 text-red-600' : 'border-brand-200 bg-brand-50 text-brand-700', scan === 'scanning' && 'animate-pulse')}>
            <Bio size={48} />
          </button>
          <p className="mt-3 text-[14px] text-ink-2">{scan === 'scanning' ? 'Scanning…' : scan === 'fail' ? `Not recognised — try again (${3 - fails} left)` : platformOs === 'IOS' ? 'Tap to unlock with Face ID' : 'Touch the sensor to unlock'}</p>
          <div className="mt-1">
            <SimTag>Simulated biometric prompt</SimTag>
          </div>
          <div className="mt-6 flex w-full gap-2">
            <MButton variant="secondary" small onClick={() => attempt(false)}>
              Simulate failed scan
            </MButton>
            <MButton variant="secondary" small onClick={() => setMode('pin')}>
              Use PIN
            </MButton>
          </div>
        </div>
      ) : (
        <div className="mt-6 flex w-full flex-1 flex-col items-center">
          <p className="text-[14px] text-ink-2">Enter your app PIN <span className="text-ink-3">(demo: {pin})</span></p>
          <div className="mt-3 flex gap-3" aria-label="PIN entered">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={cn('h-3.5 w-3.5 rounded-full border-2', pinError ? 'border-red-500 bg-red-500' : i < entered.length ? 'border-brand-600 bg-brand-600' : 'border-line-strong')} />
            ))}
          </div>
          <div className="mt-auto grid w-full max-w-[280px] grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'].map((k) =>
              k === 'bio' ? (
                <button key={k} type="button" onClick={() => setMode('bio')} className="flex h-14 items-center justify-center rounded-full text-brand-700 active:bg-slate-100" aria-label="Use biometrics">
                  <Bio size={24} />
                </button>
              ) : (
                <button key={k} type="button" onClick={() => press(k)} className="flex h-14 items-center justify-center rounded-full bg-slate-100 text-[22px] font-medium active:bg-slate-200" aria-label={k === 'del' ? 'Delete' : k}>
                  {k === 'del' ? <Delete size={22} /> : k}
                </button>
              ),
            )}
          </div>
        </div>
      )}
      <button type="button" onClick={() => mobile.signOut()} className="mt-5 h-10 text-[13px] text-ink-3">
        Sign out
      </button>
    </div>
  );
}

/** Version policy check (min supported version + forced update) from the Super Admin app-version settings. */
export function useVersionStatus() {
  const platformOs = useMobile((s) => s.platform);
  const installedOverride = useMobile((s) => s.installedVersion);
  const userId = useMobile((s) => s.userId);
  const policy = usePlatform((s) => s.appVersions.find((v) => v.platform === platformOs));
  const ws = useWorkspace();
  const dev = userId ? deviceOf(ws, userId) : undefined;
  const installed = installedOverride ?? dev?.appVersion ?? policy?.latestVersion ?? '2.8.1';
  const belowMin = policy ? cmpVersion(installed, policy.minSupportedVersion) < 0 : false;
  const outdated = policy ? cmpVersion(installed, policy.latestVersion) < 0 : false;
  // Below the minimum supported version always blocks; the force-update switch blocks every outdated install.
  return { installed, policy, forced: belowMin || (!!policy?.forceUpdate && outdated), belowMin, outdated };
}

export function ForceUpdateScreen() {
  const { installed, policy } = useVersionStatus();
  const tenant = useTenant();
  const platformOs = useMobile((s) => s.platform);
  if (!policy) return null;
  return (
    <div className="flex h-full flex-col items-center bg-surface px-6 pt-16 pb-8 text-center">
      <BrandMark tenant={tenant} size={48} />
      <span className="mt-8 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50 text-amber-600">
        <AlertTriangle size={32} />
      </span>
      <h1 className="mt-4 text-[20px] font-semibold">Update required</h1>
      <p className="mt-2 text-[14px] text-ink-2">{policy.updateMessage || 'This version is no longer supported. Please update to continue.'}</p>
      <div className="mt-5 w-full rounded-2xl border border-line p-4 text-left text-[14px]">
        <div className="flex justify-between py-1">
          <span className="text-ink-3">Installed</span>
          <span className="font-medium text-red-700">{installed}</span>
        </div>
        <div className="flex justify-between py-1">
          <span className="text-ink-3">Minimum supported</span>
          <span className="font-medium">{policy.minSupportedVersion}</span>
        </div>
        <div className="flex justify-between py-1">
          <span className="text-ink-3">Latest</span>
          <span className="font-medium">{policy.latestVersion}</span>
        </div>
      </div>
      <p className="mt-3 text-[12px] text-ink-3">Unsynced offline data stays on the phone and uploads after the update.</p>
      <div className="mt-auto w-full space-y-2">
        <MButton
          icon={Download}
          onClick={() => {
            mobile.set({ installedVersion: policy.latestVersion });
            toast.success(`Updated to ${policy.latestVersion} (simulated)`, platformOs === 'IOS' ? 'App Store update simulated' : 'Play Store update simulated');
          }}
        >
          Update now
        </MButton>
        <div className="text-[12px] text-ink-3">
          Opens {platformOs === 'IOS' ? 'the App Store' : 'Google Play'} <SimTag />
        </div>
      </div>
    </div>
  );
}

export function Notice({ tone, children }: { tone: 'red' | 'amber' | 'sky' | 'green'; children: React.ReactNode }) {
  const cls = { red: 'border-red-200 bg-red-50 text-red-800', amber: 'border-amber-200 bg-amber-50 text-amber-900', sky: 'border-sky-200 bg-sky-50 text-sky-900', green: 'border-emerald-200 bg-emerald-50 text-emerald-900' }[tone];
  return <div className={cn('rounded-xl border px-3 py-2.5 text-[13.5px]', cls)}>{children}</div>;
}

/** First sign-in on this device: offer biometric unlock when the organization's policy allows it. */
export function BiometricOptInGate() {
  const asked = useMobile((s) => s.biometricAsked);
  const userId = useMobile((s) => s.userId);
  const ws = useWorkspace();
  const allowed = !!userId && ws.employees.some((e) => e.id === userId) && resolvePolicy(ws, userId).effective.device.biometricUnlock;
  return <BiometricOptIn open={!asked && allowed} userId={userId} onDone={() => undefined} />;
}
