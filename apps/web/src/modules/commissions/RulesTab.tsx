// "Règles": who earns what on which sales — partners (agents, sub-agents), sellers, and suppliers who pay the agency.
import { useState } from 'react';
import { BOOKING_KINDS, BOOKING_LINE_KINDS, COMMISSION_BASES, type BookingKind, type CommissionBasis } from '@voyage/shared';
import {
  Alert,
  AsyncSelect,
  Button,
  Card,
  ConfirmDialog,
  DateInput,
  DateText,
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
  Switch,
  Table,
  enumKey,
  isApiError,
  useI18n,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useTripTitle } from '../../core/tripTitle';
import {
  loadDepartures,
  loadPartners,
  loadSuppliers,
  loadUsers,
  useDeleteRule,
  useRules,
  useSaveRule,
  type Choice,
  type Direction,
  type Rule,
  type RuleFilters,
  type RuleInput,
} from './data';
import { DIRECTION_ICON, ruleEarner, ruleScope, ruleValue, useSay } from './lib';

const PAGE_SIZE = 25;
/** Penalties and discounts earn nothing by themselves: the server refuses a rule limited to them. */
const RULE_LINE_KINDS = BOOKING_LINE_KINDS.filter((kind) => kind !== 'penalty' && kind !== 'discount');
type EarnerKind = 'partner' | 'user' | 'any' | 'supplier';

export function RulesTab() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const mayManage = can('commissions.manage');
  const [filters, setFilters] = useState<RuleFilters>({ q: '', direction: '', active: '', limit: PAGE_SIZE, offset: 0 });
  const rules = useRules(filters);
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const [removing, setRemoving] = useState<Rule | null>(null);
  const set = (patch: Partial<RuleFilters>) => setFilters((before) => ({ ...before, offset: 0, ...patch }));
  const filtered = filters.q !== '' || filters.direction !== '' || filters.active !== '';

  const columns: Column<Rule>[] = [
    {
      key: 'name',
      header: t('common.name'),
      primary: true,
      render: (rule) => (
        <span className="commissions-name">
          <span className="commissions-name__main">{rule.name}</span>
          <span className="bv-muted">{ruleEarner(rule, t)}</span>
        </span>
      ),
    },
    {
      key: 'direction',
      header: t('commissions.col.direction'),
      hideOnNarrow: true,
      render: (rule) => (
        <StatusPill tone="neutral" icon={DIRECTION_ICON[rule.direction]}>
          {t(`commissions.direction.${rule.direction}`)}
        </StatusPill>
      ),
    },
    { key: 'value', header: t('commissions.col.value'), render: (rule) => ruleValue(rule, t, lang) },
    { key: 'scope', header: t('commissions.col.scope'), hideOnNarrow: true, render: (rule) => ruleScope(rule, t, lang) },
    {
      key: 'validity',
      header: t('commissions.col.validity'),
      hideOnNarrow: true,
      render: (rule) =>
        rule.valid_from || rule.valid_to ? (
          <span>
            {rule.valid_from ? <DateText value={rule.valid_from} /> : '…'} → {rule.valid_to ? <DateText value={rule.valid_to} /> : '…'}
          </span>
        ) : (
          <span className="bv-muted">{t('commissions.rule.always')}</span>
        ),
    },
    { key: 'priority', header: t('commissions.field.priority'), numeric: true, hideOnNarrow: true, render: (rule) => <span className="bv-num">{rule.priority}</span> },
    {
      key: 'active',
      header: t('common.status'),
      render: (rule) => (
        <StatusPill tone={rule.is_active ? 'ok' : 'neutral'} icon={rule.is_active ? 'check' : 'block'}>
          {t(rule.is_active ? 'common.active' : 'common.inactive')}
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
            render: (rule) => (
              <span className="bv-row bv-row--end" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <Button size="sm" variant="ghost" icon="edit" onClick={() => setEditing(rule)} aria-label={t('commissions.rules.edit_named', { name: rule.name })}>
                  {t('common.edit')}
                </Button>
                <Button size="sm" variant="ghost" icon="delete" onClick={() => setRemoving(rule)} aria-label={t('commissions.rules.delete_named', { name: rule.name })}>
                  {t('common.delete')}
                </Button>
              </span>
            ),
          },
        ] satisfies Column<Rule>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="commissions-filters" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('commissions.rules.search')} />
        </Field>
        <Field label={t('commissions.col.direction')} hideLabel>
          <Select<Direction>
            value={filters.direction}
            onChange={(direction) => set({ direction })}
            placeholder={t('commissions.filter.all_directions')}
            options={(['payable', 'receivable'] as const).map((value) => ({ value, label: t(`commissions.direction.${value}`) }))}
            aria-label={t('commissions.col.direction')}
          />
        </Field>
        <Field label={t('common.status')} hideLabel>
          <Select<'true' | 'false'>
            value={filters.active}
            onChange={(active) => set({ active })}
            placeholder={t('commissions.filter.all_rules')}
            options={[
              { value: 'true', label: t('common.active') },
              { value: 'false', label: t('common.inactive') },
            ]}
            aria-label={t('common.status')}
          />
        </Field>
        {mayManage ? (
          <Button variant="primary" icon="add" onClick={() => setEditing('new')}>
            {t('commissions.rules.new')}
          </Button>
        ) : null}
      </div>
      <QueryState
        query={rules}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="commission"
            title={t('commissions.rules.empty')}
            description={t('commissions.rules.empty_hint')}
            action={
              mayManage ? (
                <Button variant="primary" icon="add" onClick={() => setEditing('new')}>
                  {t('commissions.rules.new')}
                </Button>
              ) : undefined
            }
          />
        }
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table
              caption={t('commissions.tab.rules')}
              columns={columns}
              rows={list.items}
              rowKey={(rule) => rule.id}
              loading={rules.isFetching}
              empty={<EmptyState compact icon="search" title={t('commissions.no_match')} />}
            />
          </Card>
        )}
      </QueryState>
      {editing !== null ? <RuleDialog rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {removing !== null ? <DeleteRule rule={removing} onClose={() => setRemoving(null)} /> : null}
    </div>
  );
}

