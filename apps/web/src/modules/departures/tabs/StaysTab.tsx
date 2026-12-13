// Stays: the hotels of the trip, in order, each for one tier or for every traveller. The strip at the top shows, tier
// by tier, which nights have a hotel and which have none yet: a gap between Médine and La Mecque is seen at once.
import { useState, type FormEvent } from 'react';
import { MEAL_PLANS, type MealPlan } from '@voyage/shared';
import { Alert, AsyncSelect, Badge, Button, Card, DateInput, DateText, EmptyState, Field, FormGrid, IconButton, Input, Modal, Select, StatusPill, Textarea, enumKey, formatNumber, useToast, type Lang } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { loadHotels, useReorderStays, useStays, type DepartureDetail, type HotelOption, type Stay, type StayInput } from '../data';
import { dayDiff, fieldErrorsOf, nightSegments, useSay } from '../lib';
import { RemovePart } from './RemovePart';

/** "350 m" or "1,2 km": how far the hotel is from the Haram (or from the centre, for another city). */
export function distanceText(metres: number, lang: Lang): string {
  return metres < 1000 ? `${formatNumber(metres, lang)} m` : `${formatNumber(metres / 1000, lang, { maximumFractionDigits: 1 })} km`;
}

const stayLabel = (stay: Pick<Stay, 'city' | 'hotel_name'>): string => (stay.hotel_name ? `${stay.hotel_name} · ${stay.city}` : stay.city);

