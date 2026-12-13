// Plans: the list, and the form that creates or changes one. A plan an agency was ever on is switched off, never
// deleted, so the history of subscriptions always has its plan.
import { useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  ApiError,
  Button,
  Card,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Menu,
  Modal,
  Money,
  MoneyInput,
  PageHeader,
  QueryState,
  Segmented,
  Select,
  StatusPill,
  Switch,
  Table,
  useConfirm,
  useI18n,
  useToast,
  type Column,
} from '@voyage/ui';
import { api } from '../../core/api';
import { useChanged } from '../../core/changed';
import { conflictField, useSay } from '../../core/errors';
import { usePageTitle } from '../../core/title';
import { oneOf, useUrlState } from '../../core/urlState';
import { usePlans, type BillingPeriod, type Plan } from './data';

const STATES = ['active', 'inactive'] as const;
type StateFilter = (typeof STATES)[number];
const BILLING_PERIODS: readonly BillingPeriod[] = ['month', 'year'];
const CURRENCIES = ['MAD', 'EUR', 'USD'];
/** apps/server/src/modules/console/plans.ts */
const CODE_SHAPE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const LIMIT_MAX = 1_000_000;
const SORT_MAX = 100_000;

type LimitName = 'max_users' | 'max_branches' | 'max_bookings_per_month';
const LIMITS: readonly LimitName[] = ['max_users', 'max_branches', 'max_bookings_per_month'];
type FieldName = 'code' | 'name' | 'price' | LimitName | 'sort_order';
const ORDER: readonly FieldName[] = ['code', 'name', 'price', 'max_users', 'max_branches', 'max_bookings_per_month', 'sort_order'];
type Problems = Partial<Record<FieldName, string>>;

/** '' → no limit; a whole number from 1; anything else is not a limit. */
function parseLimit(text: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d{1,7}$/.test(trimmed)) return { ok: false };
  const value = Number(trimmed);
  return value >= 1 && value <= LIMIT_MAX ? { ok: true, value } : { ok: false };
}

