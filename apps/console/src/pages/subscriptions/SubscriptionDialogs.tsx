// The two forms about a subscription period: opening one for an agency, and changing one. Used by the
// subscriptions page and by an agency's page.
import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { AgencyStatus } from '@voyage/shared';
import {
  Alert,
  ApiError,
  AsyncSelect,
  Button,
  DateInput,
  Field,
  FormGrid,
  Modal,
  MoneyInput,
  Segmented,
  Select,
  Skeleton,
  Textarea,
  todayIso,
  useI18n,
  useToast,
} from '@voyage/ui';
import { AgencyStatusPill, subscriptionStatusKey } from '../../components/status';
import { api, type ListResult } from '../../core/api';
import { useChanged } from '../../core/changed';
import { useSay } from '../../core/errors';
import { orNull } from '../../core/forms';
import { usePlans } from '../plans/data';
import { SUBSCRIPTIONS_KEY, type OpenedSubscription, type Subscription } from './data';

/** What the forms need to know of an agency. */
export interface AgencyRef {
  id: string;
  trade_name: string;
  slug: string;
  status: AgencyStatus;
}

const NOTES_MAX = 2000;
type NewField = 'agency' | 'plan' | 'starts_on' | 'ends_on' | 'price';
type NewProblems = Partial<Record<NewField, string>>;

/**
 * Opens a period. `agency` fixes whose it is (from an agency's page, or to follow a period that ends); without
 * it the agency is searched for. `planId` and `startsOn` propose a plan and a first day.
 */