// ── Which nights are covered ──
function Coverage({ departure }: { departure: DepartureDetail }) {
  const { t } = useI18n();
  // Without tiers there is one line for everybody; with tiers, one line each (a stay without tier counts for all).
  const rows: { id: string | null; label: string }[] = departure.tiers.length > 0 ? departure.tiers.map((tier) => ({ id: tier.id, label: `${tier.code} · ${tier.name}` })) : [{ id: null, label: t('departures.stays.everyone') }];

  return (
    <Card title={t('departures.stays.coverage')} subtitle={t('departures.stays.coverage_hint', { count: departure.nights })}>
      <div className="departures-coverage">
        {rows.map((row) => {
          const segments = nightSegments(departure.departs_on, departure.returns_on, departure.stays, row.id);
          const missing = segments.filter((segment) => segment.stay === null).reduce((sum, segment) => sum + segment.nights, 0);
          return (
            <div className="departures-coverage__row" key={row.id ?? 'all'}>
              <div className="bv-stack bv-stack--sm">
                <span className="departures-coverage__tier">{row.label}</span>
                {missing === 0 ? (
                  <StatusPill tone="ok" icon="check">
                    {t('departures.stays.covered')}
                  </StatusPill>
                ) : (
                  <StatusPill tone="warn" icon="warning">
                    {t('departures.stays.nights_missing', { count: missing })}
                  </StatusPill>
                )}
              </div>
              <ol className="departures-nights" aria-label={t('departures.stays.nights_of', { tier: row.label })}>
                {segments.map((segment) => (
                  <li key={segment.from} className={segment.stay ? 'departures-nights__seg' : 'departures-nights__seg departures-nights__seg--gap'} style={{ flexGrow: segment.nights }}>
                    <span className="departures-nights__label">{segment.stay ? stayLabel(segment.stay) : t('departures.stays.no_hotel')}</span>
                    <span className="departures-nights__count">
                      {t('departures.nights', { count: segment.nights })} · <DateText value={segment.from} format="short" />
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ── Add or change one stay ──
function StayDialog({ departure, stay, onClose }: { departure: DepartureDetail; stay: Stay | null; onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const { save } = useStays(departure.id);
  // A new stay starts where the last one ends: stays are usually typed in the order of the trip.
  const lastOut = departure.stays.reduce((latest, other) => (other.check_out > latest ? other.check_out : latest), departure.departs_on);
  const [tierId, setTierId] = useState(stay?.tier_id ?? '');
  const [hotel, setHotel] = useState<HotelOption | null>(stay?.hotel_id ? { id: stay.hotel_id, name: stay.hotel_name ?? '', city: stay.city, stars: stay.hotel_stars, distance_m: stay.hotel_distance_m } : null);
  const [city, setCity] = useState(stay?.city ?? '');
  const [checkIn, setCheckIn] = useState(stay?.check_in ?? (lastOut < departure.returns_on ? lastOut : departure.departs_on));
  const [checkOut, setCheckOut] = useState(stay?.check_out ?? departure.returns_on);
  const [mealPlan, setMealPlan] = useState<MealPlan>(stay?.meal_plan ?? 'BB');
  const [notes, setNotes] = useState(stay?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const nights = checkIn && checkOut ? dayDiff(checkIn, checkOut) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (city.trim() === '' && !hotel) found.city = t('departures.stays.city_or_hotel');
    if (checkIn === '') found.check_in = t('common.field.required');
    else if (checkIn < departure.departs_on || checkIn > departure.returns_on) found.check_in = t('departures.stays.outside_trip');
    if (checkOut === '') found.check_out = t('common.field.required');
    else if (checkIn !== '' && checkOut <= checkIn) found.check_out = t('departures.stays.one_night');
    else if (checkOut > departure.returns_on) found.check_out = t('departures.stays.outside_trip');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    const input: StayInput = {
      tier_id: tierId === '' ? null : tierId,
      hotel_id: hotel?.id ?? null,
      // Left empty with a hotel chosen, the stay takes the hotel's city (the server's own rule).
      ...(city.trim() === '' ? {} : { city: city.trim() }),
      check_in: checkIn,
      check_out: checkOut,
      meal_plan: mealPlan,
      notes: notes.trim() === '' ? null : notes.trim(),
    };
    save.mutate(
      { partId: stay?.id, input },
      {
        onSuccess: () => {
          toast.success(t('common.saved'));
          onClose();
        },
        onError: (error) => {
          const fields = fieldErrorsOf(error);
          if (Object.keys(fields).length > 0) setErrors(fields);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      size="lg"
      title={stay ? t('departures.stays.edit') : t('departures.stays.add')}
      description={
        <>
          {t('departures.stays.trip')} <DateText value={departure.departs_on} /> → <DateText value={departure.returns_on} />
        </>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-stay" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="departures-stay" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          {can('catalogue.read') ? (
            <Field label={t('departures.stays.hotel')} hint={t('departures.stays.hotel_hint')} error={errors.hotel_id} span="full">
              <AsyncSelect<HotelOption>
                value={hotel}
                onChange={(chosen) => {
                  setHotel(chosen);
                  if (chosen) setCity(chosen.city);
                  setErrors((before) => ({ ...before, hotel_id: '', city: '' }));
                }}
                load={loadHotels}
                getKey={(option) => option.id}
                getLabel={(option) => option.name}
                renderOption={(option) => (
                  <span className="departures-option">
                    <span>{option.name}</span>
                    <span className="bv-muted">{[option.city, option.stars ? t('departures.stays.stars', { count: option.stars }) : null].filter(Boolean).join(' · ')}</span>
                  </span>
                )}
                leadingIcon="hotel"
                placeholder={t('departures.stays.hotel_placeholder')}
                autoFocus
              />
            </Field>
          ) : null}
          <Field label={t('common.city')} hint={t('departures.stays.city_hint')} error={errors.city} required={!hotel}>
            <Input value={city} onValueChange={setCity} maxLength={100} />
          </Field>
          <Field label={t('departures.stays.tier')} hint={t('departures.stays.tier_hint')} error={errors.tier_id}>
            <Select value={tierId} onChange={setTierId} placeholder={t('departures.stays.all_tiers')} options={departure.tiers.map((tier) => ({ value: tier.id, label: `${tier.code} · ${tier.name}` }))} />
          </Field>
          <Field label={t('departures.stays.check_in')} error={errors.check_in} required>
            <DateInput value={checkIn} onChange={setCheckIn} min={departure.departs_on} max={departure.returns_on} />
          </Field>
          <Field label={t('departures.stays.check_out')} error={errors.check_out} hint={nights !== null && nights > 0 ? t('departures.nights', { count: nights }) : undefined} required>
            <DateInput value={checkOut} onChange={setCheckOut} min={checkIn || departure.departs_on} max={departure.returns_on} />
          </Field>
          <Field label={t('departures.stays.meal_plan')} error={errors.meal_plan}>
            <Select<MealPlan> value={mealPlan} onChange={(plan) => plan !== '' && setMealPlan(plan)} options={MEAL_PLANS.map((plan) => ({ value: plan, label: t(enumKey('meal_plan', plan)) }))} />
          </Field>
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={2000} rows={2} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

// ── The tab ──
export function StaysTab({ departure, editable }: { departure: DepartureDetail; editable: boolean }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const say = useSay();
  const { remove } = useStays(departure.id);
  const reorder = useReorderStays(departure.id);
  const [dialog, setDialog] = useState<{ stay: Stay | null } | null>(null);
  const [removing, setRemoving] = useState<Stay | null>(null);
  const stays = [...departure.stays].sort((a, b) => a.seq - b.seq);

  const move = (index: number, by: -1 | 1) => {
    const ids = stays.map((stay) => stay.id);
    const target = index + by;
    const moved = ids[index];
    const other = ids[target];
    if (moved === undefined || other === undefined) return;
    ids[index] = other;
    ids[target] = moved;
    reorder.mutate(ids, { onError: (error) => toast.error(say(error)) });
  };

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{t('departures.stays.intro')}</p>
        {editable ? (
          <Button variant="primary" icon="add" onClick={() => setDialog({ stay: null })}>
            {t('departures.stays.add')}
          </Button>
        ) : null}
      </div>

      {stays.length === 0 ? (
        <Card>
          <EmptyState icon="hotel" title={t('departures.stays.empty')} description={editable ? t('departures.stays.empty_hint') : undefined} />
        </Card>
      ) : (
        <>
          <Coverage departure={departure} />
          <Card title={t('departures.stays.order_title')} subtitle={editable && stays.length > 1 ? t('departures.stays.order_hint') : undefined} padding="none">
            <ol className="departures-stays">
              {stays.map((stay, index) => (
                <li className="departures-stay" key={stay.id}>
                  <div className="departures-stay__order">
                    {editable && stays.length > 1 ? (
                      <IconButton icon="arrow-up" variant="ghost" size="sm" label={t('departures.stays.move_up', { stay: stayLabel(stay) })} disabled={index === 0 || reorder.isPending} onClick={() => move(index, -1)} />
                    ) : null}
                    <span className="departures-stay__seq" aria-label={t('departures.stays.position', { position: index + 1, total: stays.length })}>
                      {index + 1}
                    </span>
                    {editable && stays.length > 1 ? (
                      <IconButton
                        icon="arrow-down"
                        variant="ghost"
                        size="sm"
                        label={t('departures.stays.move_down', { stay: stayLabel(stay) })}
                        disabled={index === stays.length - 1 || reorder.isPending}
                        onClick={() => move(index, 1)}
                      />
                    ) : null}
                  </div>
                  <div className="departures-stay__body">
                    <div className="departures-stay__title">
                      <span>{stay.hotel_name ?? t('departures.stays.hotel_to_choose')}</span>
                      <Badge tone="info">{stay.city}</Badge>
                      <Badge tone={stay.tier_code ? 'supplier' : 'neutral'}>{stay.tier_code ?? t('departures.stays.all_tiers')}</Badge>
                    </div>
                    <div className="departures-stay__facts">
                      <span>
                        <DateText value={stay.check_in} /> → <DateText value={stay.check_out} />
                      </span>
                      <span>{t('departures.nights', { count: stay.nights })}</span>
                      <span>{t(enumKey('meal_plan', stay.meal_plan))}</span>
                      {stay.hotel_stars ? <span>{t('departures.stays.stars', { count: stay.hotel_stars })}</span> : null}
                      {stay.hotel_distance_m !== null ? <span>{t('departures.stays.distance', { distance: distanceText(stay.hotel_distance_m, lang) })}</span> : null}
                    </div>
                    {stay.notes ? <p className="departures-text bv-muted">{stay.notes}</p> : null}
                  </div>
                  {editable ? (
                    <span className="departures-row-actions">
                      <IconButton icon="edit" variant="ghost" size="sm" label={t('departures.stays.edit_one', { stay: stayLabel(stay) })} onClick={() => setDialog({ stay })} />
                      <IconButton icon="delete" variant="ghost" size="sm" label={t('departures.stays.delete_one', { stay: stayLabel(stay) })} onClick={() => setRemoving(stay)} />
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          </Card>
        </>
      )}

      {dialog ? <StayDialog departure={departure} stay={dialog.stay} onClose={() => setDialog(null)} /> : null}
      <RemovePart
        partId={removing?.id ?? null}
        title={t('departures.stays.delete_title', { stay: removing ? stayLabel(removing) : '' })}
        message={t('departures.stays.delete_message')}
        remove={remove}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