function percentText(rateBp: number | null): string {
  if (rateBp === null) return '';
  return String(rateBp / 100).replace('.', ',');
}

/** "5", "2,5" or "2.75" → basis points; null when it is not a percentage with at most two decimals. */
function parsePercent(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
  const bp = Math.round(Number(clean) * 100);
  return bp >= 0 && bp <= 10_000 ? bp : null;
}

function earnerKindOf(rule: Rule | null): EarnerKind {
  if (rule === null) return 'partner';
  if (rule.direction === 'receivable') return 'supplier';
  if (rule.partner_id) return 'partner';
  if (rule.user_id) return 'user';
  return 'any';
}

function earnerChoiceOf(rule: Rule | null): Choice | null {
  if (rule === null) return null;
  if (rule.partner_id) return { id: rule.partner_id, name: rule.partner_name ?? '' };
  if (rule.user_id) return { id: rule.user_id, name: rule.user_name ?? '' };
  if (rule.supplier_id) return { id: rule.supplier_id, name: rule.supplier_name ?? '' };
  return null;
}

/** Where a refusal of the server belongs on the form. */
const RULE_FIELD: Record<string, string> = { rule_earner: 'earner', rule_validity: 'valid_to', rule_scope: 'booking_kind', duplicate_partner: 'earner' };

