// The travellers of a file: who travels, in which seat (type, room type paid, tier, share group), with which passport
// and at what price — and what may be done to each: edit, override the price, replace by someone else, cancel.
import { useState } from 'react';
import { formatMoney, type PaxType } from '@voyage/shared';
import { Button, Card, Checkbox, DateText, EmptyState, Field, FormGrid, Input, Menu, Money, MoneyInput, Select, StatusPill, Table, Textarea, enumKey, useI18n, type Column } from '@voyage/ui';
import { ApiError } from '../../../core/api';
import { useAuth } from '../../../core/auth';
import { fileApi, useDeparture, type TravellerPatch } from '../data';
import { SHARE_GROUPS, fileRules, hasBed, personName, trimOrNull } from '../lib';
import { paxTypeOptions, priceOf } from '../new/model';
import { PersonPicker } from '../parts';
import type { BookingFile, DepartureDetail, FileTraveller, Person, TravellerInput } from '../types';
import { FeeProposalNote } from './StatusActions';
import { ActionDialog, useFileWriter } from './writer';

type Dialog = { kind: 'add' } | { kind: 'edit' | 'price' | 'cancel' | 'replace'; traveller: FileTraveller };

export function TravellersPanel() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const { file, busy } = useFileWriter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rules = fileRules(file);
  const mayWrite = rules.open && can('bookings.write');
  const mayPrice = rules.open && file.is_departure_sale && can('bookings.discount');
  const mayCancel = rules.open && can('bookings.cancel');
  // The departure's tiers and price grid make the seat form richer; the file is complete without them.
  const departure = useDeparture(file.departure_id && can('departures.read') ? file.departure_id : null).data;

  const columns: Column<FileTraveller>[] = [
    {
      key: 'name',
      header: t('bookings.field.traveller'),
      primary: true,
      render: (row) => (
        <span className="bookings-cellstack">
          <span className="bookings-cellstack__main">
            {personName(row.person, lang)}{' '}
            {row.is_lead && (
              <StatusPill tone="info" icon="user">
                {t('bookings.field.lead')}
              </StatusPill>
            )}{' '}
            {row.status === 'cancelled' && (
              <StatusPill tone="danger" icon="close">
                {t('bookings.file.traveller.cancelled')}
              </StatusPill>
            )}
          </span>
          <span className="bv-muted">{[row.person.cin ? t('bookings.person.cin', { cin: row.person.cin }) : null, row.person.phone].filter(Boolean).join(' · ')}</span>
        </span>
      ),
    },
    {
      key: 'type',
      header: t('bookings.field.pax_type'),
      render: (row) => (
        <span className="bookings-cellstack">
          <span>{t(enumKey('pax_type', row.pax_type))}</span>
          {row.age_at_departure !== null && <span className="bv-muted">{t('bookings.years', { count: row.age_at_departure })}</span>}
        </span>
      ),
    },
    {
      key: 'room',
      header: t('bookings.file.traveller.seat'),
      hideOnNarrow: !file.is_departure_sale,
      render: (row) =>
        file.is_departure_sale ? (
          <span className="bookings-cellstack">
            <span>{[row.occupancy > 0 ? t(enumKey('occupancy', row.occupancy)) : t(enumKey('occupancy', 0)), row.tier_name].filter(Boolean).join(' · ')}</span>
            {row.share_group && <span className="bv-muted">{t('bookings.field.share_option', { group: row.share_group })}</span>}
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'passport',
      header: t('bookings.file.traveller.passport'),
      render: (row) =>
        row.passport?.number ? (
          <span className="bookings-cellstack">
            <span dir="ltr" className="bv-nowrap">
              {row.passport.number}
            </span>
            {row.passport.expires_on && (
              <span className="bv-muted">
                {t('bookings.file.traveller.expires')} <DateText value={row.passport.expires_on} />
              </span>
            )}
          </span>
        ) : (
          <StatusPill tone="warn" icon="warning">
            {t('bookings.file.traveller.no_passport')}
          </StatusPill>
        ),
    },
    {
      key: 'price',
      header: t('common.price'),
      numeric: true,
      render: (row) =>
        row.status === 'cancelled' ? (
          <span className="bookings-cellstack bookings-cellstack--end">
            <span className="bv-muted">{t('bookings.file.traveller.fee_kept')}</span>
            <Money minor={row.cancel_fee_minor} currency={file.currency} />
          </span>
        ) : file.is_departure_sale ? (
          <Money minor={row.price_minor} currency={file.currency} />
        ) : (
          '—'
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) =>
        row.status === 'active' && (mayWrite || mayPrice || mayCancel) ? (
          <Menu
            label={t('bookings.file.traveller.actions', { name: personName(row.person, lang) })}
            disabled={busy}
            items={[
              { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setDialog({ kind: 'edit', traveller: row }), hidden: !mayWrite },
              { id: 'price', label: t('bookings.file.traveller.set_price'), icon: 'tag', onSelect: () => setDialog({ kind: 'price', traveller: row }), hidden: !mayPrice },
              { id: 'replace', label: t('bookings.file.traveller.replace'), icon: 'swap', onSelect: () => setDialog({ kind: 'replace', traveller: row }), hidden: !mayWrite },
              { id: 'cancel', label: t('bookings.file.traveller.cancel'), icon: 'close', tone: 'danger', onSelect: () => setDialog({ kind: 'cancel', traveller: row }), hidden: !mayCancel },
            ]}
          />
        ) : null,
    },
  ];

  return (
    <Card
      title={t('bookings.field.travellers')}
      subtitle={t('bookings.pax_count', { count: file.travellers.filter((x) => x.status === 'active').length })}
      padding="none"
      actions={
        mayWrite ? (
          <Button variant="secondary" size="sm" icon="user-add" onClick={() => setDialog({ kind: 'add' })} disabled={busy}>
            {t('bookings.new.add_traveller')}
          </Button>
        ) : undefined
      }
    >
      <Table
        columns={columns}
        rows={file.travellers}
        rowKey={(row) => row.id}
        caption={t('bookings.field.travellers')}
        empty={<EmptyState compact icon="users" title={t('bookings.new.travellers_empty')} description={mayWrite ? t('bookings.new.travellers_empty_hint') : undefined} />}
      />
      {dialog?.kind === 'add' && <SeatDialog departure={departure} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <SeatDialog traveller={dialog.traveller} departure={departure} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'price' && <PriceDialog traveller={dialog.traveller} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cancel' && <CancelTravellerDialog traveller={dialog.traveller} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'replace' && <ReplaceDialog traveller={dialog.traveller} onClose={() => setDialog(null)} />}
    </Card>
  );
}

const OCCUPANCIES = [1, 2, 3, 4, 5, 6];

function isAgeRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'pax_type_age';
}

