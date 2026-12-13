// Flights: the group's flights out, inside the trip and back, with the baggage allowance printed on the vouchers.
// Times are typed and read on the clock of the airport they belong to, as on a ticket.
import { useState, type FormEvent } from 'react';
import { Alert, AsyncSelect, Button, Card, EmptyState, Field, FormGrid, IconButton, Input, Modal, Segmented, StatusPill, Table, Textarea, useToast, type Column, type IconName, type Tone } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { FLIGHT_DIRECTIONS, loadSuppliers, useFlights, type DepartureDetail, type Flight, type FlightDirection, type FlightInput, type SupplierOption } from '../data';
import { airportZone, fieldErrorsOf, formatFlightTime, instantToLocal, localToInstant, useSay } from '../lib';
import { RemovePart } from './RemovePart';

const DIRECTION_TONE: Record<FlightDirection, Tone> = { outbound: 'info', internal: 'neutral', return: 'supplier' };
const DIRECTION_ICON: Record<FlightDirection, IconName> = { outbound: 'departure', internal: 'swap', return: 'arrival' };

const flightLabel = (flight: Pick<Flight, 'flight_no' | 'from_airport' | 'to_airport'>): string => `${flight.flight_no ? `${flight.flight_no} ` : ''}${flight.from_airport} → ${flight.to_airport}`;
const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