function RuleDialog({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const toast = useToast();
  const say = useSay();
  const save = useSaveRule(rule?.id);
  const [name, setName] = useState(rule?.name ?? '');
  const [earnerKind, setEarnerKind] = useState<EarnerKind>(earnerKindOf(rule));
  const [earner, setEarner] = useState<Choice | null>(earnerChoiceOf(rule));
  const [basis, setBasis] = useState<CommissionBasis | ''>(rule?.basis ?? 'percent_of_sale');
  const [rate, setRate] = useState(percentText(rule?.rate_bp ?? null));
  const [fixed, setFixed] = useState<number | null>(rule?.fixed_minor ?? null);
  const [fixedInvalid, setFixedInvalid] = useState(false);
  const [bookingKind, setBookingKind] = useState<BookingKind | ''>(rule?.booking_kind ?? '');
  const [departure, setDeparture] = useState<Choice | null>(
    rule?.departure_id ? { id: rule.departure_id, name: tripTitle(rule) || (rule.departure_code ?? ''), detail: rule.departure_code } : null,
  );
  const [lineKind, setLineKind] = useState<string>(rule?.line_kind ?? '');
  const [priority, setPriority] = useState(String(rule?.priority ?? 0));
  const [validFrom, setValidFrom] = useState(rule?.valid_from ?? '');
  const [validTo, setValidTo] = useState(rule?.valid_to ?? '');
  const [active, setActive] = useState(rule?.is_active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const percent = basis === 'percent_of_sale' || basis === 'percent_of_margin';
  const direction: Direction = earnerKind === 'supplier' ? 'receivable' : 'payable';

  const changeKind = (kind: EarnerKind | '') => {
    if (kind === '') return;
    setEarnerKind(kind);
    setEarner(null);
  };

  const submit = () => {
    const found: Record<string, string> = {};
    if (name.trim() === '') found.name = t('common.field.required');
    if (basis === '') found.basis = t('common.field.required');
    if (earnerKind !== 'any' && earner === null) found.earner = t('common.field.required');
    const rateBp = parsePercent(rate);
    if (percent && rateBp === null) found.rate = t('commissions.form.rate_invalid');
    if (!percent && (fixed === null || fixedInvalid)) found.fixed = t(fixed === null && !fixedInvalid ? 'common.field.required' : 'commissions.form.amount_invalid');
    if (!percent && fixed !== null && fixed < 0) found.fixed = t('commissions.form.amount_invalid');
    const priorityNumber = Number(priority);
    if (!/^-?\d+$/.test(priority.trim()) || priorityNumber < -1000 || priorityNumber > 1000) found.priority = t('commissions.form.priority_invalid');
    if (validFrom !== '' && validTo !== '' && validFrom > validTo) found.valid_to = t('commissions.form.ends_before_start');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || basis === '') return;

    const input: RuleInput = {
      name: name.trim(),
      direction,
      partner_id: earnerKind === 'partner' ? (earner?.id ?? null) : null,
      user_id: earnerKind === 'user' ? (earner?.id ?? null) : null,
      supplier_id: earnerKind === 'supplier' ? (earner?.id ?? null) : null,
      booking_kind: bookingKind === '' ? null : bookingKind,
      departure_id: departure?.id ?? null,
      line_kind: lineKind === '' ? null : lineKind,
      basis,
      rate_bp: percent ? rateBp : null,
      fixed_minor: percent ? null : fixed,
      priority: priorityNumber,
      valid_from: validFrom === '' ? null : validFrom,
      valid_to: validTo === '' ? null : validTo,
      is_active: active,
    };
    save.mutate(input, {
      onSuccess: (saved) => {
        toast.success(t(rule === null ? 'commissions.rules.created' : 'commissions.rules.saved', { name: saved.name }));
        onClose();
      },
      onError: (error) => {
        if (isApiError(error)) {
          const fields = error.fieldErrors;
          const mapped: Record<string, string> = {};
          for (const [path, message] of Object.entries(fields)) {
            const key = path === 'rate_bp' ? 'rate' : path === 'fixed_minor' ? 'fixed' : path === 'partner_id' || path === 'user_id' || path === 'supplier_id' ? 'earner' : path;
            mapped[key] = message;
          }
          const field = error.code === 'rule_basis' ? (percent ? 'rate' : 'fixed') : RULE_FIELD[error.code];
          if (field !== undefined) mapped[field] = say(error);
          if (Object.keys(mapped).length > 0) {
            setErrors(mapped);
            return;
          }
        }
        setFailure(say(error));
      },
    });
  };

  const earnerLoad = earnerKind === 'partner' ? loadPartners : earnerKind === 'user' ? loadUsers : loadSuppliers;

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      dismissable={!save.isPending}
      title={rule === null ? t('commissions.rules.new') : t('commissions.rules.edit_named', { name: rule.name })}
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
          <Field label={t('common.name')} error={errors.name} required span="full">
            <Input value={name} onValueChange={setName} maxLength={200} autoFocus />
          </Field>
          <Field label={t('commissions.field.earner_kind')} hint={t(`commissions.earner_kind_hint.${earnerKind}`)} required>
            <Select<EarnerKind>
              value={earnerKind}
              onChange={changeKind}
              options={(['partner', 'user', 'any', 'supplier'] as const).map((value) => ({ value, label: t(`commissions.earner_kind.${value}`) }))}
            />
          </Field>
          {earnerKind !== 'any' ? (
            <Field label={t(`commissions.earner.${earnerKind}`)} error={errors.earner} required>
              <AsyncSelect<Choice>
                key={earnerKind}
                value={earner}
                onChange={setEarner}
                load={earnerLoad}
                getKey={(choice) => choice.id}
                getLabel={(choice) => choice.name}
                renderOption={(choice) => (
                  <span className="commissions-name">
                    <span>{choice.name}</span>
                    {choice.detail ? <span className="bv-muted">{choice.detail}</span> : null}
                  </span>
                )}
                invalid={errors.earner !== undefined}
              />
            </Field>
          ) : (
            <Field label={t('commissions.earner.partner')}>
              <p className="bv-muted">{t('commissions.rule.any_partner')}</p>
            </Field>
          )}
          <Field label={t('commissions.field.basis')} error={errors.basis} required>
            <Select<CommissionBasis>
              value={basis}
              onChange={setBasis}
              options={COMMISSION_BASES.map((value) => ({ value, label: t(enumKey('commission_basis', value)) }))}
            />
          </Field>
          {percent ? (
            <Field label={t('commissions.field.rate')} error={errors.rate} hint={t('commissions.form.rate_hint')} required>
              <Input value={rate} onValueChange={setRate} inputMode="decimal" dir="ltr" trailing="%" />
            </Field>
          ) : (
            <Field label={t('commissions.field.fixed')} error={errors.fixed} hint={t('commissions.form.fixed_hint')} required>
              <MoneyInput value={fixed} onChange={setFixed} currency={null} onValidityChange={setFixedInvalid} />
            </Field>
          )}
          <Field label={t('commissions.field.booking_kind')} error={errors.booking_kind}>
            <Select<BookingKind>
              value={bookingKind}
              onChange={setBookingKind}
              placeholder={t('commissions.form.every_kind')}
              options={BOOKING_KINDS.map((value) => ({ value, label: t(enumKey('booking_kind', value)) }))}
            />
          </Field>
          <Field label={t('commissions.field.line_kind')} error={errors.line_kind}>
            <Select<string>
              value={lineKind}
              onChange={setLineKind}
              placeholder={t('commissions.form.every_line')}
              options={RULE_LINE_KINDS.map((value) => ({ value, label: t(enumKey('booking_line_kind', value)) }))}
            />
          </Field>
          <Field label={t('commissions.field.departure')} error={errors.departure_id} span="full">
            <AsyncSelect<Choice>
              value={departure}
              onChange={setDeparture}
              load={(q, signal) => loadDepartures(q, signal, lang)}
              getKey={(choice) => choice.id}
              getLabel={(choice) => (choice.detail ? `${choice.detail} · ${choice.name}` : choice.name)}
              placeholder={t('commissions.form.every_departure')}
            />
          </Field>
          <Field label={t('commissions.field.valid_from')} error={errors.valid_from}>
            <DateInput value={validFrom} onChange={setValidFrom} />
          </Field>
          <Field label={t('commissions.field.valid_to')} error={errors.valid_to}>
            <DateInput value={validTo} onChange={setValidTo} min={validFrom || undefined} />
          </Field>
          <Field label={t('commissions.field.priority')} error={errors.priority} hint={t('commissions.form.priority_hint')}>
            <Input value={priority} onValueChange={setPriority} inputMode="numeric" dir="ltr" />
          </Field>
          <Field label={t('common.status')}>
            <Switch checked={active} onChange={setActive} label={t('commissions.form.active')} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

function DeleteRule({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const remove = useDeleteRule();
  const [error, setError] = useState('');
  return (
    <ConfirmDialog
      open
      tone="danger"
      title={t('commissions.rules.delete_named', { name: rule.name })}
      message={t('commissions.rules.delete_message')}
      confirmLabel={t('common.delete')}
      busy={remove.isPending}
      onCancel={onClose}
      onConfirm={() =>
        remove.mutate(rule.id, {
          onSuccess: (result) => {
            toast.success(t(result.deleted ? 'commissions.rules.deleted' : 'commissions.rules.deactivated', { name: rule.name }));
            onClose();
          },
          onError: (failure) => setError(say(failure)),
        })
      }
    >
      {error !== '' ? <Alert tone="danger">{error}</Alert> : null}
    </ConfirmDialog>
  );
}
