// /bookings/new — the guided creation of a sale, for the five kinds an agency sells.
// Steps: what is sold (kind, then departure and tier, or the trip) → customer and travellers → the departure's
// extras or the lines of a free sale → the server's price, the payment plan it proposes, and creation as a quote.
// Addresses read: ?departure_id= ?person_id= ?lead_id= (each prefills the form once).
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BOOKING_KINDS, formatMoney, type BookingKind } from '@voyage/shared';
import {
  Alert,
  AsyncSelect,
  Button,
  Card,
  Checkbox,
  DateInput,
  DateText,
  DescriptionList,
  EmptyState,
  Field,
  FormGrid,
  Icon,
  IconButton,
  Input,
  Money,
  MoneyInput,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Stepper,
  Textarea,
  enumKey,
  formatDate,
  useDebounced,
  useI18n,
  useToast,
  type IconName,
} from '@voyage/ui';
import { isApiError, newIdempotencyKey } from '../../core/api';
import { useAuth } from '../../core/auth';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import './bookings.css';
import { searchDepartures, useCreateBooking, useDeparture, useLead, usePerson, usePricePreview } from './data';
import { fieldErrorsOf, personName, sayError } from './lib';
import { LineFields, draftTotal, emptyLine } from './lines';
import { PreviewPanel } from './new/PreviewPanel';
import { TravellerRows } from './new/TravellerRows';
import {
  EMPTY_SALE,
  ageDay,
  chosenExtras,
  createBody,
  defaultExtraQuantity,
  linesTotal,
  newTraveller,
  previewRequest,
  priceOf,
  stepOfServerField,
  stepsOf,
  validateStep,
  type Problems,
  type SaleDraft,
  type StepId,
  type TravellerDraft,
} from './new/model';
import { ErrorNote, OrganisationPicker, PersonPicker } from './parts';
import { isDepartureSale, type DepartureListItem, type Person, type WritableLineKind } from './types';

const KIND_ICON: Record<BookingKind, IconName> = { umrah: 'umrah', organised_tour: 'trip', alacarte: 'package', umrah_service: 'service', single_service: 'flight' };
const FIRST_LINE_KIND: Record<BookingKind, WritableLineKind> = { umrah: 'extra', organised_tour: 'extra', alacarte: 'hotel', umrah_service: 'visa', single_service: 'flight' };

type DepartureChoice = Pick<DepartureListItem, 'id' | 'kind' | 'code' | 'title' | 'title_ar' | 'departs_on' | 'returns_on' | 'currency'> & { seats_left?: number | null; price_from_minor?: number | null };

let lineSeq = 0;
const nextLineKey = () => `line-${++lineSeq}`;

