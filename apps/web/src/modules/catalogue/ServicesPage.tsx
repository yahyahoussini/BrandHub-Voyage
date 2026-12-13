// /services — the price list of single services (a visa, a transfer, an insurance, a ticketing fee…): what the agency
// usually sells them for, what they usually cost, and how VAT applies. Bookings copy these defaults; changing them later
// never touches a booking already made.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SERVICE_KINDS, VAT_REGIMES, type ServiceKind, type VatRegime } from '@voyage/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Modal,
  Money,
  MoneyInput,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  Table,
  enumKey,
  formatPercent,
  isApiError,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useServiceWrites, useServices, type Service, type ServiceFilters, type ServiceInput } from './data';
import { CODE_PATTERN, PAGE_SIZES, currencyOptions, fieldErrorsOf, isId, orNull, parseRate, rateText, readPage, readState, useSay, withFilters } from './lib';
import { ArchivedPill, RecordMenu, StateSelect, SupplierFilter, SupplierPicker, type SupplierChoice } from './parts';
import './catalogue.css';

const NO_VAT: readonly VatRegime[] = ['exempt', 'out_of_scope'];
const isKind = (value: string | null): value is ServiceKind => (SERVICE_KINDS as readonly string[]).includes(value ?? '');

function ServiceDialog({ service, onClose }: { service: Service | null; onClose: () => void }) {
  const { t } = useI18n();
  const { agency, settings } = useAuth();
  const toast = useToast();
  const say = useSay();
  const { save } = useServiceWrites();
  const [kind, setKind] = useState<ServiceKind | ''>(service?.kind ?? '');
  const [name, setName] = useState(service?.name ?? '');
  const [code, setCode] = useState(service?.code ?? '');
  const [currency, setCurrency] = useState(service?.currency ?? agency.default_currency);
  const [price, setPrice] = useState<number | null>(service?.default_price_minor ?? null);
  const [cost, setCost] = useState<number | null>(service?.default_cost_minor ?? null);
  const [badAmounts, setBadAmounts] = useState({ price: false, cost: false });
  const [regime, setRegime] = useState<VatRegime>(service?.vat_regime ?? 'margin');
  const agencyRate = settings.margin_vat_rate_bp;
  const [rate, setRate] = useState(rateText(service && !NO_VAT.includes(service.vat_regime) ? service.vat_rate_bp : agencyRate));
  const [supplier, setSupplier] = useState<SupplierChoice | null>(service?.supplier_id ? { id: service.supplier_id, name: service.supplier_name ?? '' } : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const withRate = !NO_VAT.includes(regime);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (kind === '') found.kind = t('common.field.required');
    if (name.trim() === '') found.name = t('common.field.required');
    if (code.trim() !== '' && !CODE_PATTERN.test(code.trim())) found.code = t('catalogue.service.code_invalid');
    if (badAmounts.price) found.default_price_minor = t('common.field.invalid_amount');
    if (badAmounts.cost) found.default_cost_minor = t('common.field.invalid_amount');
    const basisPoints = withRate ? parseRate(rate) : 0;
    if (basisPoints === null) found.vat_rate_bp = t('catalogue.service.vat_rate_invalid');
    setErrors(found);
    if (kind === '' || basisPoints === null || Object.keys(found).length > 0) return;
    setFailure('');

    const whole: ServiceInput = {
      kind,
      name: name.trim(),
      code: code.trim() === '' ? null : code.trim().toUpperCase(),
      default_price_minor: price,
      default_cost_minor: cost,
      currency,
      vat_regime: regime,
      supplier_id: supplier?.id ?? null,
      // Exempt and out-of-scope services carry no rate: the server sets 0 and refuses any other.
      ...(withRate ? { vat_rate_bp: basisPoints } : {}),
    };
    let input: Partial<ServiceInput> = whole;
    if (service) {
      const before: Partial<Record<keyof ServiceInput, unknown>> = service;
      input = Object.fromEntries(Object.entries(whole).filter(([key, value]) => value !== (before[key as keyof ServiceInput] ?? null)));
      if (Object.keys(input).length === 0) {
        onClose();
        return;
      }
    }
    save.mutate(
      { id: service?.id, input },
      {
        onSuccess: (saved) => {
          toast.success(service ? t('common.saved') : t('catalogue.service.created', { name: saved.name }));
          onClose();
        },
        onError: (error) => {
          const fields = fieldErrorsOf(error);
          if (Object.keys(fields).length > 0) setErrors(fields);
          else if (isApiError(error) && error.code === 'duplicate') setErrors({ code: say(error) });
          setFailure(say(error));
        },
      },
    );
  };

  const title = service ? t('catalogue.service.edit') : t('catalogue.service.new');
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
          <Button variant="primary" type="submit" form="catalogue-service" icon="save" loading={save.isPending}>
            {service ? t('common.save') : t('catalogue.service.create')}
          </Button>
        </>
      }
    >
      <form id="catalogue-service" className="bv-stack" onSubmit={submit} noValidate aria-label={title}>
        <FormGrid columns={2}>
          <Field label={t('common.type')} error={errors.kind} required>
            <Select<ServiceKind> value={kind} onChange={setKind} placeholder={t('catalogue.choose')} options={SERVICE_KINDS.map((value) => ({ value, label: t(enumKey('service_kind', value)) }))} data-autofocus />
          </Field>
          <Field label={t('catalogue.service.code')} hint={t('catalogue.service.code_hint')} error={errors.code}>
            <Input value={code} onValueChange={(text) => setCode(text.toUpperCase())} maxLength={40} dir="ltr" autoCapitalize="characters" spellCheck={false} />
          </Field>
          <Field label={t('common.name')} error={errors.name} required span="full">
            <Input value={name} onValueChange={setName} maxLength={200} />
          </Field>
        </FormGrid>

        <FormGrid columns={3}>
          <Field label={t('common.currency')} error={errors.currency}>
            <Select value={currency} onChange={(value) => setCurrency(value === '' ? currency : value)} options={currencyOptions(service?.currency, agency.default_currency)} />
          </Field>
          <Field label={t('catalogue.service.price')} error={errors.default_price_minor}>
            <MoneyInput value={price} onChange={setPrice} currency={currency} onValidityChange={(invalid) => setBadAmounts((before) => ({ ...before, price: invalid }))} />
          </Field>
          <Field label={t('catalogue.service.cost')} error={errors.default_cost_minor}>
            <MoneyInput value={cost} onChange={setCost} currency={currency} onValidityChange={(invalid) => setBadAmounts((before) => ({ ...before, cost: invalid }))} />
          </Field>
        </FormGrid>
        <p className="bv-muted">{t('catalogue.service.prices_hint')}</p>

        <FormGrid columns={2}>
          <Field label={t('catalogue.service.vat_regime')} error={errors.vat_regime}>
            <Select<VatRegime> value={regime} onChange={(value) => value !== '' && setRegime(value)} options={VAT_REGIMES.map((value) => ({ value, label: t(enumKey('vat_regime', value)) }))} />
          </Field>
          {withRate ? (
            <Field label={t('catalogue.service.vat_rate')} hint={t('catalogue.service.vat_rate_hint', { rate: rateText(agencyRate) })} error={errors.vat_rate_bp}>
              <Input value={rate} onValueChange={setRate} inputMode="decimal" dir="ltr" maxLength={6} trailing="%" />
            </Field>
          ) : (
            <Field label={t('catalogue.service.vat_rate')} error={errors.vat_rate_bp}>
              <Input value={t('catalogue.service.no_vat')} readOnly />
            </Field>
          )}
          <Field label={t('catalogue.supplier.one')} hint={t('catalogue.service.supplier_hint')} error={errors.supplier_id} span="full">
            <SupplierPicker value={supplier} onChange={setSupplier} invalid={Boolean(errors.supplier_id)} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

