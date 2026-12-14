import { Link } from 'react-router';
import { Compass } from 'lucide-react';
import { EmptyState } from '@/components/ui';

export default function NotFound() {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <EmptyState
        icon={Compass}
        title="Page not found"
        description="The address does not match any screen in the Beatplan portals."
        action={
          <Link to="/" className="text-sm font-medium text-brand-700 hover:underline">
            Back to portal home
          </Link>
        }
      />
    </div>
  );
}
