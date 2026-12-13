// Pieces the crm screens share: a person's name in both scripts, the person picker, a text filter,
// the nationality list and the list of look-alikes the server answers when a person may already be recorded.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AsyncSelect, Badge, DateText, Input, Select, StatusPill, useDebounced, type Lang } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { searchPersons, type DuplicateCandidate, type Person } from './data';
import { personName, personNameAr } from './format';

/** Phone numbers, e-mails and identity numbers read left to right in every language. */
export function Ltr({ children }: { children: ReactNode }) {
  if (children === null || children === undefined || children === '') return <>—</>;
  return (
    <span dir="ltr" className="crm-ltr">
      {children}
    </span>
  );
}

/** A text filter that is applied once typing pauses (each change is a request). */
export function FilterText({ value, onCommit, maxLength }: { value: string; onCommit: (value: string) => void; maxLength: number }) {
  const [text, setText] = useState(value);
  const settled = useDebounced(text, 400);
  // What the list is filtered by now: tells a change made here from one made elsewhere ("Réinitialiser", the address).
  const applied = useRef(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  useEffect(() => {
    if (value === applied.current) return;
    applied.current = value;
    setText(value);
  }, [value]);

  useEffect(() => {
    const next = settled.trim();
    if (next === applied.current) return;
    applied.current = next;
    commit.current(next);
  }, [settled]);

  return <Input value={text} onValueChange={setText} maxLength={maxLength} />;
}

/** On a desk the search box is ready to type in; on a phone that would open the keyboard over the list. */
export const DESK = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;

interface NameParts {
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  is_archived?: boolean;
}

/** The name as on the passport, with the Arabic name under it when there is one. */
export function PersonNames({ person, showArchived = true }: { person: NameParts; showArchived?: boolean }) {
  const { t } = useI18n();
  const arabic = personNameAr(person);
  return (
    <span className="crm-names">
      <span className="crm-names__latin">
        {personName(person)}
        {showArchived && person.is_archived ? <Badge>{t('common.archived')}</Badge> : null}
      </span>
      {arabic ? (
        <span className="crm-names__arabic" lang="ar" dir="rtl">
          {arabic}
        </span>
      ) : null}
    </span>
  );
}

// Passport country codes (three letters) of the nationalities a Moroccan agency meets, with the two-letter code
// the browser knows the country's name by in every language.
const COUNTRIES: ReadonlyArray<readonly [string, string]> = [
  ['MAR', 'MA'], ['DZA', 'DZ'], ['TUN', 'TN'], ['LBY', 'LY'], ['EGY', 'EG'], ['MRT', 'MR'], ['SEN', 'SN'], ['CIV', 'CI'], ['MLI', 'ML'], ['GIN', 'GN'],
  ['NGA', 'NG'], ['CMR', 'CM'], ['GAB', 'GA'], ['COG', 'CG'], ['COD', 'CD'], ['FRA', 'FR'], ['ESP', 'ES'], ['ITA', 'IT'], ['BEL', 'BE'], ['NLD', 'NL'],
  ['DEU', 'DE'], ['GBR', 'GB'], ['PRT', 'PT'], ['CHE', 'CH'], ['SWE', 'SE'], ['NOR', 'NO'], ['DNK', 'DK'], ['USA', 'US'], ['CAN', 'CA'], ['TUR', 'TR'],
  ['SAU', 'SA'], ['ARE', 'AE'], ['QAT', 'QA'], ['KWT', 'KW'], ['BHR', 'BH'], ['OMN', 'OM'], ['JOR', 'JO'], ['LBN', 'LB'], ['SYR', 'SY'], ['IRQ', 'IQ'],
  ['PSE', 'PS'], ['YEM', 'YE'], ['SDN', 'SD'], ['PAK', 'PK'], ['IND', 'IN'], ['IDN', 'ID'], ['MYS', 'MY'], ['CHN', 'CN'], ['BRA', 'BR'],
];
const REGION_OF = new Map(COUNTRIES);

/** "Maroc" for MAR in the language of the screen; the code itself for a country the list does not know. */
export function countryName(code: string | null | undefined, lang: Lang): string {
  if (!code) return '';
  const region = REGION_OF.get(code.toUpperCase());
  if (!region) return code.toUpperCase();
  try {
    return new Intl.DisplayNames([lang], { type: 'region' }).of(region) ?? code;
  } catch {
    return code;
  }
}

const OTHER = '__other';

/**
 * A country as passports write it (three letters). The usual nationalities are listed by name; any other
 * one is typed as its code.
 */
export function CountrySelect({ value, onChange, optional = false, 'aria-label': ariaLabel }: { value: string; onChange: (code: string) => void; optional?: boolean; 'aria-label'?: string }) {
  const { t, lang } = useI18n();
  const codeId = useId();
  const [typing, setTyping] = useState(() => value !== '' && !REGION_OF.has(value));
  const options = useMemo(() => {
    const named = COUNTRIES.map(([code]) => ({ value: code, label: `${countryName(code, lang)} (${code})` }));
    const [first, ...rest] = named;
    rest.sort((a, b) => a.label.localeCompare(b.label, lang));
    return [...(first ? [first] : []), ...rest, { value: OTHER, label: t('crm.country.other') }];
  }, [lang, t]);

  return (
    <div className="crm-country">
      <Select
        aria-label={ariaLabel}
        options={options}
        value={typing ? OTHER : value}
        placeholder={optional ? t('crm.country.none') : undefined}
        onChange={(next) => {
          if (next === OTHER) {
            setTyping(true);
            onChange('');
          } else {
            setTyping(false);
            onChange(next);
          }
        }}
      />
      {typing ? (
        <Input
          id={codeId}
          aria-label={t('crm.country.code')}
          placeholder={t('crm.country.code')}
          dir="ltr"
          maxLength={3}
          value={value}
          onValueChange={(text) => onChange(text.replace(/[^A-Za-z]/g, '').toUpperCase())}
        />
      ) : null}
    </div>
  );
}

/** Search-as-you-type among the agency's persons (name, phone, CIN, passport number). */
export function PersonPicker({ value, onChange, excludeId, autoFocus, 'aria-label': ariaLabel }: { value: Person | null; onChange: (person: Person | null) => void; excludeId?: string; autoFocus?: boolean; 'aria-label'?: string }) {
  const { t } = useI18n();
  return (
    <AsyncSelect<Person>
      value={value}
      onChange={onChange}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      leadingIcon="user"
      placeholder={t('crm.person_picker.placeholder')}
      getKey={(person) => person.id}
      getLabel={personName}
      load={(q, signal) => searchPersons(q, signal).then((list) => list.filter((person) => person.id !== excludeId))}
      renderOption={(person) => (
        <span className="crm-option">
          <PersonNames person={person} />
          <span className="bv-muted crm-option__facts" dir="ltr">
            {[person.phone, person.cin].filter(Boolean).join(' · ')}
          </span>
        </span>
      )}
    />
  );
}

/** The people who look like the one being recorded, each with why and with what the caller offers to do about it. */
export function DuplicateList({ candidates, action }: { candidates: DuplicateCandidate[]; action: (candidate: DuplicateCandidate) => ReactNode }) {
  const { t } = useI18n();
  return (
    <ul className="crm-duplicates">
      {candidates.map((candidate) => (
        <li key={candidate.id} className="crm-duplicates__item">
          <div className="bv-stack bv-stack--sm bv-grow">
            <PersonNames person={candidate} />
            <span className="bv-muted crm-duplicates__facts">
              {candidate.birth_date ? (
                <span>
                  {t('crm.field.birth_date')} : <DateText value={candidate.birth_date} format="short" />
                </span>
              ) : null}
              {candidate.cin ? (
                <span>
                  {t('crm.field.cin')} : <Ltr>{candidate.cin}</Ltr>
                </span>
              ) : null}
              {candidate.phone ? <Ltr>{candidate.phone}</Ltr> : null}
              {candidate.city ? <span>{candidate.city}</span> : null}
            </span>
            <span className="bv-row crm-duplicates__reasons">
              {candidate.reasons.map((reason) => (
                <StatusPill key={reason} tone="warn" icon="warning">
                  {t(`crm.duplicate.reason.${reason}`)}
                </StatusPill>
              ))}
            </span>
          </div>
          <div className="crm-duplicates__action">{action(candidate)}</div>
        </li>
      ))}
    </ul>
  );
}

/** The candidates a 409 `possible_duplicate` or `duplicate` answer carries, or none. */
export function candidatesOf(details: unknown): DuplicateCandidate[] {
  const list = (details as { candidates?: unknown } | null | undefined)?.candidates;
  return Array.isArray(list) ? (list as DuplicateCandidate[]) : [];
}
