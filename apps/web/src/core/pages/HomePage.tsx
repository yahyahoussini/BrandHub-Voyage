// The first page when no module provides one: a greeting and every section this user may open.
import { AppLink, Card, EmptyState, Icon, PageHeader, Section, useI18n } from '@voyage/ui';
import { useAuth } from '../auth';
import { useNavSections } from '../nav';
import { groupKey } from '../shell-dictionary';
import { usePageTitle } from '../title';

export function HomePage() {
  const { t } = useI18n();
  const { user, agency } = useAuth();
  const sections = useNavSections()
    .map((section) => ({ ...section, items: section.items.filter((item) => item.to !== '/') }))
    .filter((section) => section.items.length > 0);
  usePageTitle(t('shell.nav.home'));

  return (
    <>
      <PageHeader title={t('shell.home.title', { name: user.full_name })} subtitle={sections.length > 0 ? t('shell.home.subtitle') : agency.trade_name} />
      {sections.length === 0 ? (
        <Card>
          <EmptyState icon="grid" title={t('shell.home.empty_title')} description={t('shell.home.empty_text')} />
        </Card>
      ) : (
        <div className="bv-stack bv-stack--lg">
          {sections.map((section) => (
            <Section key={section.group} title={t(groupKey(section.group))}>
              <ul className="app-tiles">
                {section.items.map((item) => (
                  <li key={item.to}>
                    <AppLink to={item.to} className="app-tile">
                      <span className="app-tile__icon">
                        <Icon name={item.icon} size={22} />
                      </span>
                      <span className="app-tile__label">{t(item.label)}</span>
                      <Icon name="chevron-end" size={18} className="app-tile__go" />
                    </AppLink>
                  </li>
                ))}
              </ul>
            </Section>
          ))}
        </div>
      )}
    </>
  );
}
