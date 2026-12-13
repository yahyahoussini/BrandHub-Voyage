import { Button, EmptyState, useI18n } from '@voyage/ui';
import { usePageTitle } from '../title';

export function NotFoundPage() {
  const { t } = useI18n();
  usePageTitle(t('console.notfound.title'));
  return (
    <EmptyState
      icon="search"
      title={t('console.notfound.title')}
      description={t('console.notfound.text')}
      action={
        <Button to="/" icon="home">
          {t('console.back_home')}
        </Button>
      }
    />
  );
}
