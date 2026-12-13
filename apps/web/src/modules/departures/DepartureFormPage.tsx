// /departures/new — the creation form. Once created, the person lands on the departure to add its tiers, stays and prices.
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { DepartureForm } from './DepartureForm';
import './departures.css';

export function DepartureFormPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  usePageTitle(t('departures.new'));

  return (
    <div className="departures-form-page bv-stack">
      <PageHeader title={t('departures.new')} subtitle={t('departures.form.new_subtitle')} back={{ to: '/departures', label: t('departures.title') }} />
      <DepartureForm onSaved={(departure) => navigate(`/departures/${departure.id}`, { replace: true })} onCancel={() => navigate('/departures')} />
    </div>
  );
}
