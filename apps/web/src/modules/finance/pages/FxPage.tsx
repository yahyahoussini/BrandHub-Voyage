// /finance/fx — the exchange rates the agency books foreign documents at: the rate in force for the usual currencies,
// the history with filters, recording a rate (the same currency and day again corrects it) and deleting one.
import { useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Card,
  DateInput,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  KpiTile,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  Table,
  formatDate,
  todayIso,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useDeleteRate, useFxRates, useLatestRate, useSaveRate, type FxFilters, type FxRate } from '../data/fx';
import { COMMON_CURRENCIES, CURRENCY_CODE, fieldProblems, optional, rateText, readRate, useSay } from '../lib';
import '../finance.css';

const PAGE_SIZE = 25;
/** The currencies whose rate in force is shown at the top. */
const WATCHED = ['SAR', 'EUR', 'USD'] as const;
const FOREIGN = COMMON_CURRENCIES.filter((code) => code !== 'MAD');

export function FxPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const say = useSay();
  const mayWrite = can('finance.write');
  const [filters, setFilters] = useState<FxFilters>({ q: '', currency: '', from: '', to: '', limit: PAGE_SIZE, offset: 0 });
  const [form, setForm] = useState<{ currency: string } | null>(null);
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const rates = useFxRates(filters, !badPeriod);
  const remove = useDeleteRate();
  const change = (patch: Partial<FxFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  usePageTitle(t('finance.fx.title'));

  const askDelete = async (rate: FxRate) => {
    const ok = await confirm({
      title: t('finance.fx.delete_title', { currency: rate.currency, day: formatDate(rate.valid_on, lang) }),
      message: t('finance.fx.delete_text'),
      confirmLabel: t('common.delete'),
      tone: 'danger',
      confirmIcon: 'delete',
    });
    if (!ok) return;
    remove.mutate(rate.id, { onSuccess: () => toast.success(t('finance.fx.deleted')), onError: (error) => toast.error(say(error)) });
  };

  const columns: Column<FxRate>[] = [
    { key: 'valid_on', header: t('finance.fx.valid_on'), render: (rate) => <DateText value={rate.valid_on} /> },
    { key: 'currency', header: t('common.currency'), primary: true, render: (rate) => <span dir="ltr">{rate.currency}</span> },
    { key: 'rate_to_mad', header: t('finance.fx.rate'), numeric: true, render: (rate) => <span className="bv-num">{t('finance.fx.one_is', { currency: rate.currency, rate: rateText(rate.rate_to_mad, lang) })}</span> },
    { key: 'source', header: t('finance.fx.source'), hideOnNarrow: true, render: (rate) => rate.source ?? '—' },
    ...(mayWrite
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            hideLabelOnNarrow: true,
            align: 'end' as const,
            render: (rate: FxRate) => (
              <IconButton icon="delete" variant="danger" size="sm" label={t('finance.fx.delete_label', { currency: rate.currency })} onClick={() => void askDelete(rate)} />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t('finance.fx.title')}
        subtitle={t('finance.fx.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setForm({ currency: 'SAR' })}>
              {t('finance.fx.add')}
            </Button>
          ) : undefined
        }
      />
      <div className="bv-stack">
        <div className="finance-tiles">
          {WATCHED.map((currency) => (
            <LatestTile key={currency} currency={currency} onUpdate={mayWrite ? () => setForm({ currency }) : undefined} />
          ))}
        </div>
        <Card>
          <div className="finance-filters">
            <div className="finance-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('finance.fx.search')} aria-label={t('finance.fx.search')} />
            </div>
            <Field label={t('common.currency')}>
              <Select value={filters.currency} placeholder={t('finance.fx.all_currencies')} onChange={(currency) => change({ currency })} options={FOREIGN.map((code) => ({ value: code, label: code }))} />
            </Field>
            <Field label={t('finance.period_from')} error={badPeriod ? t('finance.period_invalid') : undefined}>
              <DateInput value={filters.from} onChange={(from) => change({ from })} />
            </Field>
            <Field label={t('finance.period_to')}>
              <DateInput value={filters.to} onChange={(to) => change({ to })} />
            </Field>
          </div>
        </Card>
        {badPeriod ? null : (
          <QueryState
            query={rates}
            isEmpty={(list) => list.total === 0 && filters.q === '' && filters.currency === '' && filters.from === '' && filters.to === ''}
            empty={
              <EmptyState
                icon="swap"
                title={t('finance.fx.empty_title')}
                description={t('finance.fx.empty_text')}
                action={
                  mayWrite ? (
                    <Button icon="add" onClick={() => setForm({ currency: 'SAR' })}>
                      {t('finance.fx.add')}
                    </Button>
                  ) : undefined
                }
              />
            }
          >
            {(list) => (
              <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
                <Table caption={t('finance.fx.history')} columns={columns} rows={list.items} rowKey={(rate) => rate.id} loading={rates.isFetching} empty={t('finance.no_match')} />
              </Card>
            )}
          </QueryState>
        )}
      </div>
      {form !== null ? <RateForm key={form.currency} initialCurrency={form.currency} onClose={() => setForm(null)} /> : null}
    </>
  );
}

function LatestTile({ currency, onUpdate }: { currency: string; onUpdate?: () => void }) {
  const { t, lang } = useI18n();
  const latest = useLatestRate(currency);
  const rate = latest.data;
  return (
    <div className="finance-tile">
      <KpiTile
        label={t('finance.fx.in_force', { currency })}
        value={rate ? <span className="bv-num">{rateText(rate.rate_to_mad, lang)} DH</span> : latest.isError ? '—' : rate === null ? t('finance.fx.none') : '…'}
        hint={rate === null ? t('finance.fx.none_hint') : undefined}
        icon="swap"
        tone={rate === null ? 'warn' : 'neutral'}
        loading={latest.isPending}
      />
      {rate?.valid_on ? (
        <p className="finance-tile__note">
          {t('finance.fx.since_day')} <DateText value={rate.valid_on} />
        </p>
      ) : null}
      {onUpdate ? (
        <Button size="sm" variant="ghost" icon="edit" onClick={onUpdate}>
          {t('finance.fx.update', { currency })}
        </Button>
      ) : null}
    </div>
  );
}

const FIELDS = ['currency', 'rate_to_mad', 'valid_on', 'source'] as const;

function RateForm({ initialCurrency, onClose }: { initialCurrency: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const save = useSaveRate();
  const [currency, setCurrency] = useState(initialCurrency);
  const [rate, setRate] = useState('');
  const [validOn, setValidOn] = useState(todayIso());
  const [source, setSource] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const say = useSay();

  const clear = (name: string) => setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const typed = readRate(rate);
    const code = currency.trim().toUpperCase();
    if (!CURRENCY_CODE.test(code)) found.currency = t('finance.currency_invalid');
    else if (code === 'MAD') found.currency = t('error.mad_rate_fixed');
    if (rate.trim() === '') found.rate_to_mad = t('common.field.required');
    else if (typed.invalid || typed.rate === undefined) found.rate_to_mad = t('finance.fx.rate_invalid');
    if (validOn === '') found.valid_on = t('common.field.required');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || typed.rate === undefined) return;
    save.mutate(
      { currency: code, rate_to_mad: typed.rate, valid_on: validOn, source: optional(source) },
      {
        onSuccess: () => {
          toast.success(t('finance.fx.saved'));
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, FIELDS);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('finance.fx.add')}
      description={t('finance.fx.add_text')}
      size="md"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="finance-rate-form" variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="finance-rate-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('common.currency')} error={errors.currency} hint={t('finance.fx.currency_hint')} required>
            <Input value={currency} dir="ltr" maxLength={3} list="finance-currencies" autoCapitalize="characters" onValueChange={(value) => { setCurrency(value.toUpperCase()); clear('currency'); }} />
          </Field>
          <Field label={t('finance.fx.rate_of', { currency: CURRENCY_CODE.test(currency) ? currency : '…' })} error={errors.rate_to_mad} required>
            <Input value={rate} inputMode="decimal" dir="ltr" maxLength={20} trailing="DH" data-autofocus onValueChange={(value) => { setRate(value); clear('rate_to_mad'); }} />
          </Field>
          <Field label={t('finance.fx.valid_on')} error={errors.valid_on} hint={t('finance.fx.valid_on_hint')} required>
            <DateInput value={validOn} onChange={(value) => { setValidOn(value); clear('valid_on'); }} />
          </Field>
          <Field label={t('finance.fx.source')} error={errors.source} hint={t('finance.fx.source_hint')}>
            <Input value={source} maxLength={200} onValueChange={(value) => { setSource(value); clear('source'); }} />
          </Field>
        </FormGrid>
        <datalist id="finance-currencies">
          {FOREIGN.map((code) => (
            <option key={code} value={code} />
          ))}
        </datalist>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
