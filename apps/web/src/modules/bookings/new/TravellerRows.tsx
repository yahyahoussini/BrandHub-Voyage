// The travellers of a sale being composed: one block each, with what the server models for a seat —
// passenger type, the room type paid, the tier when it differs from the file's, who shares with whom, the mahram.
import { formatMoney, type PaxType } from '@voyage/shared';
import { Alert, Field, FormGrid, IconButton, Input, Select, enumKey, useI18n } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { SHARE_GROUPS, ageOn, hasBed, personName } from '../lib';
import type { DepartureDetail } from '../types';
import { ageMismatch, paxTypeOptions, priceOf, type Problems, type TravellerDraft } from './model';

export interface TravellerRowsProps {
  travellers: ReadonlyArray<TravellerDraft>;
  onChange: (personId: string, patch: Partial<TravellerDraft>) => void;
  onRemove: (personId: string) => void;
  leadId: string | null;
  onLead: (personId: string) => void;
  /** The departure being sold; undefined for a sale without departure, where a traveller is only a name and a type. */
  departure: DepartureDetail | undefined;
  fileTierId: string;
  /** The day ages are counted on. */
  day: string | null;
  /** Umrah sales ask who accompanies a woman travelling. */
  askMahram: boolean;
  problems: Problems;
}

const OCCUPANCIES = [1, 2, 3, 4, 5, 6];

export function TravellerRows({ travellers, onChange, onRemove, leadId, onLead, departure, fileTierId, day, askMahram, problems }: TravellerRowsProps) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const canOverrideAge = can('bookings.confirm');
  const paxTypes = paxTypeOptions(t);
  const fileTier = departure?.tiers.find((tier) => tier.id === fileTierId);

  return (
    <ol className="bookings-travellers">
      {travellers.map((traveller, index) => {
        const { person } = traveller;
        const name = personName(person, lang);
        const age = ageOn(person.birth_date, day);
        const mismatch = departure ? ageMismatch(traveller, day) : null;
        const tierId = traveller.tier_id || fileTierId;
        const facts = [age !== null ? t('bookings.new.age_at_departure', { age: t('bookings.years', { count: age }) }) : null, person.cin ? t('bookings.person.cin', { cin: person.cin }) : null, person.phone]
          .filter(Boolean)
          .join(' · ');
        const others = travellers.filter((x) => x.person.id !== person.id);
        const isWoman = person.sex === 'F' || person.civility === 'MME' || person.civility === 'MLLE';
        const problem = problems[`travellers.${person.id}.age`];

        return (
          <li key={person.id} className="bookings-traveller">
            <div className="bookings-traveller__head">
              <span className="bookings-traveller__index" aria-hidden="true">
                {index + 1}
              </span>
              <span className="bookings-traveller__who">
                <span className="bookings-traveller__name">{name}</span>
                {facts && <span className="bv-muted">{facts}</span>}
              </span>
              <label className="bookings-lead">
                <input type="radio" name="bookings-lead" checked={leadId === person.id} onChange={() => onLead(person.id)} />
                <span>{t('bookings.field.lead')}</span>
              </label>
              <IconButton icon="delete" variant="ghost" label={t('bookings.new.remove_traveller', { name })} onClick={() => onRemove(person.id)} />
            </div>

            <FormGrid columns={departure ? 3 : 2}>
              <Field label={t('bookings.field.pax_type')}>
                <Select<PaxType>
                  value={traveller.pax_type}
                  onChange={(paxType) => {
                    if (!paxType) return;
                    onChange(person.id, { pax_type: paxType, occupancy: hasBed(paxType) ? traveller.occupancy || 2 : 0 });
                  }}
                  options={paxTypes}
                />
              </Field>
              {departure && hasBed(traveller.pax_type) && (
                <Field label={t('bookings.field.occupancy')}>
                  <Select
                    value={String(traveller.occupancy)}
                    onChange={(value) => value && onChange(person.id, { occupancy: Number(value) })}
                    options={OCCUPANCIES.map((beds) => {
                      const label = t(enumKey('occupancy', beds));
                      const price = priceOf(departure, tierId, beds, traveller.pax_type);
                      return {
                        value: String(beds),
                        label: price === null ? t('bookings.new.occupancy_not_sold', { label }) : t('bookings.new.occupancy_price', { label, price: formatMoney(price, departure.currency) }),
                      };
                    })}
                  />
                </Field>
              )}
              {departure && departure.tiers.length > 1 && (
                <Field label={t('bookings.field.tier')}>
                  <Select
                    value={traveller.tier_id}
                    onChange={(value) => onChange(person.id, { tier_id: value })}
                    placeholder={t('bookings.new.tier_of_file', { name: fileTier?.name ?? '—' })}
                    options={departure.tiers.filter((tier) => tier.id !== fileTierId).map((tier) => ({ value: tier.id, label: tier.name }))}
                  />
                </Field>
              )}
              {departure && (
                <Field label={t('bookings.field.share_group')} hint={index === 0 ? t('bookings.field.share_group_hint') : undefined}>
                  <Select
                    value={traveller.share_group}
                    onChange={(value) => onChange(person.id, { share_group: value })}
                    placeholder={t('bookings.field.share_none')}
                    options={SHARE_GROUPS.map((group) => ({ value: group, label: t('bookings.field.share_option', { group }) }))}
                  />
                </Field>
              )}
              {departure && askMahram && isWoman && others.length > 0 && (
                <Field label={t('bookings.field.mahram')}>
                  <Select
                    value={others.some((x) => x.person.id === traveller.mahram_person_id) ? traveller.mahram_person_id : ''}
                    onChange={(value) => onChange(person.id, { mahram_person_id: value })}
                    placeholder={t('bookings.field.mahram_none')}
                    options={others.map((x) => ({ value: x.person.id, label: personName(x.person, lang) }))}
                  />
                </Field>
              )}
            </FormGrid>

            {mismatch && (
              <Alert tone="warn">
                <div className="bv-stack bv-stack--sm">
                  <p>
                    {t('bookings.new.age_mismatch', {
                      name,
                      age: mismatch.age,
                      expected: t(`bookings.age_band.${mismatch.expected}`),
                      pax_type: t(enumKey('pax_type', traveller.pax_type)),
                    })}{' '}
                    {t(canOverrideAge ? 'bookings.new.age_override_hint' : 'bookings.new.age_mismatch_fix')}
                  </p>
                  {canOverrideAge && (
                    <Field label={t('bookings.field.age_override_reason')} error={problem}>
                      <Input value={traveller.age_override_reason} onValueChange={(value) => onChange(person.id, { age_override_reason: value })} maxLength={300} />
                    </Field>
                  )}
                  {!canOverrideAge && problem && (
                    <p role="alert" className="bookings-problem">
                      {problem}
                    </p>
                  )}
                </div>
              </Alert>
            )}
            {departure && age === null && <p className="bv-muted">{t('bookings.new.age_unknown')}</p>}
          </li>
        );
      })}
    </ol>
  );
}
