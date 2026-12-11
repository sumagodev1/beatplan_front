import { Link } from 'react-router';
import { ArrowRight, Building2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui';

/** Shown for the organization portals while no organization exists yet (clean start). */
export default function NoOrganization() {
  return (
    <div className="flex min-h-full items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-6 text-center shadow-card">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
          <Building2 size={22} />
        </span>
        <h1 className="mt-3 text-lg font-semibold">No organization yet</h1>
        <p className="mt-1.5 text-[14px] text-ink-2">
          Every organization starts in the Super Admin portal. Onboard your first organization there — company details, industry blueprint, plan, branding and its first Organization Admin. This portal opens for it automatically afterwards.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link to="/sa/tenants/new">
            <Button variant="primary" icon={ShieldCheck}>
              Onboard an organization
            </Button>
          </Link>
          <Link to="/">
            <Button icon={ArrowRight}>Back to home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