function FlightDialog({ departure, flight, onClose }: { departure: DepartureDetail; flight: Flight | null; onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const { save } = useFlights(departure.id);
  const hasOutbound = departure.flights.some((other) => other.direction === 'outbound');
  const [direction, setDirection] = useState<FlightDirection>(flight?.direction ?? (hasOutbound ? 'return' : 'outbound'));
  const [airline, setAirline] = useState<Pick<SupplierOption, 'id' | 'name'> | null>(flight?.airline_supplier_id ? { id: flight.airline_supplier_id, name: flight.airline_supplier_name ?? flight.airline_name ?? '' } : null);
  const [airlineName, setAirlineName] = useState(flight?.airline_name ?? '');
  const [flightNo, setFlightNo] = useState(flight?.flight_no ?? '');
  const [from, setFrom] = useState(flight?.from_airport ?? '');
  const [to, setTo] = useState(flight?.to_airport ?? '');
  const [departsAt, setDepartsAt] = useState(() => instantToLocal(flight?.departs_at ?? null, airportZone(flight?.from_airport)));
  const [arrivesAt, setArrivesAt] = useState(() => instantToLocal(flight?.arrives_at ?? null, airportZone(flight?.to_airport)));
  const [baggage, setBaggage] = useState(flight?.baggage ?? '');
  const [pnr, setPnr] = useState(flight?.pnr ?? '');
  const [seats, setSeats] = useState(flight?.seats_blocked === null || flight?.seats_blocked === undefined ? '' : String(flight.seats_blocked));
  const [notes, setNotes] = useState(flight?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const clockHint = (airport: string): string => (airportZone(airport) ? t('departures.flights.clock_airport', { airport: airport.trim().toUpperCase() }) : t('departures.flights.clock_device'));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (from.trim().length < 2) found.from_airport = t('departures.flights.airport_required');
    if (to.trim().length < 2) found.to_airport = t('departures.flights.airport_required');
    const departs = departsAt === '' ? null : localToInstant(departsAt, airportZone(from));
    const arrives = arrivesAt === '' ? null : localToInstant(arrivesAt, airportZone(to));
    if (departsAt !== '' && departs === null) found.departs_at = t('departures.flights.time_invalid');
    if (arrivesAt !== '' && arrives === null) found.arrives_at = t('departures.flights.time_invalid');
    else if (departs !== null && arrives !== null && arrives <= departs) found.arrives_at = t('departures.rule.bad_times');
    const blocked = seats.trim() === '' ? null : Number(seats);
    if (blocked !== null && (!/^\d+$/.test(seats.trim()) || blocked > 10_000)) found.seats_blocked = t('departures.form.number_invalid', { min: 0, max: 10_000 });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    const input: FlightInput = {
      direction,
      airline_supplier_id: airline?.id ?? null,
      airline_name: orNull(airlineName),
      flight_no: orNull(flightNo),
      from_airport: from.trim(),
      to_airport: to.trim(),
      departs_at: departs,
      arrives_at: arrives,
      baggage: orNull(baggage),
      pnr: orNull(pnr),
      seats_blocked: blocked,
      notes: orNull(notes),
    };
    save.mutate(
      { partId: flight?.id, input },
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
      title={flight ? t('departures.flights.edit') : t('departures.flights.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-flight" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="departures-flight" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('departures.flights.direction')} error={errors.direction} group span="full">
            <Segmented<FlightDirection>
              value={direction}
              onChange={setDirection}
              options={FLIGHT_DIRECTIONS.map((value) => ({ value, label: t(`departures.flights.direction.${value}`), icon: DIRECTION_ICON[value] }))}
            />
          </Field>
          {can('catalogue.read') ? (
            <Field label={t('departures.flights.airline')} hint={t('departures.flights.airline_hint')} error={errors.airline_supplier_id}>
              <AsyncSelect<Pick<SupplierOption, 'id' | 'name'>>
                value={airline}
                onChange={setAirline}
                load={loadSuppliers('airline')}
                getKey={(option) => option.id}
                getLabel={(option) => option.name}
                leadingIcon="flight"
                placeholder={t('departures.flights.airline_placeholder')}
              />
            </Field>
          ) : null}
          <Field label={t('departures.flights.airline_name')} hint={t('departures.flights.airline_name_hint')} error={errors.airline_name}>
            <Input value={airlineName} onValueChange={setAirlineName} maxLength={200} />
          </Field>
          <Field label={t('departures.flights.flight_no')} error={errors.flight_no}>
            <Input value={flightNo} onValueChange={(text) => setFlightNo(text.toUpperCase())} maxLength={12} dir="ltr" autoCapitalize="characters" spellCheck={false} placeholder="AT 220" />
          </Field>
          <Field label={t('departures.flights.seats_blocked')} hint={t('departures.flights.seats_hint')} error={errors.seats_blocked}>
            <Input value={seats} onValueChange={setSeats} inputMode="numeric" dir="ltr" maxLength={5} />
          </Field>
          <Field label={t('departures.flights.from')} hint={t('departures.flights.airport_hint')} error={errors.from_airport} required>
            <Input value={from} onValueChange={setFrom} maxLength={60} placeholder="CMN" />
          </Field>
          <Field label={t('departures.flights.to')} hint={t('departures.flights.airport_hint')} error={errors.to_airport} required>
            <Input value={to} onValueChange={setTo} maxLength={60} placeholder="JED" />
          </Field>
          <Field label={t('departures.flights.departs_at')} hint={clockHint(from)} error={errors.departs_at}>
            <Input type="datetime-local" value={departsAt} onValueChange={setDepartsAt} dir="ltr" />
          </Field>
          <Field label={t('departures.flights.arrives_at')} hint={clockHint(to)} error={errors.arrives_at}>
            <Input type="datetime-local" value={arrivesAt} onValueChange={setArrivesAt} dir="ltr" />
          </Field>
          <Field label={t('departures.flights.baggage')} hint={t('departures.flights.baggage_hint')} error={errors.baggage}>
            <Input value={baggage} onValueChange={setBaggage} maxLength={2000} />
          </Field>
          <Field label={t('departures.flights.pnr')} hint={t('departures.flights.pnr_hint')} error={errors.pnr}>
            <Input value={pnr} onValueChange={(text) => setPnr(text.toUpperCase())} maxLength={20} dir="ltr" autoCapitalize="characters" spellCheck={false} />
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

export function FlightsTab({ departure, editable }: { departure: DepartureDetail; editable: boolean }) {
  const { t, lang } = useI18n();
  const { remove } = useFlights(departure.id);
  const [dialog, setDialog] = useState<{ flight: Flight | null } | null>(null);
  const [removing, setRemoving] = useState<Flight | null>(null);
  const flights = [...departure.flights].sort((a, b) => FLIGHT_DIRECTIONS.indexOf(a.direction) - FLIGHT_DIRECTIONS.indexOf(b.direction) || a.seq - b.seq);

  const columns: Column<Flight>[] = [
    {
      key: 'direction',
      header: t('departures.flights.direction'),
      render: (flight) => (
        <StatusPill tone={DIRECTION_TONE[flight.direction]} icon={DIRECTION_ICON[flight.direction]}>
          {t(`departures.flights.direction.${flight.direction}`)}
        </StatusPill>
      ),
    },
    {
      key: 'route',
      header: t('departures.flights.route'),
      primary: true,
      render: (flight) => (
        <span className="departures-two-lines">
          <span className="departures-flight-route" dir="ltr">
            {flight.from_airport} → {flight.to_airport}
          </span>
          <span className="bv-muted">{[flight.airline_supplier_name ?? flight.airline_name, flight.flight_no].filter(Boolean).join(' · ') || t('departures.flights.no_number')}</span>
        </span>
      ),
    },
    { key: 'departs_at', header: t('departures.flights.departs_at'), render: (flight) => <span className="bv-nowrap">{formatFlightTime(flight.departs_at, flight.from_airport, lang)}</span> },
    { key: 'arrives_at', header: t('departures.flights.arrives_at'), render: (flight) => <span className="bv-nowrap">{formatFlightTime(flight.arrives_at, flight.to_airport, lang)}</span> },
    { key: 'baggage', header: t('departures.flights.baggage'), render: (flight) => flight.baggage ?? <span className="bv-muted">{t('departures.flights.no_baggage')}</span> },
    { key: 'seats_blocked', header: t('departures.flights.seats_blocked'), numeric: true, hideOnNarrow: true, render: (flight) => flight.seats_blocked ?? <span className="bv-muted">—</span> },
    { key: 'pnr', header: t('departures.flights.pnr'), hideOnNarrow: true, render: (flight) => (flight.pnr ? <span dir="ltr">{flight.pnr}</span> : <span className="bv-muted">—</span>) },
    ...(editable
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (flight) => (
              <span className="departures-row-actions">
                <IconButton icon="edit" variant="ghost" size="sm" label={t('departures.flights.edit_one', { flight: flightLabel(flight) })} onClick={() => setDialog({ flight })} />
                <IconButton icon="delete" variant="ghost" size="sm" label={t('departures.flights.delete_one', { flight: flightLabel(flight) })} onClick={() => setRemoving(flight)} />
              </span>
            ),
          },
        ] satisfies Column<Flight>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{t('departures.flights.intro')}</p>
        {editable ? (
          <Button variant="primary" icon="add" onClick={() => setDialog({ flight: null })}>
            {t('departures.flights.add')}
          </Button>
        ) : null}
      </div>
      <Card padding="none">
        <Table
          caption={t('departures.tab.flights')}
          columns={columns}
          rows={flights}
          rowKey={(flight) => flight.id}
          empty={<EmptyState compact icon="flight" title={t('departures.flights.empty')} description={editable ? t('departures.flights.empty_hint') : undefined} />}
        />
      </Card>

      {dialog ? <FlightDialog departure={departure} flight={dialog.flight} onClose={() => setDialog(null)} /> : null}
      <RemovePart
        partId={removing?.id ?? null}
        title={t('departures.flights.delete_title', { flight: removing ? flightLabel(removing) : '' })}
        message={t('departures.flights.delete_message')}
        remove={remove}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