export function NewPeriodDialog({ agency: fixed, planId: proposedPlan, startsOn: proposedStart, onClose }: { agency?: AgencyRef; planId?: string; startsOn?: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const changed = useChanged();
  const plans = usePlans();
  const [agency, setAgency] = useState<AgencyRef | null>(fixed ?? null);
  const [planId, setPlanId] = useState(proposedPlan ?? '');
  const [kind, setKind] = useState<'active' | 'trial'>('active');
  const [startsOn, setStartsOn] = useState(proposedStart ?? todayIso());
  const [endsOn, setEndsOn] = useState('');
  /** null until the person writes a price for the chosen plan: the plan's price is shown and sent. */
  const [ownPrice, setOwnPrice] = useState<{ minor: number | null } | null>(null);
  const [priceInvalid, setPriceInvalid] = useState(false);
  const [notes, setNotes] = useState('');
  const [problems, setProblems] = useState<NewProblems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const form = useRef<HTMLFormElement>(null);

  // A plan that is switched off cannot be given; the proposed one stays listed so the form says why it fails.
  const offered = (plans.data ?? []).filter((plan) => plan.is_active || plan.id === proposedPlan);
  const plan = offered.find((candidate) => candidate.id === planId);
  const priceMinor = ownPrice ? ownPrice.minor : (plan?.price_minor ?? null);

  const forget = (field: NewField) => setProblems((before) => ({ ...before, [field]: undefined }));

  const open = useMutation({
    mutationFn: (target: AgencyRef) =>
      api.post<OpenedSubscription>(`/agencies/${target.id}/subscriptions`, {
        plan_id: planId,
        starts_on: startsOn,
        ends_on: endsOn === '' ? null : endsOn,
        price_minor: priceMinor,
        status: kind,
        notes: orNull(notes),
      }),
    onSuccess: (answer) => {
      changed();
      const said = [t('subscriptions.opened')];
      if (answer.closed_subscription_ids.length > 0) said.push(t('subscriptions.opened.closed'));
      if (answer.replaced_subscription_ids.length > 0) said.push(t('subscriptions.opened.replaced'));
      if (answer.agency_activated) said.push(t('subscriptions.opened.activated'));
      toast.success(said.join(' '));
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'bad_period') setProblems({ ends_on: 'subscriptions.error.ends_on' });
      else setFailure(error);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (open.isPending) return;
    const found: NewProblems = {};
    if (!agency) found.agency = 'subscriptions.error.agency';
    if (!plan) found.plan = 'subscriptions.error.plan';
    if (startsOn === '') found.starts_on = 'subscriptions.error.starts_on';
    else if (endsOn !== '' && endsOn < startsOn) found.ends_on = 'subscriptions.error.ends_on';
    if (plan && (priceMinor === null || priceInvalid)) found.price = 'subscriptions.error.price';
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0 || !agency) {
      const first = (['agency', 'plan', 'starts_on', 'ends_on', 'price'] as const).find((field) => found[field]);
      if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    open.mutate(agency);
  };

  const text = (field: NewField) => {
    const problem = problems[field];
    return problem ? t(problem) : undefined;
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={fixed ? t('subscriptions.form.new_title_for', { name: fixed.trade_name }) : t('subscriptions.form.new_title')}
      size="lg"
      dismissable={!open.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={open.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="calendar-add" loading={open.isPending} onClick={() => form.current?.requestSubmit()}>
            {t('subscriptions.form.open')}
          </Button>
        </>
      }
    >
      <form ref={form} className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
        {plans.isError ? <Alert tone="danger">{say(plans.error)}</Alert> : null}
        <FormGrid columns={2}>
          {fixed ? null : (
            <Field label={t('subscriptions.form.agency')} error={text('agency')} required span="full">
              <AsyncSelect<AgencyRef>
                name="agency"
                value={agency}
                onChange={(value) => {
                  setAgency(value);
                  forget('agency');
                }}
                getKey={(option) => option.id}
                getLabel={(option) => option.trade_name}
                renderOption={(option) => (
                  <span className="bv-row bv-row--between">
                    <span className="con-cell">
                      <span className="con-cell__title">{option.trade_name}</span>
                      <span className="con-cell__sub" dir="ltr">
                        {option.slug}
                      </span>
                    </span>
                    <AgencyStatusPill status={option.status} />
                  </span>
                )}
                // A closed account takes no period any more: it is not offered.
                load={(q, signal) => api.get<ListResult<AgencyRef>>('/agencies', { query: { q, limit: 20 }, signal }).then((list) => list.items.filter((item) => item.status !== 'closed'))}
                placeholder={t('subscriptions.form.agency_search')}
                leadingIcon="agency"
                autoFocus
              />
            </Field>
          )}
          <Field label={t('subscriptions.form.plan')} error={text('plan')} required>
            <Select<string>
              name="plan"
              value={plan ? planId : ''}
              onChange={(value) => {
                setPlanId(value);
                // Another plan, another price: the new plan's price is proposed again.
                setOwnPrice(null);
                setPriceInvalid(false);
                forget('plan');
                forget('price');
              }}
              placeholder={t('common.select')}
              options={offered.map((option) => ({ value: option.id, label: option.name }))}
            />
          </Field>
          <Field label={t('subscriptions.form.kind')} group>
            <Segmented<'active' | 'trial'>
              value={kind}
              onChange={setKind}
              options={[
                { value: 'active', label: t('subscriptions.form.kind.active') },
                { value: 'trial', label: t('subscriptions.form.kind.trial') },
              ]}
            />
          </Field>
          <Field label={t('subscriptions.form.starts_on')} error={text('starts_on')} required>
            <DateInput
              name="starts_on"
              value={startsOn}
              onChange={(value) => {
                setStartsOn(value);
                forget('starts_on');
                forget('ends_on');
              }}
            />
          </Field>
          <Field label={t('subscriptions.form.ends_on')} hint={t('subscriptions.form.ends_on_hint')} error={text('ends_on')}>
            <DateInput
              name="ends_on"
              value={endsOn}
              min={startsOn === '' ? undefined : startsOn}
              onChange={(value) => {
                setEndsOn(value);
                forget('ends_on');
              }}
            />
          </Field>
          <Field label={t('subscriptions.form.price')} hint={plan ? t(`subscriptions.form.price_hint.${plan.billing_period}`) : undefined} error={text('price')} required>
            <MoneyInput
              // Drawn again with the proposed price when the plan changes.
              key={planId}
              name="price"
              value={priceMinor}
              currency={plan?.currency ?? 'MAD'}
              disabled={!plan}
              onChange={(minor) => {
                setOwnPrice({ minor });
                forget('price');
              }}
              onValidityChange={setPriceInvalid}
            />
          </Field>
          <Field label={t('subscriptions.form.notes')} hint={t('subscriptions.form.notes_hint')} span="full">
            <Textarea name="notes" rows={2} maxLength={NOTES_MAX} value={notes} onValueChange={setNotes} />
          </Field>
        </FormGrid>
        <p className="bv-muted">{t('subscriptions.form.what_happens')}</p>
      </form>
    </Modal>
  );
}

/** What can be written as a status; `expired` is only ever read (apps/server/src/modules/console/subscriptions.ts). */
const WRITABLE = ['trial', 'active', 'past_due', 'cancelled'] as const;
type Writable = (typeof WRITABLE)[number];
const isWritable = (status: string): status is Writable => (WRITABLE as readonly string[]).includes(status);

type EditField = 'starts_on' | 'ends_on' | 'price';
type EditProblems = Partial<Record<EditField, string>>;

function EditPeriodForm({ subscription, onClose }: { subscription: Subscription; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const changed = useChanged();
  const [status, setStatus] = useState<Writable | ''>(isWritable(subscription.status) ? subscription.status : '');
  const [startsOn, setStartsOn] = useState(subscription.starts_on);
  const [endsOn, setEndsOn] = useState(subscription.ends_on ?? '');
  const [priceMinor, setPriceMinor] = useState<number | null>(subscription.price_minor);
  const [priceInvalid, setPriceInvalid] = useState(false);
  const [notes, setNotes] = useState(subscription.notes ?? '');
  const [problems, setProblems] = useState<EditProblems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const form = useRef<HTMLFormElement>(null);

  const forget = (field: EditField) => setProblems((before) => ({ ...before, [field]: undefined }));

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.patch<Subscription>(`/subscriptions/${subscription.id}`, patch),
    onSuccess: () => {
      changed();
      toast.success(t('subscriptions.saved'));
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'bad_period') setProblems({ ends_on: 'subscriptions.error.ends_on' });
      else setFailure(error);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const found: EditProblems = {};
    if (startsOn === '') found.starts_on = 'subscriptions.error.starts_on';
    else if (endsOn !== '' && endsOn < startsOn) found.ends_on = 'subscriptions.error.ends_on';
    if (priceMinor === null || priceInvalid) found.price = 'subscriptions.error.price';
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) {
      const first = (['starts_on', 'ends_on', 'price'] as const).find((field) => found[field]);
      if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    // Only what changed is sent.
    const patch: Record<string, unknown> = {};
    if (startsOn !== subscription.starts_on) patch.starts_on = startsOn;
    if (endsOn !== (subscription.ends_on ?? '')) patch.ends_on = endsOn === '' ? null : endsOn;
    if (priceMinor !== subscription.price_minor) patch.price_minor = priceMinor;
    if (status !== '' && status !== subscription.status) patch.status = status;
    if (notes.trim() !== (subscription.notes ?? '')) patch.notes = orNull(notes);
    if (Object.keys(patch).length === 0) onClose();
    else save.mutate(patch);
  };

  const text = (field: EditField) => {
    const problem = problems[field];
    return problem ? t(problem) : undefined;
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('subscriptions.form.edit_title', { name: subscription.agency_trade_name })}
      description={t('subscriptions.form.on_plan', { plan: subscription.plan_name })}
      size="lg"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" loading={save.isPending} onClick={() => form.current?.requestSubmit()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form ref={form} className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('subscriptions.form.status')} hint={t('subscriptions.form.status_hint')} span="full">
            <Select<Writable>
              name="status"
              value={status}
              onChange={setStatus}
              // A stored status that cannot be written again is shown, and left alone unless another is chosen.
              placeholder={isWritable(subscription.status) ? undefined : t(subscriptionStatusKey(subscription.status))}
              options={WRITABLE.map((value) => ({ value, label: t(subscriptionStatusKey(value)) }))}
            />
          </Field>
          <Field label={t('subscriptions.form.starts_on')} error={text('starts_on')} required>
            <DateInput
              name="starts_on"
              value={startsOn}
              onChange={(value) => {
                setStartsOn(value);
                forget('starts_on');
                forget('ends_on');
              }}
            />
          </Field>
          <Field label={t('subscriptions.form.ends_on')} hint={t('subscriptions.form.ends_on_hint')} error={text('ends_on')}>
            <DateInput
              name="ends_on"
              value={endsOn}
              onChange={(value) => {
                setEndsOn(value);
                forget('ends_on');
              }}
            />
          </Field>
          <Field label={t('subscriptions.form.price')} hint={t(`subscriptions.form.price_hint.${subscription.billing_period}`)} error={text('price')} required>
            <MoneyInput
              name="price"
              value={priceMinor}
              currency={subscription.currency}
              onChange={(minor) => {
                setPriceMinor(minor);
                forget('price');
              }}
              onValidityChange={setPriceInvalid}
            />
          </Field>
          <Field label={t('subscriptions.form.notes')} hint={t('subscriptions.form.notes_hint')} span="full">
            <Textarea name="notes" rows={2} maxLength={NOTES_MAX} value={notes} onValueChange={setNotes} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

/** Changes a period. It is read again first, so the form starts from what the server holds now. */
export function EditPeriodDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const current = useQuery({
    queryKey: [...SUBSCRIPTIONS_KEY, 'one', id],
    queryFn: ({ signal }) => api.get<Subscription>(`/subscriptions/${id}`, { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (current.data) return <EditPeriodForm subscription={current.data} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title={t('subscriptions.form.edit_loading_title')} size="lg" footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      {current.isError ? <Alert tone="danger">{say(current.error)}</Alert> : <Skeleton lines={5} />}
    </Modal>
  );
}
