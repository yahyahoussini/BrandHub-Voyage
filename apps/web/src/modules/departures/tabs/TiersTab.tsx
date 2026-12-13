// Tiers: the formulas sold on the departure (Économique, Confort, VIP…). Stays and prices hang on them.
import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, EmptyState, Field, FormGrid, IconButton, Input, Modal, Table, Textarea, useToast, type Column } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { useTiers, type DepartureDetail, type Tier, type TierInput } from '../data';
import { fieldErrorsOf, useSay } from '../lib';
import { RemovePart } from './RemovePart';

const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/;

function TierDialog({ departure, tier, onClose }: { departure: DepartureDetail; tier: Tier | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const { save } = useTiers(departure.id);
  const [code, setCode] = useState(tier?.code ?? '');
  const [name, setName] = useState(tier?.name ?? '');
  const [description, setDescription] = useState(tier?.description ?? '');
  const [position, setPosition] = useState(tier ? String(tier.sort_order) : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (code.trim() === '') found.code = t('common.field.required');
    else if (!CODE_PATTERN.test(code.trim())) found.code = t('departures.form.code_invalid');
    else if (departure.tiers.some((other) => other.id !== tier?.id && other.code === code.trim().toUpperCase())) found.code = t('departures.tiers.code_taken');
    if (name.trim() === '') found.name = t('common.field.required');
    const order = position.trim() === '' ? undefined : Number(position);
    if (order !== undefined && (!/^\d+$/.test(position.trim()) || order > 10_000)) found.sort_order = t('departures.form.number_invalid', { min: 0, max: 10_000 });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    const input: TierInput = { code: code.trim().toUpperCase(), name: name.trim(), description: description.trim() === '' ? null : description.trim(), ...(order === undefined ? {} : { sort_order: order }) };
    save.mutate(
      { partId: tier?.id, input },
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
      title={tier ? t('departures.tiers.edit') : t('departures.tiers.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-tier" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="departures-tier" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('departures.tiers.code')} hint={t('departures.tiers.code_hint')} error={errors.code} required>
            <Input value={code} onValueChange={(text) => setCode(text.toUpperCase())} maxLength={40} dir="ltr" autoCapitalize="characters" spellCheck={false} data-autofocus />
          </Field>
          <Field label={t('common.name')} hint={t('departures.tiers.name_hint')} error={errors.name} required>
            <Input value={name} onValueChange={setName} maxLength={200} />
          </Field>
          <Field label={t('common.description')} error={errors.description} span="full">
            <Textarea value={description} onValueChange={setDescription} maxLength={2000} rows={2} />
          </Field>
          {tier ? (
            <Field label={t('departures.tiers.position')} hint={t('departures.tiers.position_hint')} error={errors.sort_order}>
              <Input value={position} onValueChange={setPosition} inputMode="numeric" dir="ltr" maxLength={5} />
            </Field>
          ) : null}
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

export function TiersTab({ departure, editable }: { departure: DepartureDetail; editable: boolean }) {
  const { t } = useI18n();
  const { remove } = useTiers(departure.id);
  const [dialog, setDialog] = useState<{ tier: Tier | null } | null>(null);
  const [removing, setRemoving] = useState<Tier | null>(null);

  const columns: Column<Tier>[] = [
    { key: 'code', header: t('departures.tiers.code'), primary: true, render: (tier) => <strong dir="ltr">{tier.code}</strong> },
    { key: 'name', header: t('common.name') },
    { key: 'description', header: t('common.description'), hideOnNarrow: true, render: (tier) => tier.description ?? <span className="bv-muted">—</span> },
    {
      key: 'stays',
      header: t('departures.tab.stays'),
      numeric: true,
      render: (tier) => departure.stays.filter((stay) => stay.tier_id === tier.id || stay.tier_id === null).length,
    },
    {
      key: 'prices',
      header: t('departures.tiers.prices'),
      numeric: true,
      render: (tier) => {
        const count = departure.prices.filter((price) => price.tier_id === tier.id).length;
        return count === 0 ? <span className="bv-muted">{t('departures.no_price')}</span> : count;
      },
    },
    ...(editable
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (tier) => (
              <span className="departures-row-actions">
                <IconButton icon="edit" variant="ghost" size="sm" label={t('departures.tiers.edit_one', { code: tier.code })} onClick={() => setDialog({ tier })} />
                <IconButton
                  icon="delete"
                  variant="ghost"
                  size="sm"
                  label={t('departures.tiers.delete_one', { code: tier.code })}
                  onClick={() => setRemoving(tier)}
                />
              </span>
            ),
          },
        ] satisfies Column<Tier>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{t('departures.tiers.intro')}</p>
        {editable ? (
          <Button variant="primary" icon="add" onClick={() => setDialog({ tier: null })}>
            {t('departures.tiers.add')}
          </Button>
        ) : null}
      </div>
      <Card padding="none">
        <Table
          caption={t('departures.tab.tiers')}
          columns={columns}
          rows={departure.tiers}
          rowKey={(tier) => tier.id}
          empty={<EmptyState compact icon="layers" title={t('departures.tiers.empty')} description={editable ? t('departures.tiers.empty_hint') : undefined} />}
        />
      </Card>

      {dialog ? <TierDialog departure={departure} tier={dialog.tier} onClose={() => setDialog(null)} /> : null}
      <RemovePart
        partId={removing?.id ?? null}
        title={t('departures.tiers.delete_title', { code: removing?.code ?? '' })}
        message={t('departures.tiers.delete_message')}
        remove={remove}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
