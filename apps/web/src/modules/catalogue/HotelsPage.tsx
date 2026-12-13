// /hotels — the hotels the agency lodges its travellers in. For Makkah and Madinah the distance to the Haram is
// the first thing customers ask, so it is a column and a filter.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, EmptyState, Field, FormGrid, Input, Modal, PageHeader, Pagination, QueryState, SearchInput, Select, Table, Textarea, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useHotelCities, useHotelWrites, useHotels, type Hotel, type HotelFilters, type HotelInput } from './data';
import { COUNTRY_PATTERN, PAGE_SIZES, URL_PATTERN, countryName, distanceText, fieldErrorsOf, isId, orNull, readPage, readState, withFilters, useSay } from './lib';
import { ArchivedPill, RecordMenu, StateSelect, SupplierFilter, SupplierPicker, type SupplierChoice } from './parts';
import './catalogue.css';

const STARS = ['1', '2', '3', '4', '5'] as const;
const DISTANCES = [300, 500, 1000, 2000, 5000];

function HotelDialog({ hotel, onClose }: { hotel: Hotel | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const { save } = useHotelWrites();
  const [name, setName] = useState(hotel?.name ?? '');
  const [city, setCity] = useState(hotel?.city ?? '');
  const [country, setCountry] = useState(hotel?.country ?? 'SA');
  const [stars, setStars] = useState<(typeof STARS)[number] | ''>(hotel?.stars ? (String(hotel.stars) as (typeof STARS)[number]) : '');
  const [distance, setDistance] = useState(hotel?.distance_m === null || hotel?.distance_m === undefined ? '' : String(hotel.distance_m));
  const [distanceLabel, setDistanceLabel] = useState(hotel?.distance_label ?? '');
  const [address, setAddress] = useState(hotel?.address ?? '');
  const [mapUrl, setMapUrl] = useState(hotel?.map_url ?? '');
  const [supplier, setSupplier] = useState<SupplierChoice | null>(hotel?.supplier_id ? { id: hotel.supplier_id, name: hotel.supplier_name ?? '' } : null);
  const [notes, setNotes] = useState(hotel?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (name.trim() === '') found.name = t('common.field.required');
    if (city.trim() === '') found.city = t('common.field.required');
    if (!COUNTRY_PATTERN.test(country.trim())) found.country = t('catalogue.field.country_invalid');
    const metres = distance.trim() === '' ? null : Number(distance.trim());
    if (metres !== null && (!/^\d+$/.test(distance.trim()) || metres > 100_000)) found.distance_m = t('catalogue.hotel.distance_invalid');
    if (mapUrl.trim() !== '' && !URL_PATTERN.test(mapUrl.trim())) found.map_url = t('catalogue.hotel.map_url_invalid');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');

    const whole: HotelInput = {
      supplier_id: supplier?.id ?? null,
      name: name.trim(),
      city: city.trim(),
      country: country.trim().toUpperCase(),
      stars: stars === '' ? null : Number(stars),
      distance_m: metres,
      distance_label: orNull(distanceLabel),
      address: orNull(address),
      map_url: orNull(mapUrl),
      notes: orNull(notes),
    };
    let input: Partial<HotelInput> = whole;
    if (hotel) {
      const before: Partial<Record<keyof HotelInput, unknown>> = hotel;
      input = Object.fromEntries(Object.entries(whole).filter(([key, value]) => value !== (before[key as keyof HotelInput] ?? null)));
      if (Object.keys(input).length === 0) {
        onClose();
        return;
      }
    }
    save.mutate(
      { id: hotel?.id, input },
      {
        onSuccess: (saved) => {
          toast.success(hotel ? t('common.saved') : t('catalogue.hotel.created', { name: saved.name }));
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

  const title = hotel ? t('catalogue.hotel.edit') : t('catalogue.hotel.new');
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      size="lg"
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="catalogue-hotel" icon="save" loading={save.isPending}>
            {hotel ? t('common.save') : t('catalogue.hotel.create')}
          </Button>
        </>
      }
    >
      <form id="catalogue-hotel" className="bv-stack" onSubmit={submit} noValidate aria-label={title}>
        <FormGrid columns={2}>
          <Field label={t('common.name')} error={errors.name} required span="full">
            <Input value={name} onValueChange={setName} maxLength={200} data-autofocus />
          </Field>
          <Field label={t('common.city')} error={errors.city} required>
            <Input value={city} onValueChange={setCity} maxLength={100} />
          </Field>
          <Field label={t('common.country')} hint={t('catalogue.field.country_hint')} error={errors.country} required>
            <Input value={country} onValueChange={(text) => setCountry(text.toUpperCase())} maxLength={2} dir="ltr" autoCapitalize="characters" spellCheck={false} />
          </Field>
          <Field label={t('catalogue.hotel.category')} error={errors.stars}>
            <Select<(typeof STARS)[number]> value={stars} onChange={setStars} placeholder={t('catalogue.hotel.unrated')} options={STARS.map((value) => ({ value, label: t('catalogue.hotel.stars', { count: Number(value) }) }))} />
          </Field>
          <Field label={t('catalogue.hotel.distance_m')} hint={t('catalogue.hotel.distance_hint')} error={errors.distance_m}>
            <Input value={distance} onValueChange={setDistance} inputMode="numeric" dir="ltr" maxLength={6} trailing="m" />
          </Field>
          <Field label={t('catalogue.hotel.distance_label')} hint={t('catalogue.hotel.distance_label_hint')} error={errors.distance_label} span="full">
            <Input value={distanceLabel} onValueChange={setDistanceLabel} maxLength={2000} />
          </Field>
          <Field label={t('common.address')} error={errors.address} span="full">
            <Input value={address} onValueChange={setAddress} maxLength={2000} />
          </Field>
          <Field label={t('catalogue.hotel.map_url')} hint={t('catalogue.hotel.map_url_hint')} error={errors.map_url} span="full">
            <Input value={mapUrl} onValueChange={setMapUrl} maxLength={500} type="url" dir="ltr" inputMode="url" />
          </Field>
          <Field label={t('catalogue.supplier.one')} hint={t('catalogue.hotel.supplier_hint')} error={errors.supplier_id} span="full">
            <SupplierPicker value={supplier} onChange={setSupplier} invalid={Boolean(errors.supplier_id)} />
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

export function HotelsPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const maxDistance = Number(params.get('max_distance_m'));
  const supplierId = params.get('supplier_id');
  const filters: HotelFilters = {
    q: params.get('q') ?? '',
    city: params.get('city') ?? '',
    max_distance_m: DISTANCES.includes(maxDistance) ? maxDistance : '',
    supplier_id: isId(supplierId) ? supplierId : '',
    state: readState(params),
    ...readPage(params),
  };
  const hotels = useHotels(filters);
  const cities = useHotelCities();
  const writes = useHotelWrites();
  const mayWrite = can('catalogue.write');
  const [dialog, setDialog] = useState<{ hotel: Hotel | null } | null>(null);
  usePageTitle(t('catalogue.hotels.title'));

  const set = (patch: Record<string, string | number>) => setParams(withFilters(params, patch), { replace: true });
  const filtered = filters.q !== '' || filters.city !== '' || filters.max_distance_m !== '' || filters.supplier_id !== '' || filters.state !== 'active';
  // The city of the address stays selectable even when no hotel in use is left there.
  const cityOptions = [...new Set([...(cities.data ?? []).map((entry) => entry.city), ...(filters.city === '' ? [] : [filters.city])])].map((city) => ({ value: city, label: city }));

  const columns: Column<Hotel>[] = [
    {
      key: 'name',
      header: t('catalogue.hotel.one'),
      primary: true,
      render: (row) => (
        <span className="catalogue-name">
          <span className="catalogue-name__title">{row.name}</span>
          {row.address ? <span className="catalogue-name__meta">{row.address}</span> : null}
        </span>
      ),
    },
    {
      key: 'city',
      header: t('common.city'),
      render: (row) => (
        <span className="catalogue-name">
          <span>{row.city}</span>
          <span className="catalogue-name__meta">{countryName(row.country, lang)}</span>
        </span>
      ),
    },
    { key: 'stars', header: t('catalogue.hotel.category'), render: (row) => (row.stars === null ? <span className="bv-muted">{t('catalogue.hotel.unrated')}</span> : t('catalogue.hotel.stars', { count: row.stars })) },
    {
      key: 'distance_m',
      header: t('catalogue.hotel.distance'),
      render: (row) =>
        row.distance_m === null && !row.distance_label ? (
          <span className="bv-muted">—</span>
        ) : (
          <span className="catalogue-name">
            {row.distance_m === null ? null : (
              <span className="bv-num" dir="ltr">
                {distanceText(row.distance_m, lang)}
              </span>
            )}
            {row.distance_label ? <span className="catalogue-name__meta">{row.distance_label}</span> : null}
            {row.map_url ? (
              <a className="catalogue-name__meta" href={row.map_url} target="_blank" rel="noreferrer noopener">
                {t('catalogue.hotel.see_map')}
              </a>
            ) : null}
          </span>
        ),
    },
    { key: 'supplier_name', header: t('catalogue.supplier.one'), hideOnNarrow: true, render: (row) => row.supplier_name ?? <span className="bv-muted">—</span> },
    { key: 'is_active', header: t('common.status'), hideOnNarrow: true, render: (row) => (row.is_active ? <span>{t('common.active')}</span> : <ArchivedPill />) },
    ...(mayWrite
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (row) => <RecordMenu what="hotel" record={row} writes={writes} onEdit={() => setDialog({ hotel: row })} />,
          },
        ] satisfies Column<Hotel>[])
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t('catalogue.hotels.title')}
        subtitle={hotels.data ? t('catalogue.hotels.count', { count: hotels.data.total }) : t('catalogue.hotels.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setDialog({ hotel: null })}>
              {t('catalogue.hotel.new')}
            </Button>
          ) : null
        }
      >
        <div className="catalogue-filters" role="search" aria-label={t('common.filters')}>
          <Field label={t('common.search')} hideLabel className="catalogue-filters__search">
            <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('catalogue.hotels.search')} />
          </Field>
          <Field label={t('common.city')} hideLabel>
            <Select value={filters.city} onChange={(city) => set({ city })} placeholder={t('catalogue.filter.all_cities')} options={cityOptions} aria-label={t('common.city')} />
          </Field>
          <Field label={t('catalogue.hotel.distance')} hideLabel>
            <Select
              value={filters.max_distance_m === '' ? '' : String(filters.max_distance_m)}
              onChange={(value) => set({ max_distance_m: value })}
              placeholder={t('catalogue.filter.any_distance')}
              options={DISTANCES.map((metres) => ({ value: String(metres), label: t('catalogue.filter.within', { distance: distanceText(metres, lang) }) }))}
              aria-label={t('catalogue.hotel.distance')}
            />
          </Field>
          <Field label={t('catalogue.supplier.one')} hideLabel className="catalogue-filters__supplier">
            <SupplierFilter supplierId={filters.supplier_id} onChange={(supplier_id) => set({ supplier_id })} />
          </Field>
          <Field label={t('catalogue.state')} hideLabel>
            <StateSelect value={filters.state} onChange={(state) => set({ state })} />
          </Field>
          {filtered ? (
            <Button variant="ghost" icon="reset" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <QueryState
        query={hotels}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="hotel"
            title={t('catalogue.hotels.empty')}
            description={mayWrite ? t('catalogue.hotels.empty_hint') : undefined}
            action={
              mayWrite ? (
                <Button icon="add" onClick={() => setDialog({ hotel: null })}>
                  {t('catalogue.hotel.new')}
                </Button>
              ) : undefined
            }
          />
        }
      >
        {(list) => (
          <Card
            padding="none"
            footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => set({ offset })} pageSizes={PAGE_SIZES} onLimitChange={(limit) => set({ limit })} />}
          >
            <Table
              caption={t('catalogue.hotels.title')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.id}
              loading={hotels.isFetching}
              empty={<EmptyState compact icon="search" title={t('catalogue.no_match')} description={t('catalogue.no_match_hint')} />}
            />
          </Card>
        )}
      </QueryState>

      {dialog ? <HotelDialog hotel={dialog.hotel} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
