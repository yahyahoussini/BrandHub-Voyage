// Extras: what can be added to a file on this departure (a ziyara, an insurance, a room upgrade…), or what is
// included and shown as such. The cost column exists only for users holding departures.costs.
import { useState, type FormEvent } from 'react';
import { Alert, AsyncSelect, Badge, Button, Card, EmptyState, Field, FormGrid, IconButton, Input, Modal, Money, MoneyInput, Select, Switch, Table, enumKey, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { EXTRA_PER, loadServices, useExtras, type DepartureDetail, type Extra, type ExtraInput, type ExtraPer, type ServiceOption } from '../data';
import { fieldErrorsOf, useSay } from '../lib';
import { RemovePart } from './RemovePart';

function ExtraDialog({ departure, extra, onClose }: { departure: DepartureDetail; extra: Extra | null; onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const { save } = useExtras(departure.id);
  const seesCosts = can('departures.costs');
  const [service, setService] = useState<Pick<ServiceOption, 'id' | 'name' | 'code'> | null>(extra?.service_catalog_id ? { id: extra.service_catalog_id, name: extra.name, code: extra.service_code } : null);
  const [name, setName] = useState(extra?.name ?? '');
  const [price, setPrice] = useState<number | null>(extra?.price_minor ?? null);
  const [cost, setCost] = useState<number | null>(extra?.cost_minor ?? null);
  const [per, setPer] = useState<ExtraPer>(extra?.per ?? 'person');
  const [optional, setOptional] = useState(extra?.is_optional ?? true);
  const [invalid, setInvalid] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (name.trim() === '') found.name = t('common.field.required');
    if (invalid.price) found.price_minor = t('common.field.invalid_amount');
    else if (price === null) found.price_minor = t('common.field.required');
    if (invalid.cost) found.cost_minor = t('common.field.invalid_amount');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    const input: ExtraInput = {
      service_catalog_id: service?.id ?? null,
      name: name.trim(),
      price_minor: price ?? 0,
      per,
      is_optional: optional,
      // The cost is sent only by those who may see it, and only when it changed: sending it needs departures.costs.
      ...(seesCosts && cost !== (extra?.cost_minor ?? null) ? { cost_minor: cost } : {}),
    };
    save.mutate(
      { partId: extra?.id, input },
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
      title={extra ? t('departures.extras.edit') : t('departures.extras.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-extra" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="departures-extra" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          {can('catalogue.read') ? (
            <Field label={t('departures.extras.service')} hint={t('departures.extras.service_hint')} error={errors.service_catalog_id} span="full">
              <AsyncSelect<Pick<ServiceOption, 'id' | 'name' | 'code'> & Partial<ServiceOption>>
                value={service}
                onChange={(chosen) => {
                  setService(chosen);
                  if (!chosen) return;
                  // The price list fills what is still empty; its price only counts in the departure's own currency.
                  if (name.trim() === '') setName(chosen.name);
                  if (price === null && chosen.currency === departure.currency && chosen.default_price_minor != null) setPrice(chosen.default_price_minor);
                }}
                load={loadServices}
                getKey={(option) => option.id}
                getLabel={(option) => (option.code ? `${option.code} · ${option.name}` : option.name)}
                leadingIcon="service"
                placeholder={t('departures.extras.service_placeholder')}
              />
            </Field>
          ) : null}
          <Field label={t('common.name')} error={errors.name} span="full" required>
            <Input value={name} onValueChange={setName} maxLength={200} />
          </Field>
          <Field label={t('common.price')} error={errors.price_minor} required>
            <MoneyInput value={price} onChange={setPrice} currency={departure.currency} onValidityChange={(bad) => setInvalid((before) => ({ ...before, price: bad }))} />
          </Field>
          <Field label={t('departures.extras.per')} error={errors.per}>
            <Select<ExtraPer> value={per} onChange={(value) => value !== '' && setPer(value)} options={EXTRA_PER.map((value) => ({ value, label: t(`departures.extras.per.${value}`) }))} />
          </Field>
          {seesCosts ? (
            <Field label={t('departures.extras.cost')} hint={t('departures.cost_hint')} error={errors.cost_minor}>
              <MoneyInput value={cost} onChange={setCost} currency={departure.currency} onValidityChange={(bad) => setInvalid((before) => ({ ...before, cost: bad }))} />
            </Field>
          ) : null}
          <Field label={t('departures.extras.kind')} group span="full">
            <Switch checked={optional} onChange={setOptional} label={t('departures.extras.optional')} description={t('departures.extras.optional_hint')} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

export function ExtrasTab({ departure, editable }: { departure: DepartureDetail; editable: boolean }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { remove } = useExtras(departure.id);
  const [dialog, setDialog] = useState<{ extra: Extra | null } | null>(null);
  const [removing, setRemoving] = useState<Extra | null>(null);
  const seesCosts = can('departures.costs');
  const extras = [...departure.extras].sort((a, b) => a.sort_order - b.sort_order);

  const columns: Column<Extra>[] = [
    {
      key: 'name',
      header: t('common.name'),
      primary: true,
      render: (extra) => (
        <span className="departures-two-lines">
          <span>{extra.name}</span>
          {extra.service_code || extra.service_kind ? (
            <span className="bv-muted">{[extra.service_code, extra.service_kind ? t(enumKey('service_kind', extra.service_kind)) : null].filter(Boolean).join(' · ')}</span>
          ) : null}
        </span>
      ),
    },
    { key: 'is_optional', header: t('departures.extras.kind'), render: (extra) => <Badge tone={extra.is_optional ? 'info' : 'ok'}>{extra.is_optional ? t('departures.extras.optional') : t('departures.extras.included')}</Badge> },
    { key: 'per', header: t('departures.extras.per'), render: (extra) => t(`departures.extras.per.${extra.per}`) },
    { key: 'price_minor', header: t('common.price'), numeric: true, render: (extra) => <Money minor={extra.price_minor} currency={departure.currency} /> },
    ...(seesCosts ? ([{ key: 'cost_minor', header: t('departures.extras.cost'), numeric: true, render: (extra) => <Money minor={extra.cost_minor} currency={departure.currency} tone="muted" /> }] satisfies Column<Extra>[]) : []),
    ...(editable
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (extra) => (
              <span className="departures-row-actions">
                <IconButton icon="edit" variant="ghost" size="sm" label={t('departures.extras.edit_one', { name: extra.name })} onClick={() => setDialog({ extra })} />
                <IconButton icon="delete" variant="ghost" size="sm" label={t('departures.extras.delete_one', { name: extra.name })} onClick={() => setRemoving(extra)} />
              </span>
            ),
          },
        ] satisfies Column<Extra>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{t('departures.extras.intro')}</p>
        {editable ? (
          <Button variant="primary" icon="add" onClick={() => setDialog({ extra: null })}>
            {t('departures.extras.add')}
          </Button>
        ) : null}
      </div>
      <Card padding="none">
        <Table
          caption={t('departures.tab.extras')}
          columns={columns}
          rows={extras}
          rowKey={(extra) => extra.id}
          empty={<EmptyState compact icon="gift" title={t('departures.extras.empty')} description={editable ? t('departures.extras.empty_hint') : undefined} />}
        />
      </Card>

      {dialog ? <ExtraDialog departure={departure} extra={dialog.extra} onClose={() => setDialog(null)} /> : null}
      <RemovePart
        partId={removing?.id ?? null}
        title={t('departures.extras.delete_title', { name: removing?.name ?? '' })}
        message={t('departures.extras.delete_message')}
        remove={remove}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
