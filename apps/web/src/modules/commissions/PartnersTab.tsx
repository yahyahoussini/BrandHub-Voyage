// "Partenaires": who brings customers — mandoubs, reseller agencies, referrers, companies, staff — with the commission
// they get when no rule of their own applies. Rules for a partner are picked from this list.
import { useState } from 'react';
import { PARTNER_KINDS, type PartnerKind } from '@voyage/shared';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Modal,
  MoneyInput,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  StatusPill,
  Table,
  Textarea,
  amountText,
  enumKey,
  formatPercent,
  isApiError,
  useI18n,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { usePartners, useSavePartner, useSetPartnerActive, type Partner, type PartnerFilters } from './data';
import { useSay } from './lib';

const PAGE_SIZE = 25;
type DefaultKind = 'none' | 'rate' | 'fixed';

export function PartnersTab() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const mayManage = can('commissions.manage');
  const [filters, setFilters] = useState<PartnerFilters>({ q: '', kind: '', active: 'true', limit: PAGE_SIZE, offset: 0 });
  const partners = usePartners(filters);
  const setActive = useSetPartnerActive();
  const [editing, setEditing] = useState<Partner | 'new' | null>(null);
  const set = (patch: Partial<PartnerFilters>) => setFilters((before) => ({ ...before, offset: 0, ...patch }));
  const filtered = filters.q !== '' || filters.kind !== '' || filters.active !== '';

  const toggle = (partner: Partner) =>
    setActive.mutate(
      { id: partner.id, active: !partner.is_active },
      {
        onSuccess: () => toast.success(t(partner.is_active ? 'commissions.partners.archived' : 'commissions.partners.restored', { name: partner.name })),
        onError: (error) => toast.error(say(error)),
      },
    );

  const columns: Column<Partner>[] = [
    {
      key: 'name',
      header: t('common.name'),
      primary: true,
      render: (partner) => (
        <span className="commissions-name">
          <span className="commissions-name__main">{partner.name}</span>
          <span className="bv-muted">{t(enumKey('partner_kind', partner.kind))}</span>
        </span>
      ),
    },
    {
      key: 'contact',
      header: t('commissions.partners.contact'),
      hideOnNarrow: true,
      render: (partner) => (
        <span className="commissions-name">
          {partner.phone ? <span dir="ltr">{partner.phone}</span> : null}
          {partner.city ? <span className="bv-muted">{partner.city}</span> : null}
          {!partner.phone && !partner.city ? <span className="bv-muted">—</span> : null}
        </span>
      ),
    },
    {
      key: 'default',
      header: t('commissions.partners.default'),
      render: (partner) =>
        partner.default_rate_bp !== null && partner.default_rate_bp !== undefined
          ? t('commissions.value.percent_of_sale', { rate: formatPercent(partner.default_rate_bp, lang) })
          : partner.default_fixed_minor !== null && partner.default_fixed_minor !== undefined
            ? t('commissions.value.fixed_per_pax', { amount: amountText(partner.default_fixed_minor) })
            : <span className="bv-muted">{t('commissions.partners.no_default')}</span>,
    },
    {
      key: 'active',
      header: t('common.status'),
      render: (partner) => (
        <StatusPill tone={partner.is_active ? 'ok' : 'neutral'} icon={partner.is_active ? 'check' : 'archive'}>
          {t(partner.is_active ? 'common.active' : 'commissions.partners.archived_state')}
        </StatusPill>
      ),
    },
    ...(mayManage
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (partner) => (
              <span className="bv-row bv-row--end">
                <Button size="sm" variant="ghost" icon="edit" onClick={() => setEditing(partner)} aria-label={t('commissions.partners.edit_named', { name: partner.name })}>
                  {t('common.edit')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={partner.is_active ? 'archive' : 'undo'}
                  loading={setActive.isPending && setActive.variables?.id === partner.id}
                  onClick={() => toggle(partner)}
                  aria-label={t(partner.is_active ? 'commissions.partners.archive_named' : 'commissions.partners.restore_named', { name: partner.name })}
                >
                  {t(partner.is_active ? 'commissions.partners.archive' : 'commissions.partners.restore')}
                </Button>
              </span>
            ),
          },
        ] satisfies Column<Partner>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="commissions-filters" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('commissions.partners.search')} />
        </Field>
        <Field label={t('commissions.partners.kind')} hideLabel>
          <Select<PartnerKind>
            value={filters.kind}
            onChange={(kind) => set({ kind })}
            placeholder={t('commissions.partners.all_kinds')}
            options={PARTNER_KINDS.map((value) => ({ value, label: t(enumKey('partner_kind', value)) }))}
            aria-label={t('commissions.partners.kind')}
          />
        </Field>
        <Field label={t('common.status')} hideLabel>
          <Select<'true' | 'false'>
            value={filters.active}
            onChange={(active) => set({ active })}
            placeholder={t('commissions.partners.all_states')}
            options={[
              { value: 'true', label: t('common.active') },
              { value: 'false', label: t('commissions.partners.archived_state') },
            ]}
            aria-label={t('common.status')}
          />
        </Field>
        {mayManage ? (
          <Button variant="primary" icon="add" onClick={() => setEditing('new')}>
            {t('commissions.partners.new')}
          </Button>
        ) : null}
      </div>
      <QueryState
        query={partners}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={<EmptyState icon="users" title={t('commissions.partners.empty')} description={t('commissions.partners.empty_hint')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table
              caption={t('commissions.tab.partners')}
              columns={columns}
              rows={list.items}
              rowKey={(partner) => partner.id}
              loading={partners.isFetching}
              empty={<EmptyState compact icon="search" title={t('commissions.no_match')} />}
            />
          </Card>
        )}
      </QueryState>
      {editing !== null ? <PartnerDialog partner={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function percentText(rateBp: number | null): string {
  return rateBp === null ? '' : String(rateBp / 100).replace('.', ',');
}

function parsePercent(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
  const bp = Math.round(Number(clean) * 100);
  return bp <= 10_000 ? bp : null;
}

function PartnerDialog({ partner, onClose }: { partner: Partner | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const save = useSavePartner(partner?.id);
  const [kind, setKind] = useState<PartnerKind | ''>(partner?.kind ?? '');
  const [name, setName] = useState(partner?.name ?? '');
  const [phone, setPhone] = useState(partner?.phone ?? '');
  const [city, setCity] = useState(partner?.city ?? '');
  const [defaultKind, setDefaultKind] = useState<DefaultKind>(
    partner?.default_rate_bp !== null && partner?.default_rate_bp !== undefined ? 'rate' : partner?.default_fixed_minor !== null && partner?.default_fixed_minor !== undefined ? 'fixed' : 'none',
  );
  const [rate, setRate] = useState(percentText(partner?.default_rate_bp ?? null));
  const [fixed, setFixed] = useState<number | null>(partner?.default_fixed_minor ?? null);
  const [fixedInvalid, setFixedInvalid] = useState(false);
  const [notes, setNotes] = useState(partner?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = () => {
    const found: Record<string, string> = {};
    if (kind === '') found.kind = t('common.field.required');
    if (name.trim() === '') found.name = t('common.field.required');
    const rateBp = parsePercent(rate);
    if (defaultKind === 'rate' && rateBp === null) found.rate = t('commissions.form.rate_invalid');
    if (defaultKind === 'fixed' && (fixed === null || fixedInvalid || fixed < 0)) found.fixed = t(fixed === null && !fixedInvalid ? 'common.field.required' : 'commissions.form.amount_invalid');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || kind === '') return;
    save.mutate(
      {
        kind,
        name: name.trim(),
        phone: phone.trim() === '' ? null : phone.trim(),
        city: city.trim() === '' ? null : city.trim(),
        default_rate_bp: defaultKind === 'rate' ? rateBp : null,
        default_fixed_minor: defaultKind === 'fixed' ? fixed : null,
        notes: notes.trim() === '' ? null : notes.trim(),
      },
      {
        onSuccess: (saved) => {
          toast.success(t(partner === null ? 'commissions.partners.created' : 'commissions.partners.saved', { name: saved.name }));
          onClose();
        },
        onError: (error) => {
          if (isApiError(error)) {
            if (error.code === 'duplicate_partner') {
              setErrors({ name: say(error) });
              return;
            }
            const fields = error.fieldErrors;
            const mapped: Record<string, string> = {};
            for (const [path, message] of Object.entries(fields)) mapped[path === 'default_rate_bp' ? 'rate' : path === 'default_fixed_minor' ? 'fixed' : path] = message;
            if (Object.keys(mapped).length > 0) {
              setErrors(mapped);
              return;
            }
          }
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
      title={partner === null ? t('commissions.partners.new') : t('commissions.partners.edit_named', { name: partner.name })}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" loading={save.isPending} onClick={submit}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="bv-stack">
        {failure !== '' ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('commissions.partners.kind')} error={errors.kind} required>
            <Select<PartnerKind>
              value={kind}
              onChange={setKind}
              placeholder={t('common.select')}
              options={PARTNER_KINDS.map((value) => ({ value, label: t(enumKey('partner_kind', value)) }))}
            />
          </Field>
          <Field label={t('common.name')} error={errors.name} required>
            <Input value={name} onValueChange={setName} maxLength={200} />
          </Field>
          <Field label={t('commissions.partners.phone')} error={errors.phone}>
            <Input value={phone} onValueChange={setPhone} maxLength={120} type="tel" dir="ltr" />
          </Field>
          <Field label={t('commissions.partners.city')} error={errors.city}>
            <Input value={city} onValueChange={setCity} maxLength={120} />
          </Field>
          <Field label={t('commissions.partners.default')} hint={t('commissions.partners.default_hint')}>
            <Select<DefaultKind>
              value={defaultKind}
              onChange={(value) => value !== '' && setDefaultKind(value)}
              options={(['none', 'rate', 'fixed'] as const).map((value) => ({ value, label: t(`commissions.partners.default_kind.${value}`) }))}
            />
          </Field>
          {defaultKind === 'rate' ? (
            <Field label={t('commissions.field.rate')} error={errors.rate} hint={t('commissions.form.rate_hint')} required>
              <Input value={rate} onValueChange={setRate} inputMode="decimal" dir="ltr" trailing="%" />
            </Field>
          ) : defaultKind === 'fixed' ? (
            <Field label={t('commissions.partners.fixed_per_pax')} error={errors.fixed} hint={t('commissions.form.fixed_hint')} required>
              <MoneyInput value={fixed} onChange={setFixed} currency={null} onValidityChange={setFixedInvalid} />
            </Field>
          ) : (
            <span />
          )}
          <Field label={t('common.notes')} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={2000} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}
