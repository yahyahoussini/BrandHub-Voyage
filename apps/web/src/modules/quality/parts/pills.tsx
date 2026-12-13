// Statuses and answers in words with their tone: an incident's status and severity, a review's status, an invitation's state.
import type { IncidentSeverity } from '@voyage/shared';
import { StatusPill, enumKey, type Tone } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import type { ReviewStatus } from '../data/feedback';
import type { IncidentStatus } from '../data/incidents';

const STATUS_TONE: Record<IncidentStatus, Tone> = { open: 'warn', in_progress: 'info', resolved: 'ok', closed: 'neutral' };
const SEVERITY_TONE: Record<IncidentSeverity, Tone> = { low: 'neutral', medium: 'info', high: 'warn', critical: 'danger' };

export function IncidentStatusPill({ status }: { status: IncidentStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={STATUS_TONE[status]}>{t(`quality.incident_status.${status}`)}</StatusPill>;
}

export function SeverityPill({ severity }: { severity: IncidentSeverity }) {
  const { t } = useI18n();
  return (
    <StatusPill tone={SEVERITY_TONE[severity]} icon={severity === 'critical' ? 'alert' : undefined} solid={severity === 'critical'}>
      {t(enumKey('incident_severity', severity))}
    </StatusPill>
  );
}

const REVIEW_TONE: Record<ReviewStatus, Tone> = { pending: 'warn', published: 'ok', hidden: 'neutral' };

export function ReviewStatusPill({ status }: { status: ReviewStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={REVIEW_TONE[status]}>{t(`quality.review_status.${status}`)}</StatusPill>;
}

/** Whether the traveller would recommend the agency: yes, no, or not answered. */
export function RecommendPill({ value }: { value: boolean | null }) {
  const { t } = useI18n();
  if (value === null) return <span className="bv-muted">{t('quality.feedback.no_answer')}</span>;
  return (
    <StatusPill tone={value ? 'ok' : 'danger'} icon={value ? 'thumbs-up' : 'thumbs-down'}>
      {t(value ? 'common.yes' : 'common.no')}
    </StatusPill>
  );
}