function shareGroups(file: BookingFile): string[] {
  const groups: string[] = [...SHARE_GROUPS];
  for (const traveller of file.travellers) if (traveller.share_group && !groups.includes(traveller.share_group)) groups.push(traveller.share_group);
  return groups;
}

/** Adds a traveller to the file, or changes the seat of one already on it. */
function SeatDialog({ traveller, departure, onClose }: { traveller?: FileTraveller; departure: DepartureDetail | undefined; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const { file, busy, run } = useFileWriter();
  const onDeparture = file.is_departure_sale;
  const [person, setPerson] = useState<Person | null>(traveller?.person ?? null);
  const [paxType, setPaxType] = useState<PaxType>(traveller?.pax_type ?? 'adult');
  const [occupancy, setOccupancy] = useState<number>(traveller && traveller.occupancy > 0 ? traveller.occupancy : 2);
  const [tierId, setTierId] = useState<string>(traveller?.tier_id && traveller.tier_id !== file.tier_id ? traveller.tier_id : '');
  const [shareGroup, setShareGroup] = useState(traveller?.share_group ?? '');
  const [mahram, setMahram] = useState(traveller?.mahram_person_id ?? '');
  const [lead, setLead] = useState(traveller?.is_lead ?? false);
  const [notes, setNotes] = useState(traveller?.notes ?? '');
  const [override, setOverride] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);

  const others = file.travellers.filter((x) => x.status === 'active' && x.id !== traveller?.id);
  const activeIds = file.travellers.filter((x) => x.status === 'active').map((x) => x.person_id);
  const effectiveTier = tierId || file.tier_id || '';
  const askOverride = isAgeRefusal(error) && can('bookings.confirm');
  const isWoman = person?.sex === 'F' || person?.civility === 'MME' || person?.civility === 'MLLE';

  const send = async () => {
    const found: Record<string, string> = {};
    if (!person) found.person = t('common.field.required');
    if (askOverride && override.trim().length < 3) found.override = t('bookings.new.age_override_required');
    setProblems(found);
    if (Object.keys(found).length > 0 || !person) return;

    const seat: TravellerPatch = { pax_type: paxType, notes: trimOrNull(notes) };
    if (onDeparture) {
      seat.occupancy = hasBed(paxType) ? occupancy : 0;
      if (departure && departure.tiers.length > 1) seat.tier_id = tierId || null;
      seat.share_group = shareGroup || null;
      seat.mahram_person_id = mahram || null;
    }
    if (lead && !traveller?.is_lead) seat.is_lead = true;
    if (askOverride) seat.age_override_reason = override.trim();

    const result = traveller
      ? await run((version) => fileApi.editTraveller(file.id, version, traveller.id, seat), t('bookings.file.done.traveller_edited', { name: personName(person, lang) }))
      : await run((version) => fileApi.addTraveller(file.id, version, { person_id: person.id, ...seat } as TravellerInput), t('bookings.file.done.traveller_added', { name: personName(person, lang) }));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={traveller ? t('bookings.file.traveller.edit_title', { name: personName(traveller.person, lang) }) : t('bookings.new.add_traveller')}
      confirmLabel={traveller ? t('common.save') : t('common.add')}
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="lg"
    >
      {!traveller &&
        (can('crm.read') ? (
          <Field label={t('bookings.field.traveller')} required error={problems.person}>
            <PersonPicker value={person} onChange={setPerson} excludeIds={activeIds} aria-label={t('bookings.field.traveller')} autoFocus />
          </Field>
        ) : (
          <p className="bookings-problem">{t('bookings.person.no_read_right')}</p>
        ))}
      <FormGrid columns={2}>
        <Field label={t('bookings.field.pax_type')}>
          <Select<PaxType> value={paxType} onChange={(value) => value && setPaxType(value)} options={paxTypeOptions(t)} />
        </Field>
        {onDeparture && hasBed(paxType) && (
          <Field label={t('bookings.field.occupancy')}>
            <Select
              value={String(occupancy)}
              onChange={(value) => value && setOccupancy(Number(value))}
              options={OCCUPANCIES.map((beds) => {
                const label = t(enumKey('occupancy', beds));
                if (!departure) return { value: String(beds), label };
                const price = priceOf(departure, effectiveTier, beds, paxType);
                return { value: String(beds), label: price === null ? t('bookings.new.occupancy_not_sold', { label }) : t('bookings.new.occupancy_price', { label, price: formatMoney(price, file.currency) }) };
              })}
            />
          </Field>
        )}
        {onDeparture && departure && departure.tiers.length > 1 && (
          <Field label={t('bookings.field.tier')}>
            <Select
              value={tierId}
              onChange={setTierId}
              placeholder={t('bookings.new.tier_of_file', { name: file.tier?.name ?? '—' })}
              options={departure.tiers.filter((tier) => tier.id !== file.tier_id).map((tier) => ({ value: tier.id, label: tier.name }))}
            />
          </Field>
        )}
        {onDeparture && (
          <Field label={t('bookings.field.share_group')} hint={t('bookings.field.share_group_hint')}>
            <Select value={shareGroup} onChange={setShareGroup} placeholder={t('bookings.field.share_none')} options={shareGroups(file).map((group) => ({ value: group, label: t('bookings.field.share_option', { group }) }))} />
          </Field>
        )}
        {onDeparture && file.kind === 'umrah' && (isWoman || mahram !== '') && others.length > 0 && (
          <Field label={t('bookings.field.mahram')}>
            <Select
              value={others.some((x) => x.person_id === mahram) ? mahram : ''}
              onChange={setMahram}
              placeholder={t('bookings.field.mahram_none')}
              options={others.map((x) => ({ value: x.person_id, label: personName(x.person, lang) }))}
            />
          </Field>
        )}
      </FormGrid>
      <Checkbox checked={lead} onChange={setLead} disabled={traveller?.is_lead} label={t('bookings.field.lead')} description={t('bookings.new.lead_hint')} />
      <Field label={t('bookings.file.traveller.notes')}>
        <Textarea value={notes} onValueChange={setNotes} rows={2} maxLength={1000} />
      </Field>
      {askOverride && (
        <Field label={t('bookings.field.age_override_reason')} required hint={t('bookings.new.age_override_hint')} error={problems.override}>
          <Input value={override} onValueChange={setOverride} maxLength={300} />
        </Field>
      )}
    </ActionDialog>
  );
}

