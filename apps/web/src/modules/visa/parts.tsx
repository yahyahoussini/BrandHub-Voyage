// Pieces both visa pages draw: a case's status with what it rests on, a passport's validity, and a case's warnings.
import { Alert, Icon, StatusPill, enumKey, formatDate, useI18n } from '@voyage/ui';
import type { VisaCase } from './data';
import { STATUS_ICON, STATUS_TONE, type PassportState } from './lib';

/** The status in words, with the fact that goes with it: the number of a granted visa, the reason of a refusal. */
export function CaseStatus({ visaCase: c }: { visaCase: VisaCase }) {
  const { t, lang } = useI18n();
  let line: string | null = null;
  if (c.status === 'approved' && c.visa_no) line = t('visa.status_line.approved', { number: c.visa_no });
  else if (c.status === 'submitted') line = c.application_ref ? t('visa.status_line.submitted_ref', { ref: c.application_ref }) : c.submitted_on ? t('visa.status_line.submitted_on', { date: formatDate(c.submitted_on, lang) }) : null;
  else if (c.status === 'rejected') line = c.rejection_reason ? t('visa.status_line.rejected', { reason: c.rejection_reason }) : null;
  else if (c.status === 'cancelled') line = c.cancel_source === 'sync' ? t('visa.status_line.cancelled_sync') : c.cancel_reason;
  return (
    <span className="visa-status">
      <StatusPill tone={STATUS_TONE[c.status]} icon={STATUS_ICON[c.status]}>
        {t(enumKey('visa_status', c.status))}
      </StatusPill>
      {line ? <span className={c.status === 'rejected' ? 'visa-status__line visa-status__line--danger' : 'visa-status__line bv-muted'}>{line}</span> : null}
    </span>
  );
}

export function PassportPill({ state, expiresOn }: { state: PassportState; expiresOn: string | null }) {
  const { t, lang } = useI18n();
  const day = (value: string | null | undefined) => (value ? formatDate(value, lang) : '');
  // The meningitis vaccine of a trip to Saudi Arabia is read with its own rule, and said in its own words.
  const prefix = state.rule === 'meningitis' ? 'visa.vaccine' : 'visa.passport';
  return (
    <StatusPill tone={state.tone} icon={state.tone === 'ok' ? 'check' : 'warning'}>
      {t(`${prefix}.${state.key}`, { date: day(expiresOn), until: day(state.required_until), issued: day(state.issued_on), by: day(state.vaccinate_by) })}
    </StatusPill>
  );
}

/** A case's warnings in this module's words (the server's messages are English). */
export function warningText(code: string, c: VisaCase, t: (key: string, vars?: Record<string, string | number>) => string, lang: 'fr' | 'ar' | 'en'): string {
  const day = (value: string | null | undefined) => (value ? formatDate(value, lang) : '—');
  if (code === 'enter_by_before_departure') return t('visa.warning.enter_by_before_departure', { enter_by: day(c.enter_by), departs_on: day(c.travel_start) });
  if (code === 'evisa_missing') return t('visa.warning.evisa_missing');
  if (code === 'stay_exceeds_visa') return t('visa.warning.stay_exceeds_visa', { days: c.max_stay_days ?? 0, returns_on: day(c.travel_end) });
  return t('visa.warning.visa_deadline_near', { deadline: day(c.departure?.visa_deadline) });
}

export function WarningList({ warnings, visaCase }: { warnings: VisaCase['warnings']; visaCase: VisaCase }) {
  const { t, lang } = useI18n();
  if (warnings.length === 0) return null;
  return (
    <Alert tone="warn" title={t('visa.warning.title')}>
      <ul className="visa-warnings">
        {warnings.map((warning) => (
          <li key={warning.code}>
            <Icon name="warning" size={16} /> {warningText(warning.code, visaCase, t, lang)}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
