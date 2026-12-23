import { Skeleton, useI18n } from '@voyage/ui';

/** Where a page will be, while its file arrives. */
export function PageLoading() {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true" aria-label={t('common.loading')}>
      <Skeleton variant="block" height={40} width="40%" />
      <div className="app-loading__body">
        <Skeleton lines={4} />
      </div>
    </div>
  );
}