function PlanDialog({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const changed = useChanged();
  const [code, setCode] = useState(plan?.code ?? '');
  const [name, setName] = useState(plan?.name ?? '');
  const [priceMinor, setPriceMinor] = useState<number | null>(plan?.price_minor ?? null);
  const [priceInvalid, setPriceInvalid] = useState(false);
  const [currency, setCurrency] = useState(plan?.currency ?? 'MAD');
  const [billing, setBilling] = useState<BillingPeriod>(plan?.billing_period ?? 'month');
  const [limits, setLimits] = useState<Record<LimitName, string>>({
    max_users: plan?.max_users?.toString() ?? '',
    max_branches: plan?.max_branches?.toString() ?? '',
    max_bookings_per_month: plan?.max_bookings_per_month?.toString() ?? '',
  });
  const [sortOrder, setSortOrder] = useState(String(plan?.sort_order ?? 0));
  const [isActive, setIsActive] = useState(plan?.is_active ?? true);
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const form = useRef<HTMLFormElement>(null);
  // The server refuses to change the billing period of a plan that has periods: said before, not after.
  const billingLocked = plan !== null && plan.subscriptions_count > 0;

  const show = (found: Problems) => {
    setProblems(found);
    const first = ORDER.find((field) => found[field]);
    if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };
  const forget = (field: FieldName) => setProblems((before) => ({ ...before, [field]: undefined }));

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => (plan ? api.patch<Plan>(`/plans/${plan.id}`, body) : api.post<Plan>('/plans', body)),
    onSuccess: () => {
      changed();
      toast.success(t(plan ? 'plans.saved' : 'plans.created'));
      onClose();
    },
    onError: (error) => {
      const fromServer: Problems = {};
      if (conflictField(error) === 'code') fromServer.code = 'plans.error.code_taken';
      else if (error instanceof ApiError && error.fieldErrors) {
        for (const field of ORDER) {
          const message = error.fieldErrors[field === 'price' ? 'price_minor' : field];
          if (message) fromServer[field] = message;
        }
      }
      if (Object.keys(fromServer).length > 0) show(fromServer);
      else setFailure(error);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const found: Problems = {};
    const parsed = {} as Record<LimitName, number | null>;
    if (!CODE_SHAPE.test(code.trim())) found.code = 'plans.error.code';
    if (name.trim() === '' || name.trim().length > 120) found.name = 'plans.error.name';
    if (priceMinor === null || priceInvalid) found.price = 'plans.error.price';
    for (const limit of LIMITS) {
      const result = parseLimit(limits[limit]);
      if (result.ok) parsed[limit] = result.value;
      else found[limit] = 'plans.error.limit';
    }
    const order = /^\d{1,6}$/.test(sortOrder.trim()) ? Number(sortOrder.trim()) : -1;
    if (order < 0 || order > SORT_MAX) found.sort_order = 'plans.error.sort_order';
    show(found);
    setFailure(null);
    if (Object.keys(found).length > 0 || priceMinor === null) return;

    const next = { code: code.trim(), name: name.trim(), price_minor: priceMinor, currency, billing_period: billing, ...parsed, sort_order: order, is_active: isActive };
    if (!plan) {
      save.mutate(next);
      return;
    }
    // Only what changed is sent; the plan's features, which this form does not show, stay as they are.
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(next)) if (plan[key as keyof Plan] !== value) patch[key] = value;
    if (Object.keys(patch).length === 0) onClose();
    else save.mutate(patch);
  };

  const text = (field: FieldName) => {
    const problem = problems[field];
    return problem ? t(problem) : undefined;
  };
  const currencies = CURRENCIES.includes(currency) ? CURRENCIES : [...CURRENCIES, currency];

  return (
    <Modal
      open
      onClose={onClose}
      title={plan ? t('plans.form.edit_title', { name: plan.name }) : t('plans.form.create_title')}
      size="lg"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" loading={save.isPending} onClick={() => form.current?.requestSubmit()}>
            {t(plan ? 'common.save' : 'common.create')}
          </Button>
        </>
      }
    >
      <form ref={form} className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('plans.form.name')} error={text('name')} required>
            <Input
              name="name"
              maxLength={120}
              value={name}
              onValueChange={(value) => {
                setName(value);
                forget('name');
              }}
              data-autofocus
            />
          </Field>
          <Field label={t('plans.form.code')} hint={t('plans.form.code_hint')} error={text('code')} required>
            <Input
              name="code"
              dir="ltr"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={40}
              value={code}
              onValueChange={(value) => {
                setCode(value.toLowerCase());
                forget('code');
              }}
            />
          </Field>
          <Field label={t('plans.form.price')} hint={plan ? t('plans.form.price_hint') : undefined} error={text('price')} required>
            <MoneyInput
              name="price"
              value={priceMinor}
              currency={currency}
              onChange={(minor) => {
                setPriceMinor(minor);
                forget('price');
              }}
              onValidityChange={setPriceInvalid}
            />
          </Field>
          <Field label={t('plans.form.currency')}>
            <Select<string> name="currency" value={currency} onChange={(value) => setCurrency(value === '' ? 'MAD' : value)} options={currencies.map((value) => ({ value, label: value }))} />
          </Field>
          <Field label={t('plans.form.billing')} hint={billingLocked ? t('plans.form.billing_locked') : undefined} group span="full">
            <Segmented<BillingPeriod>
              value={billing}
              onChange={setBilling}
              disabled={billingLocked}
              options={BILLING_PERIODS.map((value) => ({ value, label: t(`plans.form.billing.${value}`) }))}
            />
          </Field>
          <Field label={t('plans.form.max_users')} hint={t('plans.form.limit_hint')} error={text('max_users')}>
            <Input
              name="max_users"
              dir="ltr"
              inputMode="numeric"
              maxLength={7}
              value={limits.max_users}
              onValueChange={(value) => {
                setLimits((before) => ({ ...before, max_users: value }));
                forget('max_users');
              }}
            />
          </Field>
          <Field label={t('plans.form.max_branches')} hint={t('plans.form.limit_hint')} error={text('max_branches')}>
            <Input
              name="max_branches"
              dir="ltr"
              inputMode="numeric"
              maxLength={7}
              value={limits.max_branches}
              onValueChange={(value) => {
                setLimits((before) => ({ ...before, max_branches: value }));
                forget('max_branches');
              }}
            />
          </Field>
          <Field label={t('plans.form.max_bookings')} hint={t('plans.form.limit_hint')} error={text('max_bookings_per_month')}>
            <Input
              name="max_bookings_per_month"
              dir="ltr"
              inputMode="numeric"
              maxLength={7}
              value={limits.max_bookings_per_month}
              onValueChange={(value) => {
                setLimits((before) => ({ ...before, max_bookings_per_month: value }));
                forget('max_bookings_per_month');
              }}
            />
          </Field>
          <Field label={t('plans.form.sort_order')} error={text('sort_order')}>
            <Input
              name="sort_order"
              dir="ltr"
              inputMode="numeric"
              maxLength={6}
              value={sortOrder}
              onValueChange={(value) => {
                setSortOrder(value);
                forget('sort_order');
              }}
            />
          </Field>
          <div className="bv-span-full">
            <Switch checked={isActive} onChange={setIsActive} label={t('plans.form.is_active')} description={t('plans.form.is_active_hint')} />
          </div>
        </FormGrid>
        <p className="bv-muted">{t('plans.form.limits_note')}</p>
      </form>
    </Modal>
  );
}

