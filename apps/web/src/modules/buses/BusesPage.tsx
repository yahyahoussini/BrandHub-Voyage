// /buses/:departureId: the coaches of a departure. Choose a part of the trip (the whole trip, or one stay), see its
// buses with their passengers and seats, place the travellers who have no bus yet (by hand or automatically, family
// by family), then issue numbered bus lists printed for the drivers and guides. Server: GET /departures/:id/buses and
// the bus, passenger, seat, fill and bus-list routes.
import { useMemo, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  Modal,
  PageHeader,
  QueryState,
  Select,
  Table,
  Textarea,
  formatDate,
  isApiError,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import {
  useBoard,
  useBusesPage,
  useDeleteBus,
  useFill,
  useIssueList,
  useSaveBus,
  useSetSeats,
  useUnboard,
  type Bus,
  type BusesPageData,
  type BusStaff,
  type BusTraveller,
  type FillResult,
  type IssuedBusList,
} from './data';
import { WHOLE_TRIP, arabicName, latinName, rideOn, ridesOn, stayLabel, useSay } from './lib';
import './buses.css';

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());
const PHONE = /^[+0-9 ().-]{3,30}$/;

export function BusesPage() {
  const { departureId = '' } = useParams();
  const { t } = useI18n();
  const say = useSay();
  const page = useBusesPage(departureId);
  const code = page.data?.departure.code;
  usePageTitle(code ? t('buses.title_of', { code }) : t('buses.title'));

  return (
    <>
      <PageHeader title={code ? t('buses.title_of', { code }) : t('buses.title')} subtitle={t('buses.intro')} back={{ to: `/departures/${departureId}`, label: t('buses.back') }} />
      <QueryState
        query={page}
        renderError={(error, retry) =>
          isApiError(error) && error.status === 404 ? (
            <EmptyState icon="search" title={t('buses.not_found')} description={say(error)} action={<Button to="/departures">{t('buses.back')}</Button>} />
          ) : (
            <Alert tone="danger" title={t('buses.failed')} actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
              {say(error)}
            </Alert>
          )
        }
      >
        {(data) => <BusesContent data={data} />}
      </QueryState>
    </>
  );
}

function BusesContent({ data }: { data: BusesPageData }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const locked = data.departure.status === 'completed' || data.departure.status === 'cancelled';
  const editable = can('departures.write') && !locked;
  const [leg, setLeg] = useState<string>(WHOLE_TRIP);
  // A stay deleted meanwhile falls back to the whole trip.
  const stayId = leg !== WHOLE_TRIP && data.stays.some((stay) => stay.id === leg) ? leg : null;
  const legOptions = [{ value: WHOLE_TRIP, label: t('buses.leg.whole') }, ...data.stays.map((stay) => ({ value: stay.id, label: stayLabel(stay, t, lang) }))];

  return (
    <div className="bv-stack buses-page">
      {locked ? (
        <Alert tone="info" title={t('buses.locked_title')}>
          {t('buses.locked_text')}
        </Alert>
      ) : null}
      <ListsCard data={data} editable={editable} />
      <Card>
        <Field label={t('buses.leg.label')} hint={t('buses.leg.hint')}>
          <Select value={stayId ?? WHOLE_TRIP} onChange={(value) => setLeg(value === '' ? WHOLE_TRIP : value)} options={legOptions} />
        </Field>
      </Card>
      <LegBuses key={stayId ?? WHOLE_TRIP} data={data} stayId={stayId} editable={editable} />
    </div>
  );
}

// ── Issued lists ──

