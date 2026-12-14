// What the two strip lines of a passport say, shown for a person to confirm before anything is filled in: the fields
// read, which check digits do not match (a mistyped character), and a button that fills the form only when the whole
// strip checks out. Used where a passport is typed: a new customer, and a passport added to a customer's papers.
import type { ReactNode } from 'react';
import { Alert, Button, DateText, DescriptionList, StatusPill, todayIso } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { compactMrzLine, parseMrz, type MrzReading } from './mrz';
import { Ltr, countryName } from './parts';

/** The reading of two typed lines: undefined while the strip is not complete, null when it is not a passport's. */
export function readStrip(line1: string, line2: string): MrzReading | null | undefined {
  const first = compactMrzLine(line1);
  const second = compactMrzLine(line2);
  if (!/^[A-Z0-9<]{44}$/.test(first) || !/^[A-Z0-9<]{44}$/.test(second)) return undefined;
  return parseMrz(first, second, todayIso());
}

export interface StripReadingProps {
  line1: string;
  line2: string;
  /** Fills the form with what was read. Offered only when every check digit matches. */
  onFill: (reading: MrzReading) => void;
  /** What the form adds under the reading: how it differs from the record, what else will be written. */
  children?: (reading: MrzReading) => ReactNode;
}

export function StripReading({ line1, line2, onFill, children }: StripReadingProps) {
  const { t, lang } = useI18n();
  const reading = readStrip(line1, line2);
  if (reading === undefined) return null;
  if (reading === null) return <Alert tone="warn">{t('crm.strip.not_a_passport')}</Alert>;

  return (
    <section className="crm-strip" aria-label={t('crm.strip.title')}>
      <div className="crm-inline">
        <strong>{t('crm.strip.title')}</strong>
        {reading.valid ? (
          <StatusPill tone="ok" icon="check">
            {t('crm.strip.checked')}
          </StatusPill>
        ) : (
          <StatusPill tone="danger" icon="warning">
            {t('crm.strip.not_checked')}
          </StatusPill>
        )}
      </div>
      {reading.valid ? null : (
        <Alert tone="danger" title={t('crm.strip.failed')}>
          <ul className="crm-strip__failed">
            {reading.failed.map((part) => (
              <li key={part}>{t(`crm.strip.part.${part}`)}</li>
            ))}
          </ul>
        </Alert>
      )}
      <DescriptionList
        columns={3}
        items={[
          { label: t('crm.document.surname_latin'), value: <Ltr>{reading.surname}</Ltr> },
          { label: t('crm.document.given_names_latin'), value: <Ltr>{reading.given_names}</Ltr> },
          { label: t('crm.field.passport_number'), value: <Ltr>{reading.number}</Ltr> },
          { label: t('crm.field.issuing_country'), value: countryName(reading.issuing_country, lang) },
          { label: t('crm.field.nationality'), value: countryName(reading.nationality, lang) },
          { label: t('crm.field.birth_date'), value: reading.birth_date ? <DateText value={reading.birth_date} format="short" /> : null },
          { label: t('crm.field.sex'), value: reading.sex ? t(`crm.sex.${reading.sex}`) : null },
          { label: t('crm.field.expires_on'), value: reading.expires_on ? <DateText value={reading.expires_on} format="short" /> : null },
          { label: t('crm.strip.personal_number'), value: reading.personal_number === '' ? null : <Ltr>{reading.personal_number}</Ltr> },
        ]}
      />
      {children?.(reading)}
      {reading.valid ? (
        <div>
          <Button size="sm" icon="check" onClick={() => onFill(reading)}>
            {t('crm.strip.fill')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