function Limits({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  const lines = [
    plan.max_users === null ? null : t('plans.limit.users', { max: plan.max_users }),
    plan.max_branches === null ? null : t('plans.limit.branches', { max: plan.max_branches }),
    plan.max_bookings_per_month === null ? null : t('plans.limit.bookings', { max: plan.max_bookings_per_month }),
  ].filter((line): line is string => line !== null);
  if (lines.length === 0) return <span className="bv-muted">{t('plans.limit.none')}</span>;
  return (
    <ul className="con-detail">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

export function PlansPage() {
  const { t } = useI18n();
  const url = useUrlState();
  const confirm = useConfirm();
  const toast = useToast();
  const changed = useChanged();
  const plans = usePlans();
  const state = oneOf(STATES, url.get('state'));
  /** The plan being edited, 'new' for the creation form. */
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  usePageTitle(t('plans.title'));

  const setActive = useMutation({
    mutationFn: ({ plan, active }: { plan: Plan; active: boolean }) => api.patch<Plan>(`/plans/${plan.id}`, { is_active: active }),
    onSuccess: (_answer, { active }) => toast.success(t(active ? 'plans.reactivate.done' : 'plans.deactivate.done')),
    onError: (error) => toast.error(error),
    onSettled: changed,
  });
  const remove = useMutation({
    mutationFn: (plan: Plan) => api.del<{ ok: true; outcome: 'deleted' | 'deactivated' }>(`/plans/${plan.id}`),
    onSuccess: (answer) => (answer.outcome === 'deleted' ? toast.success(t('plans.delete.done')) : toast.warning(t('plans.delete.kept'))),
    onError: (error) => toast.error(error),
    onSettled: changed,
  });

  const deactivate = async (plan: Plan) => {
    const yes = await confirm({ title: t('plans.deactivate.title', { name: plan.name }), message: t('plans.deactivate.text'), confirmLabel: t('plans.action.deactivate'), tone: 'danger' });
    if (yes) setActive.mutate({ plan, active: false });
  };
  const destroy = async (plan: Plan) => {
    const yes = await confirm({ title: t('plans.delete.title', { name: plan.name }), message: t('plans.delete.text'), confirmLabel: t('plans.action.delete'), tone: 'danger', confirmIcon: 'delete' });
    if (yes) remove.mutate(plan);
  };

  const columns: Column<Plan>[] = [
    {
      key: 'name',
      header: t('plans.col.plan'),
      primary: true,
      render: (plan) => (
        <span className="con-cell">
          <span className="con-cell__title">{plan.name}</span>
          <span className="con-cell__sub" dir="ltr">
            {plan.code}
          </span>
        </span>
      ),
    },
    {
      key: 'price_minor',
      header: t('plans.col.price'),
      numeric: true,
      render: (plan) => (
        <span className="bv-nowrap">
          <Money minor={plan.price_minor} currency={plan.currency} /> <span className="bv-muted">{t(plan.billing_period === 'year' ? 'console.per_year' : 'console.per_month')}</span>
        </span>
      ),
    },
    { key: 'limits', header: t('plans.col.limits'), render: (plan) => <Limits plan={plan} /> },
    { key: 'agencies_count', header: t('plans.col.agencies'), numeric: true },
    { key: 'is_active', header: t('common.status'), render: (plan) => <StatusPill tone={plan.is_active ? 'ok' : 'neutral'}>{t(plan.is_active ? 'plans.state.active' : 'plans.state.inactive')}</StatusPill> },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (plan) => (
        <Menu
          label={`${t('common.actions')} · ${plan.name}`}
          items={[
            { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setEditing(plan) },
            { id: 'deactivate', label: t('plans.action.deactivate'), icon: 'block', onSelect: () => void deactivate(plan), hidden: !plan.is_active },
            { id: 'reactivate', label: t('plans.action.reactivate'), icon: 'undo', onSelect: () => setActive.mutate({ plan, active: true }), hidden: plan.is_active },
            // A plan that ever had a period is kept for the history: the server would only switch it off.
            { id: 'delete', label: t('plans.action.delete'), icon: 'delete', tone: 'danger', onSelect: () => void destroy(plan), hidden: plan.subscriptions_count > 0 },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('plans.title')}
        subtitle={t('plans.subtitle')}
        actions={
          <Button variant="primary" icon="add" onClick={() => setEditing('new')}>
            {t('plans.new')}
          </Button>
        }
      >
        <Segmented<StateFilter | 'all'>
          aria-label={t('plans.filter.state')}
          size="sm"
          value={state === '' ? 'all' : state}
          onChange={(value) => url.set({ state: value === 'all' ? null : value })}
          options={[
            { value: 'all', label: t('plans.filter.all') },
            { value: 'active', label: t('plans.filter.active') },
            { value: 'inactive', label: t('plans.filter.inactive') },
          ]}
        />
      </PageHeader>

      <QueryState
        query={plans}
        isEmpty={(all) => all.length === 0}
        empty={
          <EmptyState
            icon="package"
            title={t('plans.empty.title')}
            description={t('plans.empty.text')}
            action={
              <Button variant="primary" icon="add" onClick={() => setEditing('new')}>
                {t('plans.new')}
              </Button>
            }
          />
        }
      >
        {(all) => (
          <Card padding="none">
            <Table
              columns={columns}
              rows={state === '' ? all : all.filter((plan) => plan.is_active === (state === 'active'))}
              rowKey={(plan) => plan.id}
              loading={plans.isFetching}
              caption={t('plans.title')}
              empty={<EmptyState compact icon="package" title={t('plans.empty_filtered')} />}
            />
          </Card>
        )}
      </QueryState>

      {editing !== null ? <PlanDialog key={editing === 'new' ? 'new' : editing.id} plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
