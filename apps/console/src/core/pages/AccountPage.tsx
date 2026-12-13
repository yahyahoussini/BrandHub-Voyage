import { Card, DescriptionList, PageHeader, StatusPill, useI18n } from '@voyage/ui';
import { useSession } from '../session';
import { usePageTitle } from '../title';
import { ChangePasswordForm } from './PasswordPages';

/** /account: who is signed in, the state of the authenticator, and the password form. */
export function AccountPage() {
  const { t } = useI18n();
  const { admin } = useSession();
  usePageTitle(t('console.account.title'));
  return (
    <div className="con-narrow bv-stack bv-stack--lg">
      <PageHeader title={t('console.account.title')} subtitle={t('console.account.subtitle')} />
      <Card title={t('console.account.identity')} subtitle={t('console.account.identity_text')}>
        <DescriptionList
          items={[
            { label: t('common.full_name'), value: admin.full_name },
            { label: t('common.email'), value: <span dir="ltr">{admin.email}</span> },
            {
              label: t('console.account.authenticator'),
              value: (
                <StatusPill tone="ok" icon="shield-check">
                  {t('console.account.authenticator_on')}
                </StatusPill>
              ),
              wide: true,
            },
          ]}
        />
        <p className="bv-muted con-card-note">{t('console.account.authenticator_text')}</p>
      </Card>
      <Card title={t('console.password.title')}>
        <ChangePasswordForm />
      </Card>
    </div>
  );
}
