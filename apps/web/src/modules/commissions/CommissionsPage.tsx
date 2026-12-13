// /commissions: what is due to each beneficiary, every commission line, the statements paid or to pay, the rules and
// the partners who earn them.
import { useSearchParams } from 'react-router-dom';
import { PageHeader, TabPanel, Tabs, useI18n } from '@voyage/ui';
import { usePageTitle } from '../../core/title';
import { DueTab } from './DueTab';
import { EntriesTab } from './EntriesTab';
import { PartnersTab } from './PartnersTab';
import { RulesTab } from './RulesTab';
import { SettlementsTab } from './SettlementsTab';
import './commissions.css';

type Tab = 'due' | 'entries' | 'settlements' | 'rules' | 'partners';
const TABS: readonly Tab[] = ['due', 'entries', 'settlements', 'rules', 'partners'];

export function CommissionsPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: Tab = TABS.find((one) => one === asked) ?? 'due';
  usePageTitle(t('commissions.title'));

  return (
    <>
      <PageHeader title={t('commissions.title')} subtitle={t('commissions.subtitle')}>
        <Tabs<Tab>
          aria-label={t('commissions.title')}
          idBase="commissions"
          value={tab}
          onChange={(next) => setParams(next === 'due' ? new URLSearchParams() : new URLSearchParams({ tab: next }), { replace: true })}
          tabs={[
            { id: 'due', label: t('commissions.tab.due'), icon: 'commission' },
            { id: 'entries', label: t('commissions.tab.entries'), icon: 'list' },
            { id: 'settlements', label: t('commissions.tab.settlements'), icon: 'receipt' },
            { id: 'rules', label: t('commissions.tab.rules'), icon: 'percent' },
            { id: 'partners', label: t('commissions.tab.partners'), icon: 'users' },
          ]}
        />
      </PageHeader>
      <TabPanel idBase="commissions" id="due" value={tab}>
        <DueTab />
      </TabPanel>
      <TabPanel idBase="commissions" id="entries" value={tab}>
        <EntriesTab />
      </TabPanel>
      <TabPanel idBase="commissions" id="settlements" value={tab}>
        <SettlementsTab />
      </TabPanel>
      <TabPanel idBase="commissions" id="rules" value={tab}>
        <RulesTab />
      </TabPanel>
      <TabPanel idBase="commissions" id="partners" value={tab}>
        <PartnersTab />
      </TabPanel>
    </>
  );
}