export default function NewBookingPage() {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const { can, agency, settings } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  usePageTitle(t('bookings.new.title'));

  const wanted = useRef({ departureId: params.get('departure_id'), personId: params.get('person_id'), leadId: params.get('lead_id') }).current;
  const idempotencyKey = useRef(newIdempotencyKey()).current;
  const canPeople = can('crm.read');
  const canDepartures = can('departures.read');
  const canDiscount = can('bookings.discount');
  const canOverrideAge = can('bookings.confirm');
  const agencyCurrency = agency?.default_currency ?? 'MAD';

  const [sale, setSale] = useState<SaleDraft>(() => ({ ...EMPTY_SALE, departureId: canDepartures ? wanted.departureId : null }));
  const [choice, setChoice] = useState<DepartureChoice | null>(null);
  const [step, setStep] = useState<StepId>('sale');
  const [problems, setProblems] = useState<Problems>({});
  const [serverFields, setServerFields] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [kindNote, setKindNote] = useState<string | null>(null);
  const patch = (changes: Partial<SaleDraft>) => setSale((current) => ({ ...current, ...changes }));

  const lead = useLead(wanted.leadId, canPeople);
  const wantedPerson = usePerson(wanted.personId, canPeople);
  const departureQuery = useDeparture(sale.departureId);
  const onDeparture = !!sale.kind && isDepartureSale(sale.kind);
  const departure = onDeparture || sale.kind === null ? departureQuery.data : undefined;
  const currency = onDeparture && departure ? departure.currency : agencyCurrency;
  const create = useCreateBooking();

  // ── prefills from the address, each applied once ──
  const applied = useRef({ person: false, lead: false });
  useEffect(() => {
    const person = wantedPerson.data;
    if (!person || applied.current.person) return;
    applied.current.person = true;
    setSale((current) => (current.customer ? current : { ...current, customer: person }));
  }, [wantedPerson.data]);

  useEffect(() => {
    const found = lead.data;
    if (!found || applied.current.lead) return;
    applied.current.lead = true;
    setSale((current) => {
      const next = { ...current };
      const interest = found.interest_kind as BookingKind | null;
      if (!next.kind && interest && (BOOKING_KINDS as readonly string[]).includes(interest)) next.kind = interest;
      if (!next.departureId && found.departure_id && canDepartures && (!next.kind || isDepartureSale(next.kind))) next.departureId = found.departure_id;
      if (!next.customer && found.person) next.customer = found.person;
      return next;
    });
  }, [lead.data, canDepartures]);

  // When the chosen departure arrives (picked here, or named by the address or a lead): it fixes the kind of sale,
  // fills the picker, and its only tier is chosen without asking.
  const seenDeparture = useRef<string | null>(null);
  useEffect(() => {
    const found = departureQuery.data;
    if (!found || found.id !== sale.departureId || seenDeparture.current === found.id) return;
    seenDeparture.current = found.id;
    setChoice((now) => (now?.id === found.id ? now : found));
    setSale((now) => {
      if (now.departureId !== found.id) return now;
      const only = found.tiers.length === 1 ? (found.tiers[0]?.id ?? '') : '';
      return { ...now, kind: now.kind && !isDepartureSale(now.kind) ? now.kind : found.kind, tierId: found.tiers.some((tier) => tier.id === now.tierId) ? now.tierId : only };
    });
  }, [departureQuery.data, sale.departureId]);

  const steps = stepsOf(sale, departure);
  const stepIndex = Math.max(steps.indexOf(step), 0);
  const current = steps[stepIndex] ?? 'sale';

  // ── the server's live price ──
  const request = useMemo(() => previewRequest(sale, departure), [sale, departure]);
  const debouncedRequest = useDebounced(request, 250);
  const preview = usePricePreview(request === null ? null : debouncedRequest);
  const previewData = request === null ? undefined : preview.data;
  const freeTotal = linesTotal(sale);
  const saleTotal = onDeparture ? (previewData?.total_minor ?? null) : freeTotal;

  // ── changes ──
  const chooseKind = (kind: BookingKind) => {
    setKindNote(null);
    setProblems({});
    setSale((now) => {
      if (now.kind === kind) return now;
      const next: SaleDraft = { ...now, kind };
      if (isDepartureSale(kind)) {
        if (choice && choice.kind !== kind) {
          next.departureId = null;
          next.tierId = '';
          next.extras = {};
        }
        next.lines = [];
      } else {
        next.departureId = null;
        next.tierId = '';
        next.extras = {};
        if (next.lines.length === 0) next.lines = [{ key: nextLineKey(), draft: emptyLine(FIRST_LINE_KIND[kind], agencyCurrency) }];
      }
      return next;
    });
    if (!isDepartureSale(kind) || (choice && choice.kind !== kind)) setChoice(null);
  };

  const chooseDeparture = (picked: DepartureChoice | null) => {
    seenDeparture.current = null;
    setChoice(picked);
    setKindNote(null);
    setSale((now) => {
      const next: SaleDraft = { ...now, departureId: picked?.id ?? null, tierId: '', extras: {}, travellers: now.travellers.map((x) => ({ ...x, tier_id: '' })) };
      if (picked && now.kind !== picked.kind) next.kind = picked.kind;
      return next;
    });
    if (picked && sale.kind && sale.kind !== picked.kind) setKindNote(t('bookings.new.departure_wrong_kind', { kind: t(enumKey('booking_kind', picked.kind)) }));
  };

  const addTraveller = (person: Person | null) => {
    if (!person) return;
    setSale((now) => {
      if (now.travellers.some((x) => x.person.id === person.id)) return now;
      const travellers = [...now.travellers, newTraveller(person, now, departure)];
      return { ...now, travellers, leadId: now.leadId ?? person.id };
    });
    setProblems((now) => {
      const { travellers: _gone, ...rest } = now;
      return rest;
    });
  };

  const changeTraveller = (personId: string, changes: Partial<TravellerDraft>) =>
    setSale((now) => ({ ...now, travellers: now.travellers.map((x) => (x.person.id === personId ? { ...x, ...changes } : x)) }));

  const removeTraveller = (personId: string) =>
    setSale((now) => {
      const travellers = now.travellers.filter((x) => x.person.id !== personId);
      return {
        ...now,
        travellers: travellers.map((x) => (x.mahram_person_id === personId ? { ...x, mahram_person_id: '' } : x)),
        leadId: now.leadId === personId ? (travellers[0]?.person.id ?? null) : now.leadId,
        lines: now.lines.map((line) => (line.draft.traveller === personId ? { ...line, draft: { ...line.draft, traveller: '' } } : line)),
      };
    });

  const chooseCustomer = (person: Person | null) => {
    setSale((now) => {
      const next = { ...now, customer: person };
      // The usual case: the customer travels. They become the first traveller, and can be removed.
      if (person && now.customerKind === 'person' && now.travellers.length === 0 && (!now.kind || isDepartureSale(now.kind))) {
        next.travellers = [newTraveller(person, now, departure)];
        next.leadId = person.id;
      }
      return next;
    });
  };

  // ── moving between steps ──
  const validationOptions = { canOverrideAge, currency, saleTotal };
  const goTo = (target: StepId) => {
    const targetIndex = steps.indexOf(target);
    if (targetIndex <= stepIndex) {
      setProblems({});
      setStep(target);
      return;
    }
    for (let i = stepIndex; i < targetIndex; i += 1) {
      const id = steps[i] as StepId;
      const found = validateStep(id, sale, departure, t, validationOptions);
      if (Object.keys(found).length > 0) {
        setProblems(found);
        setStep(id);
        return;
      }
    }
    setProblems({});
    setStep(target);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const next = steps[stepIndex + 1];
    if (next) {
      goTo(next);
      return;
    }
    for (const id of steps) {
      const found = validateStep(id, sale, departure, t, validationOptions);
      if (Object.keys(found).length > 0) {
        setProblems(found);
        setStep(id);
        return;
      }
    }
    setProblems({});
    setServerFields({});
    setFailure(null);
    const body = createBody(sale, departure, { leadId: lead.data?.id ?? null, canOverrideAge, withCosts: true, currency });
    create.mutate(
      { body, idempotencyKey },
      {
        onSuccess: (file) => {
          toast.success(t('bookings.new.created', { ref: file.ref }));
          navigate(`/bookings/${file.id}`);
        },
        onError: (error) => {
          // No connection: the file waits on this device and is sent when it returns (the offline page lists it).
          if (isApiError(error) && error.code === 'queued_offline') {
            toast.info(t('error.queued_offline'));
            navigate('/offline');
            return;
          }
          const fields = fieldErrorsOf(error);
          const first = Object.keys(fields)[0];
          if (first) {
            setServerFields(fields);
            setStep(stepOfServerField(first, steps));
          } else {
            setFailure(error);
          }
        },
      },
    );
  };

  // ── drawing ──
  const stepItems = steps.map((id) => ({ id, label: t(`bookings.new.step.${id}`) }));
  const isLast = stepIndex === steps.length - 1;
  const chosenTier = departure?.tiers.find((tier) => tier.id === sale.tierId);
  const travellerIds = sale.travellers.map((x) => x.person.id);
  const customerTravels = !!sale.customer && travellerIds.includes(sale.customer.id);
  const lineErrors = (key: string, index: number): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [name, message] of Object.entries(problems)) if (name.startsWith(`lines.${key}.`)) out[name.slice(`lines.${key}.`.length)] = message;
    for (const [name, message] of Object.entries(serverFields)) if (name.startsWith(`lines.${index}.`)) out[name.slice(`lines.${index}.`.length)] = message;
    return out;
  };
  const failureText = (() => {
    if (!failure) return null;
    const text = sayError(failure, t, lang, currency);
    const details = (failure as { details?: { person_id?: string } }).details;
    const who = details?.person_id ? sale.travellers.find((x) => x.person.id === details.person_id) : undefined;
    return who ? t('bookings.new.about_traveller', { name: personName(who.person, lang), text }) : text;
  })();
  const unplaced = Object.entries(serverFields).filter(([name]) => !name.startsWith('lines.') && name !== 'discount.reason' && name !== 'discount.amount_minor' && name !== 'notes' && name !== 'internal_notes');

  return (
    <form onSubmit={submit} noValidate className="bv-stack bv-stack--lg bookings-new">
      <PageHeader title={t('bookings.new.title')} subtitle={t('bookings.new.subtitle')} back={{ to: '/bookings', label: t('bookings.back_to_list') }} />

      {lead.data && <Alert tone="info">{t('bookings.new.from_lead', { name: lead.data.full_name })}</Alert>}

      <nav aria-label={t('bookings.new.steps_label')}>
        <Stepper steps={stepItems} current={current} onStepClick={(id) => goTo(id as StepId)} />
      </nav>

      <div className={onDeparture && current !== 'sale' ? 'bookings-wizard bookings-wizard--aside' : 'bookings-wizard'}>
        <div className="bookings-wizard__main bv-stack bv-stack--lg">
          {failureText && <Alert tone="danger">{failureText}</Alert>}
          {unplaced.length > 0 && (
            <Alert tone="danger" title={t('bookings.new.server_fields')}>
              <ul className="bookings-plainlist">
                {unplaced.map(([name, message]) => (
                  <li key={name}>
                    <span dir="ltr">{name}</span> — {message}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          {current === 'sale' && (
            <>
              <Card title={t('bookings.new.kind_title')}>
                <div role="radiogroup" aria-label={t('bookings.field.kind')} className="bookings-kinds">
                  {BOOKING_KINDS.map((kind) => (
                    <label key={kind} className={sale.kind === kind ? 'bookings-kind bookings-kind--on' : 'bookings-kind'}>
                      <input type="radio" name="bookings-kind" className="bookings-kind__input" checked={sale.kind === kind} onChange={() => chooseKind(kind)} />
                      <Icon name={KIND_ICON[kind]} size={24} />
                      <span className="bookings-kind__text">
                        <span className="bookings-kind__title">{t(enumKey('booking_kind', kind))}</span>
                        <span className="bookings-kind__hint bv-muted">{t(`bookings.kind_hint.${kind}`)}</span>
                      </span>
                    </label>
                  ))}
                </div>
                {problems.kind && (
                  <p role="alert" className="bookings-problem">
                    {problems.kind}
                  </p>
                )}
              </Card>

              {(onDeparture || (sale.kind === null && sale.departureId)) && (
                <Card title={t('bookings.new.departure_title')}>
                  {!canDepartures ? (
                    <Alert tone="warn">{t('bookings.new.departure_forbidden')}</Alert>
                  ) : (
                    <div className="bv-stack">
                      {kindNote && <Alert tone="info">{kindNote}</Alert>}
                      <Field label={t('bookings.field.departure')} required error={problems.departure}>
                        <AsyncSelect<DepartureChoice>
                          value={choice}
                          onChange={chooseDeparture}
                          load={(q, signal) => searchDepartures(q, sale.kind && isDepartureSale(sale.kind) ? sale.kind : undefined, signal)}
                          getKey={(d) => d.id}
                          getLabel={(d) => `${d.code} — ${tripTitle(d)}`}
                          renderOption={(d) => (
                            <span className="bookings-option">
                              <span className="bookings-option__title">
                                <span dir="ltr">{d.code}</span> — {tripTitle(d)}
                              </span>
                              <span className="bookings-option__facts bv-muted">
                                {[
                                  t('bookings.date_range', { from: formatDate(d.departs_on, lang, 'short'), to: formatDate(d.returns_on, lang, 'date') }),
                                  d.seats_left === null || d.seats_left === undefined ? t('bookings.seats_unlimited') : d.seats_left === 0 ? t('bookings.seats_full') : t('bookings.seats_left', { count: d.seats_left }),
                                  typeof d.price_from_minor === 'number' ? t('bookings.from_price', { price: formatMoney(d.price_from_minor, d.currency) }) : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </span>
                          )}
                          placeholder={t('bookings.new.departure_search')}
                          leadingIcon="departure"
                        />
                      </Field>

                      {sale.departureId && departureQuery.isPending && <Skeleton lines={3} />}
                      {sale.departureId && departureQuery.isError && <ErrorNote error={departureQuery.error} />}
                      {departure && (
                        <>
                          {departure.status !== 'open' && <Alert tone="warn">{t('bookings.new.departure_not_open', { status: t(enumKey('departure_status', departure.status)) })}</Alert>}
                          <DescriptionList
                            columns={3}
                            items={[
                              { label: t('common.from'), value: <DateText value={departure.departs_on} format="long" /> },
                              { label: t('common.to'), value: <DateText value={departure.returns_on} format="long" /> },
                              { label: t('bookings.field.destination'), value: departure.destination_label ?? '—' },
                              { label: t('bookings.new.duration'), value: t('bookings.nights', { count: departure.nights }) },
                              {
                                label: t('bookings.new.seats'),
                                value:
                                  departure.summary.seats_left === null
                                    ? t('bookings.seats_unlimited')
                                    : departure.summary.seats_left === 0
                                      ? t('bookings.seats_full')
                                      : t('bookings.seats_left', { count: departure.summary.seats_left }),
                              },
                            ]}
                          />
                          {departure.tiers.length === 0 ? (
                            <Alert tone="danger">{t('bookings.new.no_tiers')}</Alert>
                          ) : (
                            <Field label={t('bookings.field.tier')} required error={problems.tier}>
                              <Select value={sale.tierId} onChange={(tierId) => patch({ tierId })} placeholder={t('common.select')} options={departure.tiers.map((tier) => ({ value: tier.id, label: tier.name }))} />
                            </Field>
                          )}
                          {chosenTier && <TierPrices departure={departure} tierId={chosenTier.id} />}
                        </>
                      )}
                    </div>
                  )}
                </Card>
              )}

              {sale.kind && !onDeparture && (
                <Card title={t('bookings.new.trip_title')} subtitle={t('bookings.new.trip_hint')}>
                  <FormGrid columns={3}>
                    <Field label={t('bookings.field.travel_start')}>
                      <DateInput value={sale.travelStart} onChange={(travelStart) => patch({ travelStart })} />
                    </Field>
                    <Field label={t('bookings.field.travel_end')} error={problems.travel_end ?? serverFields.travel_end}>
                      <DateInput value={sale.travelEnd} onChange={(travelEnd) => patch({ travelEnd })} min={sale.travelStart || undefined} />
                    </Field>
                    <Field label={t('bookings.field.destination')} error={serverFields.destination_label}>
                      <Input value={sale.destination} onValueChange={(destination) => patch({ destination })} placeholder={t('bookings.new.destination_placeholder')} maxLength={200} />
                    </Field>
                  </FormGrid>
                </Card>
              )}
            </>
          )}

          {current === 'people' && (
            <>
              {!canPeople && <Alert tone="warn">{t('bookings.person.no_read_right')}</Alert>}
              <Card title={t('bookings.new.customer_title')} subtitle={t('bookings.new.customer_hint')}>
                <div className="bv-stack">
                  <Field label={t('bookings.new.customer_kind')} group>
                    <Segmented<'person' | 'organisation'>
                      value={sale.customerKind}
                      onChange={(customerKind) => patch({ customerKind })}
                      options={[
                        { value: 'person', label: t('bookings.new.customer_person'), icon: 'user' },
                        { value: 'organisation', label: t('bookings.new.customer_organisation'), icon: 'users' },
                      ]}
                    />
                  </Field>
                  {sale.customerKind === 'organisation' && canPeople && (
                    <Field label={t('bookings.field.organisation')}>
                      <OrganisationPicker value={sale.organisation} onChange={(organisation) => patch({ organisation })} />
                    </Field>
                  )}
                  {canPeople && (
                    <Field label={sale.customerKind === 'organisation' ? t('bookings.new.contact_person') : t('bookings.field.customer')}>
                      <PersonPicker value={sale.customer} onChange={chooseCustomer} aria-label={sale.customerKind === 'organisation' ? t('bookings.new.contact_person') : t('bookings.field.customer')} />
                    </Field>
                  )}
                  {!sale.customer && !(sale.customerKind === 'organisation' && sale.organisation) && <p className="bv-muted">{t('bookings.new.customer_missing')}</p>}
                  {sale.customer && !customerTravels && (
                    <div>
                      <Button variant="secondary" size="sm" icon="user-add" onClick={() => addTraveller(sale.customer)}>
                        {t('bookings.new.add_customer_as_traveller')}
                      </Button>
                    </div>
                  )}
                </div>
              </Card>

              <Card title={t('bookings.new.travellers_title')} subtitle={onDeparture ? t('bookings.new.lead_hint') : t('bookings.new.travellers_hint_free')}>
                <div className="bv-stack">
                  {sale.travellers.length === 0 ? (
                    <EmptyState compact icon="users" title={t('bookings.new.travellers_empty')} description={t('bookings.new.travellers_empty_hint')} />
                  ) : (
                    <TravellerRows
                      travellers={sale.travellers}
                      onChange={changeTraveller}
                      onRemove={removeTraveller}
                      leadId={sale.leadId}
                      onLead={(leadId) => patch({ leadId })}
                      departure={onDeparture ? departure : undefined}
                      fileTierId={sale.tierId}
                      day={ageDay(sale, departure)}
                      askMahram={sale.kind === 'umrah'}
                      problems={problems}
                    />
                  )}
                  {canPeople && (
                    <Field label={t('bookings.new.add_traveller')} error={problems.travellers}>
                      <PersonPicker
                        key={sale.travellers.length}
                        value={null}
                        onChange={addTraveller}
                        excludeIds={travellerIds}
                        placeholder={t('bookings.new.traveller_search')}
                        aria-label={t('bookings.new.add_traveller')}
                        clearable={false}
                      />
                    </Field>
                  )}
                </div>
              </Card>
            </>
          )}

          {current === 'options' && departure && (
            <Card title={t('bookings.new.options_title')} subtitle={t('bookings.new.options_hint')}>
              <ul className="bookings-extras">
                {departure.extras.map((extra) => {
                  const picked = sale.extras[extra.id];
                  const on = !extra.is_optional || !!picked?.on;
                  return (
                    <li key={extra.id} className="bookings-extra">
                      <Checkbox
                        checked={on}
                        disabled={!extra.is_optional}
                        onChange={(checked) => patch({ extras: { ...sale.extras, [extra.id]: { on: checked, quantity: picked?.quantity ?? '' } } })}
                        label={extra.name}
                        description={
                          <>
                            <Money minor={extra.price_minor} currency={departure.currency} /> {t(`bookings.new.extra_per.${extra.per}`)}
                            {!extra.is_optional ? ` · ${t('bookings.new.extra_compulsory')}` : ''}
                          </>
                        }
                      />
                      {on && (
                        <Field label={t('bookings.line.quantity')} hideLabel error={problems[`extras.${extra.id}`]} className="bookings-extra__quantity">
                          <Input
                            value={picked?.quantity ?? ''}
                            onValueChange={(quantity) => patch({ extras: { ...sale.extras, [extra.id]: { on: true, quantity } } })}
                            placeholder={String(defaultExtraQuantity(extra, sale.travellers.length))}
                            aria-label={t('bookings.new.extra_quantity', { name: extra.name })}
                            inputMode="decimal"
                            dir="ltr"
                            className="bv-num"
                          />
                        </Field>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {current === 'lines' && (
            <Card
              title={t('bookings.new.lines_title')}
              subtitle={t('bookings.new.lines_hint')}
              footer={
                <div className="bv-row bv-row--between">
                  <Button variant="secondary" icon="add" onClick={() => patch({ lines: [...sale.lines, { key: nextLineKey(), draft: emptyLine(FIRST_LINE_KIND[sale.kind ?? 'alacarte'], agencyCurrency) }] })}>
                    {t('bookings.new.add_line')}
                  </Button>
                  <span>
                    {t('bookings.field.sale_total')} : <Money minor={freeTotal} currency={agencyCurrency} strong />
                  </span>
                </div>
              }
            >
              <div className="bv-stack bv-stack--lg">
                {problems.lines && (
                  <p role="alert" className="bookings-problem">
                    {problems.lines}
                  </p>
                )}
                {sale.lines.map((line, index) => (
                  <section key={line.key} className="bookings-linecard" aria-label={t('bookings.new.line_n', { n: index + 1 })}>
                    <div className="bv-row bv-row--between">
                      <h3 className="bookings-subtitle">{t('bookings.new.line_n', { n: index + 1 })}</h3>
                      <IconButton icon="delete" variant="ghost" label={t('bookings.new.remove_line', { n: index + 1 })} onClick={() => patch({ lines: sale.lines.filter((x) => x.key !== line.key) })} />
                    </div>
                    <LineFields
                      draft={line.draft}
                      onChange={(draft) => patch({ lines: sale.lines.map((x) => (x.key === line.key ? { ...x, draft } : x)) })}
                      errors={lineErrors(line.key, index)}
                      currency={agencyCurrency}
                      showCosts
                      travellers={sale.travellers.map((x) => ({ id: x.person.id, label: personName(x.person, lang) }))}
                    />
                  </section>
                ))}
              </div>
            </Card>
          )}

          {current === 'review' && (
            <>
              <Card title={t('bookings.new.review_title')}>
                <DescriptionList
                  columns={2}
                  items={[
                    { label: t('bookings.field.kind'), value: sale.kind ? t(enumKey('booking_kind', sale.kind)) : '—' },
                    { label: t('bookings.field.departure'), value: departure ? `${departure.code} — ${tripTitle(departure)}` : '—', hidden: !onDeparture },
                    { label: t('bookings.field.tier'), value: chosenTier?.name ?? '—', hidden: !onDeparture },
                    { label: t('bookings.field.travel_start'), value: sale.travelStart ? <DateText value={sale.travelStart} /> : '—', hidden: onDeparture },
                    { label: t('bookings.field.travel_end'), value: sale.travelEnd ? <DateText value={sale.travelEnd} /> : '—', hidden: onDeparture },
                    { label: t('bookings.field.destination'), value: sale.destination.trim() || '—', hidden: onDeparture },
                    {
                      label: t('bookings.field.customer'),
                      value: [sale.customerKind === 'organisation' ? sale.organisation?.name : null, sale.customer ? personName(sale.customer, lang) : null].filter(Boolean).join(' — ') || '—',
                    },
                    { label: t('bookings.field.travellers'), value: sale.travellers.length > 0 ? sale.travellers.map((x) => personName(x.person, lang)).join(', ') : '—', wide: true },
                  ]}
                />
              </Card>

              {!onDeparture && (
                <Card title={t('bookings.new.lines_title')}>
                  <div className="bv-stack">
                    <ul className="bookings-preview__rows">
                      {sale.lines.map((line) => (
                        <li key={line.key} className="bookings-preview__row">
                          <span className="bookings-preview__what">
                            <span className="bookings-preview__name">{line.draft.label}</span>
                            <span className="bv-muted">
                              {t(enumKey('booking_line_kind', line.draft.kind))} · <span dir="ltr">{line.draft.quantity} ×</span>
                            </span>
                          </span>
                          <Money minor={draftTotal(line.draft)} currency={agencyCurrency} />
                        </li>
                      ))}
                    </ul>
                    <dl className="bookings-totals">
                      <div className="bookings-totals__row bookings-totals__row--strong">
                        <dt>{t('common.total')}</dt>
                        <dd>
                          <Money minor={freeTotal} currency={agencyCurrency} strong />
                        </dd>
                      </div>
                      {(sale.discountMinor ?? 0) > 0 && (
                        <div className="bookings-totals__row bookings-totals__row--strong">
                          <dt>{t('bookings.new.total_after_discount')}</dt>
                          <dd>
                            <Money minor={freeTotal - (sale.discountMinor ?? 0)} currency={agencyCurrency} strong />
                          </dd>
                        </div>
                      )}
                    </dl>
                    <p className="bv-muted">{t('bookings.new.plan_at_confirmation', { percent: settings.deposit_percent, days: settings.balance_due_days_before })}</p>
                  </div>
                </Card>
              )}

              {canDiscount && (
                <Card title={t('bookings.new.discount_title')}>
                  <FormGrid columns={2}>
                    <Field label={t('bookings.field.discount')} error={problems['discount.amount_minor'] ?? serverFields['discount.amount_minor']}>
                      <MoneyInput value={sale.discountMinor} onChange={(discountMinor) => patch({ discountMinor })} currency={currency} />
                    </Field>
                    <Field label={t('bookings.field.discount_reason')} required={(sale.discountMinor ?? 0) > 0} error={problems['discount.reason'] ?? serverFields['discount.reason']}>
                      <Input value={sale.discountReason} onValueChange={(discountReason) => patch({ discountReason })} maxLength={500} />
                    </Field>
                  </FormGrid>
                </Card>
              )}

              <Card title={t('bookings.new.notes_title')}>
                <FormGrid columns={2}>
                  <Field label={t('bookings.field.notes')} hint={t('bookings.field.notes_hint')} error={serverFields.notes}>
                    <Textarea value={sale.notes} onValueChange={(notes) => patch({ notes })} rows={3} />
                  </Field>
                  <Field label={t('bookings.field.internal_notes')} hint={t('bookings.field.internal_notes_hint')} error={serverFields.internal_notes}>
                    <Textarea value={sale.internalNotes} onValueChange={(internalNotes) => patch({ internalNotes })} rows={3} />
                  </Field>
                </FormGrid>
              </Card>
            </>
          )}

          {Object.keys(problems).length > 0 && (
            <p role="alert" className="bookings-problem">
              {t('bookings.new.fix_step')}
            </p>
          )}

          <div className="bv-row bv-row--between bookings-wizard__nav">
            {stepIndex > 0 ? (
              <Button variant="secondary" icon="arrow-start" onClick={() => goTo(steps[stepIndex - 1] as StepId)} disabled={create.isPending}>
                {t('common.previous')}
              </Button>
            ) : (
              <span />
            )}
            <Button variant="primary" type="submit" loading={create.isPending} icon={isLast ? 'check' : undefined} trailingIcon={isLast ? undefined : 'chevron-end'}>
              {isLast ? t('bookings.new.create') : t('common.continue')}
            </Button>
          </div>
        </div>

        {onDeparture && current !== 'sale' && (
          <aside className="bookings-wizard__aside">
            <PreviewPanel
              ready={request !== null}
              preview={previewData}
              loading={preview.isPending}
              updating={preview.isFetching || request !== debouncedRequest}
              error={request !== null && preview.isError ? preview.error : null}
              travellers={sale.travellers}
              discountMinor={sale.discountMinor ?? 0}
            />
          </aside>
        )}
      </div>
    </form>
  );
}

/** What the chosen tier costs, by passenger type and room type: the grid the server prices travellers from. */
function TierPrices({ departure, tierId }: { departure: NonNullable<ReturnType<typeof useDeparture>['data']>; tierId: string }) {
  const { t } = useI18n();
  const rows = departure.prices.filter((p) => p.tier_id === tierId).sort((a, b) => a.pax_type.localeCompare(b.pax_type) || a.occupancy - b.occupancy);
  return (
    <div className="bv-stack bv-stack--sm">
      <h3 className="bookings-subtitle">{t('bookings.new.prices_title')}</h3>
      {rows.length === 0 ? (
        <p className="bv-muted">{t('bookings.new.prices_none')}</p>
      ) : (
        <ul className="bookings-prices">
          {rows.map((row) => (
            <li key={`${row.pax_type}-${row.occupancy}`} className="bookings-prices__item">
              <span className="bv-muted">
                {t(enumKey('pax_type', row.pax_type))}
                {row.occupancy > 0 ? ` · ${t(enumKey('occupancy', row.occupancy))}` : ''}
              </span>
              <Money minor={priceOf(departure, tierId, row.occupancy, row.pax_type)} currency={departure.currency} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
