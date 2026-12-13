import { Button, EmptyState, useI18n } from '@voyage/ui';
import { usePageTitle } from '../title';

export function NotFoundPage() {
  const { t } = useI18n();
  usePageTitle(t('shell.notfound.title'));
  return (
    <EmptyState
      icon="search"
      title={t('shell.notfound.title')}
      description={t('shell.notfound.text')}
      action={
        <Button to="/" icon="home">
          {t('shell.back_home')}
        </Button>
      }
    />
  );
}
