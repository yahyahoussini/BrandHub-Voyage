import { Button, EmptyState, useI18n } from '@voyage/ui';
import { usePageTitle } from '../title';

/** Shown in place of a page the user's role does not open. */
export function ForbiddenPage() {
  const { t } = useI18n();
  usePageTitle(t('shell.forbidden.title'));
  return (
    <EmptyState
      icon="lock"
      title={t('shell.forbidden.title')}
      description={t('shell.forbidden.text')}
      action={
        <Button to="/" icon="home">
          {t('shell.back_home')}
        </Button>
      }
    />
  );
}