function ListsCard({ data, editable }: { data: BusesPageData; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const issue = useIssueList(data.departure.id);

  const onIssue = async () => {
    const yes = await confirm({ title: t('buses.lists.issue_title'), message: t('buses.lists.issue_message'), confirmLabel: t('buses.lists.issue'), confirmIcon: 'print' });
    if (!yes) return;
    issue.mutate(undefined, {
      onSuccess: (list) => toast.success(t('buses.lists.issued', { number: list.number })),
      onError: (error) => toast.error(say(error)),
    });
  };

  const columns: Column<IssuedBusList>[] = [
    {
      key: 'number',
      header: t('buses.lists.number'),
      primary: true,
      render: (list, index) => (
        <span className="buses-two-lines">
          <span dir="ltr" className="bv-num">
            {list.number}
          </span>
          {index === 0 ? <Badge tone="info">{t('buses.lists.latest')}</Badge> : null}
        </span>
      ),
    },
    { key: 'issued_at', header: t('buses.lists.issued_at'), render: (list) => formatDate(list.issued_at, lang, 'datetime') },
    { key: 'bus_count', header: t('buses.lists.buses'), numeric: true },
    { key: 'traveller_count', header: t('buses.lists.travellers'), numeric: true },
    { key: 'issued_by_name', header: t('buses.lists.issued_by'), hideOnNarrow: true, render: (list) => list.issued_by_name ?? '—' },
    {
      key: 'print',
      header: t('buses.lists.print'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (list) => (
        <Button size="sm" icon="print" to={`/print/bus-lists/${list.id}`} aria-label={t('buses.lists.print_one', { number: list.number })}>
          {t('buses.lists.print')}
        </Button>
      ),
    },
  ];

  return (
    <Card
      title={t('buses.lists.title')}
      padding="none"
      actions={
        editable ? (
          <Button variant="primary" icon="print" loading={issue.isPending} disabled={data.buses.length === 0} onClick={() => void onIssue()}>
            {t('buses.lists.issue')}
          </Button>
        ) : undefined
      }
    >
      <Table
        caption={t('buses.lists.title')}
        columns={columns}
        rows={data.lists}
        rowKey={(list) => list.id}
        empty={<EmptyState compact icon="print" title={t('buses.lists.empty')} description={editable ? t('buses.lists.empty_hint') : undefined} />}
      />
    </Card>
  );
}

// ── The buses of one leg ──

function LegBuses({ data, stayId, editable }: { data: BusesPageData; stayId: string | null; editable: boolean }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const fill = useFill(data.departure.id);
  const [dialog, setDialog] = useState<{ bus: Bus | null } | null>(null);
  const [leftOut, setLeftOut] = useState<FillResult['left_out']>([]);
  const buses = data.buses.filter((bus) => bus.stay_id === stayId);

  const onFill = async () => {
    const yes = await confirm({ title: t('buses.fill_title'), message: t('buses.fill_message'), confirmLabel: t('buses.fill'), confirmIcon: 'bus' });
    if (!yes) return;
    fill.mutate(stayId, {
      onSuccess: (result) => {
        toast.success(t('buses.filled', { count: result.boarded }));
        setLeftOut(result.left_out);
      },
      onError: (error) => toast.error(say(error)),
    });
  };

  return (
    <>
      <Card
        title={t('buses.list.title')}
        actions={
          editable ? (
            <span className="buses-actions">
              <Button icon="bus" disabled={buses.length === 0} loading={fill.isPending} onClick={() => void onFill()}>
                {t('buses.fill')}
              </Button>
              <Button icon="add" onClick={() => setDialog({ bus: null })}>
                {t('buses.add')}
              </Button>
            </span>
          ) : undefined
        }
      >
        {leftOut.length > 0 ? (
          <Alert tone="warn" title={t('buses.left_out_title')} onDismiss={() => setLeftOut([])}>
            <p>{t('buses.left_out_text')}</p>
            <ul className="buses-left-out">
              {leftOut.map((family) => (
                <li key={family.booking_id}>
                  <span dir="ltr">{family.booking_ref}</span> · {family.names.join(', ')}
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {buses.length === 0 ? (
          <EmptyState compact icon="bus" title={t('buses.list.empty')} description={editable ? t('buses.list.empty_hint') : undefined} />
        ) : (
          <div className="bv-stack">
            {buses.map((bus) => (
              <BusCard key={bus.id} data={data} bus={bus} legBuses={buses} editable={editable} onEdit={() => setDialog({ bus })} />
            ))}
          </div>
        )}
      </Card>
      <WaitingCard data={data} stayId={stayId} buses={buses} editable={editable} />
      {dialog ? <BusDialog data={data} bus={dialog.bus} stayId={stayId} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function staffLabel(member: BusStaff, t: (key: string) => string): string {
  return `${member.name ?? t('buses.unnamed_staff')} · ${t(`buses.role.${member.role}`)}`;
}

interface PassengerRow {
  traveller: BusTraveller;
  seat_no: number | null;
}

function BusCard({ data, bus, legBuses, editable, onEdit }: { data: BusesPageData; bus: Bus; legBuses: Bus[]; editable: boolean; onEdit: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useDeleteBus(data.departure.id);
  const board = useBoard(data.departure.id);
  const unboard = useUnboard(data.departure.id);
  const setSeats = useSetSeats(data.departure.id);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState('');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [seatError, setSeatError] = useState('');

  const byId = useMemo(() => new Map(data.travellers.map((traveller) => [traveller.id, traveller])), [data.travellers]);
  const rows: PassengerRow[] = bus.passengers.flatMap((passenger) => {
    const traveller = byId.get(passenger.traveller_id);
    return traveller ? [{ traveller, seat_no: passenger.seat_no }] : [];
  });
  const chosen = rows.filter((row) => selected.has(row.traveller.id)).map((row) => row.traveller.id);
  const all = rows.length > 0 && chosen.length === rows.length;
  const others = legBuses.filter((other) => other.id !== bus.id);
  const dirty = Object.entries(draft).filter(([id, value]) => {
    const current = rows.find((row) => row.traveller.id === id)?.seat_no ?? null;
    return (value.trim() === '' ? null : Number(value)) !== current;
  });

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const onDelete = async () => {
    const yes = await confirm({ title: t('buses.delete_title', { label: bus.label }), message: t('buses.delete_message'), tone: 'danger', confirmLabel: t('common.delete'), confirmIcon: 'delete' });
    if (!yes) return;
    remove.mutate(bus.id, { onSuccess: () => toast.success(t('buses.deleted')), onError: (error) => toast.error(say(error)) });
  };

  const onMove = () =>
    board.mutate(
      { busId: target, traveller_ids: chosen, move: true },
      {
        onSuccess: () => {
          toast.success(t('buses.passengers.moved', { count: chosen.length }));
          setSelected(new Set());
          setTarget('');
        },
        onError: (error) => toast.error(say(error)),
      },
    );

  const onRemove = () =>
    unboard.mutate(
      { busId: bus.id, traveller_ids: chosen },
      {
        onSuccess: (result) => {
          toast.success(t('buses.passengers.removed', { count: result.removed }));
          setSelected(new Set());
        },
        onError: (error) => toast.error(say(error)),
      },
    );

  const onSaveSeats = () => {
    const seats = dirty.map(([id, value]) => ({ traveller_id: id, seat_no: value.trim() === '' ? null : Number(value) }));
    if (seats.some((seat) => seat.seat_no !== null && (!Number.isInteger(seat.seat_no) || seat.seat_no < 1 || seat.seat_no > bus.capacity))) {
      setSeatError(t('buses.passengers.seat_invalid', { capacity: bus.capacity }));
      return;
    }
    setSeatError('');
    setSeats.mutate(
      { busId: bus.id, seats },
      {
        onSuccess: () => {
          toast.success(t('buses.passengers.seats_saved'));
          setDraft({});
        },
        onError: (error) => setSeatError(say(error)),
      },
    );
  };

  const columns: Column<PassengerRow>[] = [
    ...(editable
      ? ([
          {
            key: 'select',
            header: t('buses.passengers.select_all'),
            width: '3rem',
            hideLabelOnNarrow: true,
            render: (row) => <Checkbox checked={selected.has(row.traveller.id)} onChange={(on) => toggle(row.traveller.id, on)} aria-label={t('buses.passengers.select_one', { name: latinName(row.traveller) })} />,
          },
        ] satisfies Column<PassengerRow>[])
      : []),
    {
      key: 'seat',
      header: t('buses.passengers.seat'),
      width: '6rem',
      render: (row) =>
        editable ? (
          <Input
            size="sm"
            type="number"
            inputMode="numeric"
            min={1}
            max={bus.capacity}
            className="buses-seat"
            value={draft[row.traveller.id] ?? (row.seat_no === null ? '' : String(row.seat_no))}
            onValueChange={(value) => setDraft((current) => ({ ...current, [row.traveller.id]: value }))}
            aria-label={t('buses.passengers.seat_of', { name: latinName(row.traveller) })}
          />
        ) : (
          <span className="bv-num">{row.seat_no ?? '—'}</span>
        ),
    },
    {
      key: 'name',
      header: t('buses.passengers.name'),
      primary: true,
      render: (row) => (
        <span className="buses-two-lines">
          <span dir="ltr">{latinName(row.traveller)}</span>
          {arabicName(row.traveller) ? (
            <span className="bv-muted" dir="rtl" lang="ar">
              {arabicName(row.traveller)}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'booking', header: t('buses.passengers.booking'), hideOnNarrow: true, render: (row) => <span dir="ltr">{row.traveller.booking_ref}</span> },
    { key: 'group', header: t('buses.passengers.group'), hideOnNarrow: true, render: (row) => row.traveller.group_name ?? '—' },
  ];

  const details = [
    bus.company,
    bus.plate ? <span dir="ltr">{bus.plate}</span> : null,
    bus.driver_name || bus.driver_phone ? (
      <span>
        {t('buses.field.driver_name')} : {bus.driver_name ?? ''} {bus.driver_phone ? <span dir="ltr">{bus.driver_phone}</span> : null}
      </span>
    ) : null,
    bus.guide_staff_id ? (
      <span>
        {t('buses.field.guide')} : {bus.guide_name ?? t('buses.unnamed_staff')}
        {bus.guide_role ? ` (${t(`buses.role.${bus.guide_role}`)})` : ''} {bus.guide_phone ? <span dir="ltr">{bus.guide_phone}</span> : null}
      </span>
    ) : (
      <span className="bv-muted">{t('buses.no_guide')}</span>
    ),
  ].filter(Boolean);

  return (
    <section className="buses-bus" aria-label={bus.label}>
      <header className="buses-bus__head">
        <div className="buses-two-lines">
          <h3 className="buses-bus__title">
            {bus.label}
            {bus.label_ar ? (
              <span className="bv-muted" dir="rtl" lang="ar">
                {' · '}
                {bus.label_ar}
              </span>
            ) : null}
          </h3>
          <span className="buses-bus__details">
            {details.map((part, index) => (
              <span key={index}>{part}</span>
            ))}
          </span>
        </div>
        <span className="buses-actions">
          {bus.passenger_count >= bus.capacity ? <Badge tone="warn">{t('buses.full')}</Badge> : null}
          <Badge tone="neutral">{t('buses.seats_of', { count: bus.passenger_count, capacity: bus.capacity })}</Badge>
          {editable ? (
            <>
              <IconButton icon="edit" variant="ghost" size="sm" label={t('buses.edit_one', { label: bus.label })} onClick={onEdit} />
              <IconButton icon="delete" variant="ghost" size="sm" label={t('buses.delete_one', { label: bus.label })} loading={remove.isPending} onClick={() => void onDelete()} />
            </>
          ) : null}
        </span>
      </header>
      <meter className="buses-meter" min={0} max={bus.capacity} value={bus.passenger_count} aria-label={t('buses.seats_of', { count: bus.passenger_count, capacity: bus.capacity })} />
      {editable && rows.length > 0 ? (
        <div className="buses-toolbar">
          <Checkbox checked={all} indeterminate={!all && chosen.length > 0} onChange={(on) => setSelected(on ? new Set(rows.map((row) => row.traveller.id)) : new Set())} label={t('buses.passengers.select_all')} />
          <span className="bv-muted">{t('buses.passengers.selected', { count: chosen.length })}</span>
          <span className="buses-toolbar__end">
            {others.length > 0 ? (
              <>
                <Select size="sm" value={target} onChange={setTarget} placeholder={t('buses.passengers.choose_bus')} aria-label={t('buses.passengers.move_to')} options={others.map((other) => ({ value: other.id, label: other.label }))} />
                <Button size="sm" icon="transfer" disabled={chosen.length === 0 || target === ''} loading={board.isPending} onClick={onMove}>
                  {t('buses.passengers.move')}
                </Button>
              </>
            ) : null}
            <Button size="sm" variant="ghost" icon="user-off" disabled={chosen.length === 0} loading={unboard.isPending} onClick={onRemove}>
              {t('buses.passengers.remove')}
            </Button>
            <Button size="sm" variant="primary" icon="save" disabled={dirty.length === 0} loading={setSeats.isPending} onClick={onSaveSeats}>
              {t('buses.passengers.save_seats')}
            </Button>
          </span>
        </div>
      ) : null}
      {seatError ? <Alert tone="danger">{seatError}</Alert> : null}
      <Table caption={bus.label} columns={columns} rows={rows} rowKey={(row) => row.traveller.id} empty={<EmptyState compact icon="users" title={t('buses.passengers.empty')} />} />
      {bus.notes ? <p className="bv-muted buses-notes">{bus.notes}</p> : null}
    </section>
  );
}

// ── Travellers of the leg with no bus yet ──

function WaitingCard({ data, stayId, buses, editable }: { data: BusesPageData; stayId: string | null; buses: Bus[]; editable: boolean }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const board = useBoard(data.departure.id);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState('');

  const onLeg = data.travellers.filter((traveller) => ridesOn(traveller, stayId));
  const waiting = onLeg.filter((traveller) => !rideOn(traveller, stayId));
  // On a stay, those on a whole-trip bus are placed, but not by this leg's buses: say how many.
  const onWholeTrip = stayId === null ? 0 : onLeg.filter((traveller) => traveller.rides.some((ride) => ride.stay_id === null)).length;
  const chosen = waiting.filter((traveller) => selected.has(traveller.id)).map((traveller) => traveller.id);
  const all = waiting.length > 0 && chosen.length === waiting.length;
  const families = useMemo(() => {
    const byBooking = new Map<string, BusTraveller[]>();
    for (const traveller of waiting) byBooking.set(traveller.booking_id, [...(byBooking.get(traveller.booking_id) ?? []), traveller]);
    return [...byBooking.values()];
  }, [waiting]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const onBoard = () =>
    board.mutate(
      { busId: target, traveller_ids: chosen },
      {
        onSuccess: () => {
          toast.success(t('buses.waiting.boarded', { count: chosen.length }));
          setSelected(new Set());
        },
        onError: (error) => toast.error(say(error)),
      },
    );

  return (
    <Card title={t('buses.waiting.title')} subtitle={t('buses.waiting.subtitle')}>
      {onWholeTrip > 0 ? <p className="bv-muted">{t('buses.waiting.whole_trip', { count: onWholeTrip })}</p> : null}
      {onLeg.length === 0 ? (
        <EmptyState compact icon="users" title={t('buses.waiting.none_travel')} />
      ) : waiting.length === 0 ? (
        <Alert tone="ok">{t('buses.waiting.none')}</Alert>
      ) : (
        <div className="bv-stack">
          {editable && buses.length > 0 ? (
            <div className="buses-toolbar buses-toolbar--flat">
              <Checkbox checked={all} indeterminate={!all && chosen.length > 0} onChange={(on) => setSelected(on ? new Set(waiting.map((traveller) => traveller.id)) : new Set())} label={t('buses.passengers.select_all')} />
              <span className="bv-muted">{t('buses.passengers.selected', { count: chosen.length })}</span>
              <span className="buses-toolbar__end">
                <Select size="sm" value={target} onChange={setTarget} placeholder={t('buses.passengers.choose_bus')} aria-label={t('buses.waiting.put_on')} options={buses.map((bus) => ({ value: bus.id, label: `${bus.label} · ${t('buses.seats_of', { count: bus.passenger_count, capacity: bus.capacity })}` }))} />
                <Button size="sm" variant="primary" icon="bus" disabled={chosen.length === 0 || target === ''} loading={board.isPending} onClick={onBoard}>
                  {t('buses.waiting.board')}
                </Button>
              </span>
            </div>
          ) : null}
          <ul className="buses-families">
            {families.map((family) => {
              const ids = family.map((traveller) => traveller.id);
              const familyAll = ids.every((id) => selected.has(id));
              const familySome = ids.some((id) => selected.has(id));
              const head = family[0] as BusTraveller;
              return (
                <li key={head.booking_id} className="buses-family">
                  {editable && buses.length > 0 ? (
                    <Checkbox checked={familyAll} indeterminate={!familyAll && familySome} onChange={(on) => toggle(ids, on)} label={<span dir="ltr">{t('buses.waiting.family', { ref: head.booking_ref, count: family.length })}</span>} />
                  ) : (
                    <strong dir="ltr">{t('buses.waiting.family', { ref: head.booking_ref, count: family.length })}</strong>
                  )}
                  <ul className="buses-family__people">
                    {family.map((traveller) => (
                      <li key={traveller.id}>
                        {editable && buses.length > 0 ? (
                          <Checkbox checked={selected.has(traveller.id)} onChange={(on) => toggle([traveller.id], on)} label={<span dir="ltr">{latinName(traveller)}</span>} description={traveller.group_name ?? undefined} />
                        ) : (
                          <span dir="ltr">{latinName(traveller)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}

// ── Adding or changing a bus ──

function BusDialog({ data, bus, stayId, onClose }: { data: BusesPageData; bus: Bus | null; stayId: string | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const save = useSaveBus(data.departure.id);
  const [label, setLabel] = useState(bus?.label ?? t('buses.default_label', { n: data.buses.length + 1 }));
  const [labelAr, setLabelAr] = useState(bus?.label_ar ?? '');
  const [leg, setLeg] = useState(bus ? (bus.stay_id ?? WHOLE_TRIP) : (stayId ?? WHOLE_TRIP));
  const [capacity, setCapacity] = useState(String(bus?.capacity ?? 50));
  const [company, setCompany] = useState(bus?.company ?? '');
  const [plate, setPlate] = useState(bus?.plate ?? '');
  const [driverName, setDriverName] = useState(bus?.driver_name ?? '');
  const [driverPhone, setDriverPhone] = useState(bus?.driver_phone ?? '');
  const [guide, setGuide] = useState(bus?.guide_staff_id ?? '');
  const [notes, setNotes] = useState(bus?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const legLocked = Boolean(bus && bus.passenger_count > 0);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (label.trim() === '') found.label = t('common.field.required');
    const seats = Number(capacity);
    if (!Number.isInteger(seats) || seats < 1 || seats > 90) found.capacity = t('buses.field.capacity_range');
    if (driverPhone.trim() !== '' && !PHONE.test(driverPhone.trim())) found.driver_phone = t('buses.field.phone_invalid');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    save.mutate(
      {
        id: bus?.id,
        label: label.trim(),
        label_ar: blankToNull(labelAr),
        stay_id: leg === WHOLE_TRIP ? null : leg,
        capacity: seats,
        company: blankToNull(company),
        plate: blankToNull(plate),
        driver_name: blankToNull(driverName),
        driver_phone: blankToNull(driverPhone),
        guide_staff_id: guide === '' ? null : guide,
        notes: blankToNull(notes),
      },
      {
        onSuccess: () => {
          toast.success(t('common.saved'));
          onClose();
        },
        onError: (error) => {
          if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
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
      title={bus ? t('buses.edit') : t('buses.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="buses-bus" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="buses-bus" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('buses.field.label')} hint={t('buses.field.label_hint')} error={errors.label} required>
            <Input value={label} onValueChange={setLabel} maxLength={40} />
          </Field>
          <Field label={t('buses.field.label_ar')} error={errors.label_ar}>
            <Input value={labelAr} onValueChange={setLabelAr} maxLength={40} dir="rtl" lang="ar" />
          </Field>
          <Field label={t('buses.field.leg')} hint={legLocked ? t('buses.field.leg_locked') : undefined} error={errors.stay_id}>
            <Select
              value={leg}
              onChange={(value) => setLeg(value === '' ? WHOLE_TRIP : value)}
              disabled={legLocked}
              options={[{ value: WHOLE_TRIP, label: t('buses.leg.whole') }, ...data.stays.map((stay) => ({ value: stay.id, label: stayLabel(stay, t, lang) }))]}
            />
          </Field>
          <Field label={t('buses.field.capacity')} hint={t('buses.field.capacity_hint')} error={errors.capacity} required>
            <Input type="number" inputMode="numeric" min={1} max={90} value={capacity} onValueChange={setCapacity} />
          </Field>
          <Field label={t('buses.field.company')} error={errors.company}>
            <Input value={company} onValueChange={setCompany} maxLength={120} />
          </Field>
          <Field label={t('buses.field.plate')} error={errors.plate}>
            <Input value={plate} onValueChange={setPlate} maxLength={20} dir="ltr" />
          </Field>
          <Field label={t('buses.field.driver_name')} error={errors.driver_name}>
            <Input value={driverName} onValueChange={setDriverName} maxLength={120} />
          </Field>
          <Field label={t('buses.field.driver_phone')} error={errors.driver_phone}>
            <Input type="tel" value={driverPhone} onValueChange={setDriverPhone} maxLength={30} dir="ltr" />
          </Field>
          <Field label={t('buses.field.guide')} error={errors.guide_staff_id} span="full">
            <Select value={guide} onChange={setGuide} placeholder={t('buses.field.guide_none')} options={data.staff.map((member) => ({ value: member.id, label: staffLabel(member, t) }))} />
          </Field>
          <Field label={t('buses.field.notes')} error={errors.notes} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={1000} rows={2} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