function PriceDialog({ traveller, onClose }: { traveller: FileTraveller; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { file, busy, run } = useFileWriter();
  const [price, setPrice] = useState<number | null>(traveller.price_minor);
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const name = personName(traveller.person, lang);

  const send = async () => {
    const found: Record<string, string> = {};
    if (price === null) found.price = t('common.field.invalid_amount');
    if (reason.trim().length < 3) found.reason = t('bookings.field.too_short', { min: 3 });
    setProblems(found);
    if (Object.keys(found).length > 0 || price === null) return;
    const result = await run((version) => fileApi.priceTraveller(file.id, version, traveller.id, { price_minor: price, reason: reason.trim() }), t('bookings.file.done.traveller_priced', { name }));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={t('bookings.file.traveller.price_title', { name })}
      description={t('bookings.file.traveller.price_text', { price: formatMoney(traveller.price_minor, file.currency) })}
      confirmLabel={t('bookings.file.traveller.set_price')}
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      <Field label={t('bookings.file.traveller.new_price')} required error={problems.price}>
        <MoneyInput value={price} onChange={setPrice} currency={file.currency} data-autofocus />
      </Field>
      <Field label={t('bookings.field.reason')} required error={problems.reason}>
        <Input value={reason} onValueChange={setReason} maxLength={500} />
      </Field>
    </ActionDialog>
  );
}

function CancelTravellerDialog({ traveller, onClose }: { traveller: FileTraveller; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { file, busy, run } = useFileWriter();
  const proposal = traveller.cancellation;
  const withFee = !!proposal && proposal.max_fee_minor > 0;
  const [reason, setReason] = useState('');
  const [fee, setFee] = useState<number | null>(proposal?.fee_minor ?? 0);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const name = personName(traveller.person, lang);

  const send = async () => {
    const found: Record<string, string> = {};
    if (reason.trim().length < 3) found.reason = t('bookings.field.too_short', { min: 3 });
    if (withFee && fee === null) found.fee = t('common.field.invalid_amount');
    if (withFee && proposal && fee !== null && fee > proposal.max_fee_minor) found.fee = t('error.fee_too_high', { max_fee_minor: formatMoney(proposal.max_fee_minor, file.currency) });
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const body = withFee ? { reason: reason.trim(), fee_minor: fee ?? 0 } : { reason: reason.trim() };
    const result = await run((version) => fileApi.cancelTraveller(file.id, version, traveller.id, body), t('bookings.file.done.traveller_cancelled', { name }));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={t('bookings.file.traveller.cancel_title', { name })}
      description={t('bookings.file.traveller.cancel_text')}
      confirmLabel={t('bookings.file.traveller.cancel')}
      confirmIcon="close"
      tone="danger"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      {proposal && <FeeProposalNote proposal={proposal} currency={file.currency} />}
      {withFee && (
        <Field label={t('bookings.file.cancel.fee')} required error={problems.fee} hint={t('bookings.file.cancel.fee_hint')}>
          <MoneyInput value={fee} onChange={setFee} currency={file.currency} />
        </Field>
      )}
      <Field label={t('bookings.file.cancel.reason')} required error={problems.reason}>
        <Textarea value={reason} onValueChange={setReason} rows={3} maxLength={500} data-autofocus />
      </Field>
    </ActionDialog>
  );
}

function ReplaceDialog({ traveller, onClose }: { traveller: FileTraveller; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const { file, busy, run } = useFileWriter();
  const [person, setPerson] = useState<Person | null>(null);
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const name = personName(traveller.person, lang);
  const askOverride = isAgeRefusal(error) && can('bookings.confirm');

  const send = async () => {
    const found: Record<string, string> = {};
    if (!person) found.person = t('common.field.required');
    if (askOverride && override.trim().length < 3) found.override = t('bookings.new.age_override_required');
    setProblems(found);
    if (Object.keys(found).length > 0 || !person) return;
    const body: { person_id: string; reason?: string; age_override_reason?: string } = { person_id: person.id };
    const why = trimOrNull(reason);
    if (why) body.reason = why;
    if (askOverride) body.age_override_reason = override.trim();
    const result = await run((version) => fileApi.replaceTraveller(file.id, version, traveller.id, body), t('bookings.file.done.traveller_replaced', { name, by: personName(person, lang) }));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={t('bookings.file.traveller.replace_title', { name })}
      description={t('bookings.file.traveller.replace_text')}
      confirmLabel={t('bookings.file.traveller.replace')}
      confirmIcon="swap"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      {can('crm.read') ? (
        <Field label={t('bookings.file.traveller.replaced_by')} required error={problems.person}>
          <PersonPicker value={person} onChange={setPerson} excludeIds={file.travellers.filter((x) => x.status === 'active').map((x) => x.person_id)} aria-label={t('bookings.file.traveller.replaced_by')} autoFocus />
        </Field>
      ) : (
        <p className="bookings-problem">{t('bookings.person.no_read_right')}</p>
      )}
      <Field label={t('bookings.field.reason')}>
        <Input value={reason} onValueChange={setReason} maxLength={500} />
      </Field>
      {askOverride && (
        <Field label={t('bookings.field.age_override_reason')} required hint={t('bookings.new.age_override_hint')} error={problems.override}>
          <Input value={override} onValueChange={setOverride} maxLength={300} />
        </Field>
      )}
    </ActionDialog>
  );
}