export function ServicesPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind');
  const supplierId = params.get('supplier_id');
  const filters: ServiceFilters = { q: params.get('q') ?? '', kind: isKind(kind) ? kind : '', supplier_id: isId(supplierId) ? supplierId : '', state: readState(params), ...readPage(params) };
  const services = useServices(filters);
  const writes = useServiceWrites();
  const mayWrite = can('catalogue.write');
  const [dialog, setDialog] = useState<{ service: Service | null } | null>(null);
  usePageTitle(t('catalogue.services.title'));

  const set = (patch: Record<string, string | number>) => setParams(withFilters(params, patch), { replace: true });
  const filtered = filters.q !== '' || filters.kind !== '' || filters.supplier_id !== '' || filters.state !== 'active';

  const columns: Column<Service>[] = [
    {
      key: 'name',
      header: t('catalogue.service.one'),
      primary: true,
      render: (row) => (
        <span className="catalogue-name">
          <span className="catalogue-name__title">{row.name}</span>
          {row.code ? (
            <span className="catalogue-name__meta" dir="ltr">
              {row.code}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'kind', header: t('common.type'), render: (row) => <Badge>{t(enumKey('service_kind', row.kind))}</Badge> },
    { key: 'default_price_minor', header: t('catalogue.service.price'), numeric: true, render: (row) => <Money minor={row.default_price_minor} currency={row.currency} /> },
    {
      key: 'default_cost_minor',
      header: t('catalogue.service.cost'),
      numeric: true,
      hideOnNarrow: true,
      render: (row) => (
        <span className="catalogue-name">
          <Money minor={row.default_cost_minor} currency={row.currency} tone="muted" />
          {row.default_price_minor !== null && row.default_cost_minor !== null ? (
            <span className="catalogue-margin">
              {t('catalogue.service.margin')} <Money minor={row.default_price_minor - row.default_cost_minor} currency={row.currency} signed tone={row.default_price_minor - row.default_cost_minor < 0 ? 'danger' : 'default'} />
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'vat_regime',
      header: t('catalogue.service.vat_regime'),
      hideOnNarrow: true,
      render: (row) => (
        <span className="catalogue-name">
          <span>{t(enumKey('vat_regime', row.vat_regime))}</span>
          <span className="catalogue-name__meta">{NO_VAT.includes(row.vat_regime) ? t('catalogue.service.no_vat') : formatPercent(row.vat_rate_bp, lang)}</span>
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
            render: (row) => <RecordMenu what="service" record={row} writes={writes} onEdit={() => setDialog({ service: row })} />,
          },
        ] satisfies Column<Service>[])
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t('catalogue.services.title')}
        subtitle={services.data ? t('catalogue.services.count', { count: services.data.total }) : t('catalogue.services.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setDialog({ service: null })}>
              {t('catalogue.service.new')}
            </Button>
          ) : null
        }
      >
        <div className="catalogue-filters" role="search" aria-label={t('common.filters')}>
          <Field label={t('common.search')} hideLabel className="catalogue-filters__search">
            <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('catalogue.services.search')} />
          </Field>
          <Field label={t('common.type')} hideLabel>
            <Select<ServiceKind>
              value={filters.kind}
              onChange={(value) => set({ kind: value })}
              placeholder={t('catalogue.filter.all_kinds')}
              options={SERVICE_KINDS.map((value) => ({ value, label: t(enumKey('service_kind', value)) }))}
              aria-label={t('common.type')}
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
        query={services}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="service"
            title={t('catalogue.services.empty')}
            description={mayWrite ? t('catalogue.services.empty_hint') : undefined}
            action={
              mayWrite ? (
                <Button icon="add" onClick={() => setDialog({ service: null })}>
                  {t('catalogue.service.new')}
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
              caption={t('catalogue.services.title')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.id}
              loading={services.isFetching}
              empty={<EmptyState compact icon="search" title={t('catalogue.no_match')} description={t('catalogue.no_match_hint')} />}
            />
          </Card>
        )}
      </QueryState>

      {dialog ? <ServiceDialog service={dialog.service} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
