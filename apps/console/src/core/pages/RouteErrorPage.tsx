// What the router shows when a page throws while loading or drawing.
import { isRouteErrorResponse, useRouteError } from 'react-router-dom';
import { Alert, ApiError, Button, ErrorPanel, useI18n } from '@voyage/ui';
import { BareLayout } from '../BareLayout';
import { useSay } from '../errors';
import { NotFoundPage } from './NotFoundPage';

/** A screen file that the browser could not fetch: almost always a new version deployed while the tab was open. */
function isStaleChunk(error: unknown): boolean {
  return error instanceof Error && /dynamically imported module|importing a module script failed|error loading dynamically imported/i.test(error.message);
}

export function RouteErrorPage() {
  const error = useRouteError();
  const { t } = useI18n();
  const say = useSay();

  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  if (isStaleChunk(error)) {
    return (
      <Alert
        tone="warn"
        title={t('console.new_version.title')}
        actions={
          <Button variant="primary" size="sm" icon="refresh" onClick={() => window.location.reload()}>
            {t('common.error.reload')}
          </Button>
        }
      >
        {t('console.new_version.text')}
      </Alert>
    );
  }
  // A refusal of the server is worded for people; a crash of the page itself is not, so it gets the general sentence.
  return <ErrorPanel message={error instanceof ApiError ? say(error) : undefined} />;
}

/** The same, for a failure outside the shell (the shell itself, the sign-in page). */
export function BareRouteErrorPage() {
  return (
    <BareLayout>
      <RouteErrorPage />
    </BareLayout>
  );
}
