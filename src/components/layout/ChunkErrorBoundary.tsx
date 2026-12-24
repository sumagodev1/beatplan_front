import { Component, type ErrorInfo, type ReactNode } from 'react';
import { CloudOff, RefreshCw, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import { isChunkLoadError, retryFailedChunks, type ChunkLoadError } from '@/lib/lazyRetry';
import { t } from '@/i18n';

interface Props {
  children: ReactNode;
  /** A new value (another route's screen) clears a shown error. */
  resetKey?: unknown;
  /** `page`: replaces a whole screen (h1); `inline`: a part of a screen (a chart). */
  variant?: 'page' | 'inline';
}

interface State {
  /** Any error from below; only a ChunkLoadError is shown here, others are thrown on to the next boundary. */
  error: unknown;
  /** "Try again" pressed and the load failed again: the file may be gone after an update, so offer a reload. */
  failedRetries: number;
}

/**
 * Catches a lazily loaded screen (or part) whose code could not be downloaded and shows what happened with a
 * working "Try again" (see `lazyRetry`). Other errors are not caught here. The page is never reloaded without the
 * person asking for it: a reload would throw away unsaved input elsewhere on the page.
 */
export class ChunkErrorBoundary extends Component<Props, State> {
  state: State = { error: null, failedRetries: 0 };
  private retrying = false;

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    if (!isChunkLoadError(error)) return;
    if (this.retrying) this.setState((s) => ({ failedRetries: s.failedRetries + 1 }));
    this.retrying = false;
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey === this.props.resetKey) return;
    this.retrying = false;
    if (this.state.error) this.setState({ error: null, failedRetries: 0 });
  }

  private retry = () => {
    retryFailedChunks();
    this.retrying = true;
    this.setState({ error: null });
  };

  render() {
    const { error, failedRetries } = this.state;
    if (!error) return this.props.children;
    if (!isChunkLoadError(error)) throw error;
    return <ChunkError reason={error.reason} url={error.url} afterRetry={failedRetries > 0} onRetry={this.retry} variant={this.props.variant ?? 'page'} />;
  }
}

function ChunkError({ reason, url, afterRetry, onRetry, variant }: { reason: ChunkLoadError['reason']; url?: string; afterRetry: boolean; onRetry: () => void; variant: 'page' | 'inline' }) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const Title = variant === 'page' ? 'h1' : 'p';
  const body = offline ? t('chunk.bodyOffline') : reason === 'timeout' ? t('chunk.bodyTimeout') : t('chunk.body');
  return (
    <div role="alert" data-chunk-error="" data-chunk-url={url} className={cn('flex flex-col items-center justify-center text-center', variant === 'page' ? 'py-14' : 'py-8')}>
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200 ring-inset">
        <CloudOff size={21} strokeWidth={1.8} aria-hidden />
      </span>
      <Title className={cn('font-medium text-ink', variant === 'page' ? 'text-base' : 'text-sm')}>{variant === 'page' ? t('chunk.titlePage') : t('chunk.titlePart')}</Title>
      <p className="mt-1 max-w-md text-[13px] text-ink-3">{body}</p>
      {afterRetry && <p className="mt-2 max-w-md text-[13px] text-ink-3">{t('chunk.afterRetry')}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" icon={RotateCcw} onClick={onRetry}>
          {t('common.retry')}
        </Button>
        {afterRetry && (
          <Button icon={RefreshCw} onClick={() => window.location.reload()}>
            {t('chunk.reload')}
          </Button>
        )}
      </div>
    </div>
  );
}
