import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Button } from './Button';
import { Alert } from './Feedback';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Replaces the default panel. `reset` draws the children again. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /** For reporting. */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** When this value changes (the route, the record id) a caught error is forgotten and the children are drawn again. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Keeps a crash in one part of the screen from blanking the whole application. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  override componentDidUpdate(previous: ErrorBoundaryProps): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.reset();
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.reset);
    return <ErrorPanel onRetry={this.reset} />;
  }
}

export interface ErrorPanelProps {
  /** The sentence to show. Default: the general "unexpected error" text. */
  message?: ReactNode;
  onRetry?: () => void;
}

/** The default look of a failure inside a page: what happened, "Réessayer", "Recharger la page". */
export function ErrorPanel({ message, onRetry }: ErrorPanelProps) {
  const { t } = useI18n();
  return (
    <Alert
      tone="danger"
      title={t('common.error.title')}
      actions={
        <>
          {onRetry ? (
            <Button size="sm" icon="refresh" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => window.location.reload()}>
            {t('common.error.reload')}
          </Button>
        </>
      }
    >
      {message ?? t('common.error.unexpected')}
    </Alert>
  );
}
