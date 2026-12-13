// BrandHub's own administrators. Everyone has the same rights; the two things the server refuses whoever asks
// (acting on your own account, switching off the last administrator) are written on the page, and the actions
// that would break them are not offered.
import { useRef, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  ApiError,
  Badge,
  Button,
  Card,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Menu,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  StatusPill,
  Table,
  useConfirm,
  useI18n,
  useToast,
  type Column,
} from '@voyage/ui';
import { OneTimeSecretDialog, type OneTimeSecretValue } from '../../components/OneTimeSecret';
import { api, type ListResult } from '../../core/api';
import { useChanged } from '../../core/changed';
import { useSay } from '../../core/errors';
import { EMAIL_SHAPE, NAME_MAX, NAME_MIN } from '../../core/forms';
import { usePageTitle } from '../../core/title';
import { oneOf, useUrlState } from '../../core/urlState';
import { ADMINS_KEY, type Administrator, type AdministratorWithPassword } from './data';

const PAGE_SIZE = 25;
const STATES = ['active', 'inactive'] as const;
type StateFilter = (typeof STATES)[number];

type FieldName = 'full_name' | 'email';
const ORDER: readonly FieldName[] = ['full_name', 'email'];
type Problems = Partial<Record<FieldName, string>>;

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (created: AdministratorWithPassword) => void }) {
  const { t } = useI18n();
  const say = useSay();
  const changed = useChanged();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const form = useRef<HTMLFormElement>(null);

  const show = (found: Problems) => {
    setProblems(found);
    const first = ORDER.find((field) => found[field]);
    if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };
  const forget = (field: FieldName) => setProblems((before) => ({ ...before, [field]: undefined }));

  const create = useMutation({
    mutationFn: (body: { email: string; full_name: string }) => api.post<AdministratorWithPassword>('/admins', body),
    onSuccess: (created) => {
      changed();
      onCreated(created);
    },
    onError: (error) => {
      // The only conflict a new administrator can meet is the address, which is their sign-in name.
      if (error instanceof ApiError && error.status === 409) show({ email: 'admins.error.email_taken' });
      else if (error instanceof ApiError && error.fieldErrors && ORDER.some((field) => error.fieldErrors?.[field])) {
        const fromServer: Problems = {};
        for (const field of ORDER) if (error.fieldErrors[field]) fromServer[field] = error.fieldErrors[field];
        show(fromServer);
      } else setFailure(error);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const found: Problems = {};
    const name = fullName.trim();
    const address = email.trim();
    if (name.length < NAME_MIN || name.length > NAME_MAX) found.full_name = 'console.name_invalid';
    if (address === '') found.email = 'console.email_required';
    else if (!EMAIL_SHAPE.test(address) || address.length > 200) found.email = 'console.email_invalid';
    show(found);
    setFailure(null);
    if (Object.keys(found).length === 0) create.mutate({ email: address, full_name: name });
  };

  const text = (field: FieldName) => {
    const problem = problems[field];
    return problem ? t(problem) : undefined;
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('admins.form.title')}
      description={t('admins.form.intro')}
      size="md"
      dismissable={!create.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="add" loading={create.isPending} onClick={() => form.current?.requestSubmit()}>
            {t('admins.form.submit')}
          </Button>
        </>
      }
    >
      <form ref={form} className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
        <FormGrid columns={1}>
          <Field label={t('admins.form.full_name')} error={text('full_name')} required>
            <Input
              name="full_name"
              autoComplete="off"
              maxLength={NAME_MAX}
              value={fullName}
              onValueChange={(value) => {
                setFullName(value);
                forget('full_name');
              }}
              data-autofocus
            />
          </Field>
          <Field label={t('admins.form.email')} hint={t('admins.form.email_hint')} error={text('email')} required>
            <Input
              name="email"
              type="email"
              dir="ltr"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={200}
              value={email}
              onValueChange={(value) => {
                setEmail(value);
                forget('email');
              }}
            />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

type Action = 'deactivate' | 'reactivate' | 'reset-totp' | 'reset-password';

export function AdminsPage() {
  const { t } = useI18n();
  const url = useUrlState();
  const confirm = useConfirm();
  const toast = useToast();
  const changed = useChanged();
  const q = url.get('q');
  const state = oneOf(STATES, url.get('state'));
  const filtered = q !== '' || state !== '';
  const [creating, setCreating] = useState(false);
  /** A temporary password the server has just answered: shown once, then forgotten. */
  const [secret, setSecret] = useState<OneTimeSecretValue | null>(null);
  usePageTitle(t('admins.title'));

  const list = useQuery({
    queryKey: [...ADMINS_KEY, 'list', { q, state, offset: url.offset }],
    queryFn: ({ signal }) =>
      api.get<ListResult<Administrator>>('/admins', { query: { q, is_active: state === '' ? undefined : state === 'active', limit: PAGE_SIZE, offset: url.offset }, signal }),
    placeholderData: keepPreviousData,
  });
  // How many administrators can still sign in, whatever the list is filtered on: one means "you, alone".
  const activeCount = useQuery({
    queryKey: [...ADMINS_KEY, 'active-count'],
    queryFn: ({ signal }) => api.get<ListResult<Administrator>>('/admins', { query: { is_active: true, limit: 1 }, signal }),
    select: (answer) => answer.total,
  });

  const act = useMutation({
    mutationFn: ({ admin, action }: { admin: Administrator; action: Action }) => api.post<Administrator | AdministratorWithPassword>(`/admins/${admin.id}/${action}`),
    onSuccess: (answer, { admin, action }) => {
      if ('temporary_password' in answer) setSecret({ name: answer.full_name, email: answer.email, password: answer.temporary_password });
      else if (action === 'deactivate') toast.success(t('admins.deactivate.done', { name: admin.full_name }));
      else if (action === 'reactivate') toast.success(t('admins.reactivate.done', { name: admin.full_name }));
      else toast.success(t('admins.reset_totp.done', { name: admin.full_name }));
    },
    // A refusal (the last administrator, your own account, an account switched off meanwhile) is said in words.
    onError: (error) => toast.error(error),
    onSettled: changed,
  });

  const ask = async (admin: Administrator, action: Action) => {
    const words = { deactivate: 'deactivate', reactivate: 'reactivate', 'reset-totp': 'reset_totp', 'reset-password': 'reset_password' }[action];
    const yes = await confirm({
      title: t(`admins.${words}.title`, { name: admin.full_name }),
      message: t(`admins.${words}.text`),
      confirmLabel: t(`admins.action.${words}`),
      tone: action === 'reactivate' ? 'primary' : 'danger',
    });
    if (yes) act.mutate({ admin, action });
  };

  const columns: Column<Administrator>[] = [
    {
      key: 'full_name',
      header: t('admins.col.admin'),
      primary: true,
      render: (admin) => (
        <span className="con-cell">
          <span className="con-cell__title">
            {admin.full_name} {admin.is_self ? <Badge tone="info">{t('admins.you')}</Badge> : null}
          </span>
          <span className="con-cell__sub" dir="ltr">
            {admin.email}
          </span>
        </span>
      ),
    },
    {
      key: 'is_active',
      header: t('admins.col.state'),
      render: (admin) => <StatusPill tone={admin.is_active ? 'ok' : 'neutral'}>{t(admin.is_active ? 'admins.state.active' : 'admins.state.inactive')}</StatusPill>,
    },
    {
      key: 'security',
      header: t('admins.col.security'),
      render: (admin) => (
        <span className="con-pills">
          <StatusPill tone={admin.totp_enabled ? 'ok' : 'warn'}>{t(admin.totp_enabled ? 'admins.totp.on' : 'admins.totp.off')}</StatusPill>
          {admin.must_change_password ? <StatusPill tone="warn">{t('admins.password.temporary')}</StatusPill> : null}
        </span>
      ),
    },
    {
      key: 'last_login_at',
      header: t('admins.col.last_login'),
      render: (admin) => (admin.last_login_at ? <DateText value={admin.last_login_at} format="datetime" /> : <span className="bv-muted">{t('console.never')}</span>),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (admin) =>
        admin.is_self ? (
          // Never yourself: nothing to offer on your own line but the way to your own account.
          <span className="con-cell con-cell--end">
            <span className="con-cell__sub">{t('admins.self_note')}</span>
            <Button size="sm" variant="ghost" icon="user" to="/account">
              {t('console.account.title')}
            </Button>
          </span>
        ) : (
          <Menu
            label={`${t('common.actions')} · ${admin.full_name}`}
            items={[
              { id: 'reset-password', label: t('admins.action.reset_password'), icon: 'key', onSelect: () => void ask(admin, 'reset-password'), hidden: !admin.is_active },
              { id: 'reset-totp', label: t('admins.action.reset_totp'), icon: 'shield', onSelect: () => void ask(admin, 'reset-totp'), hidden: !admin.is_active },
              { id: 'deactivate', label: t('admins.action.deactivate'), icon: 'block', tone: 'danger', onSelect: () => void ask(admin, 'deactivate'), hidden: !admin.is_active },
              { id: 'reactivate', label: t('admins.action.reactivate'), icon: 'undo', onSelect: () => void ask(admin, 'reactivate'), hidden: admin.is_active },
            ]}
          />
        ),
    },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('admins.title')}
        subtitle={list.data ? t('admins.count', { count: list.data.total }) : undefined}
        actions={
          <Button variant="primary" icon="add" onClick={() => setCreating(true)}>
            {t('admins.new')}
          </Button>
        }
      >
        <div className="con-filters">
          <Field label={t('common.search')} hideLabel>
            <SearchInput value={q} placeholder={t('admins.search')} onChange={(value) => url.set({ q: value })} />
          </Field>
          <Segmented<StateFilter | 'all'>
            aria-label={t('admins.filter.state')}
            size="sm"
            value={state === '' ? 'all' : state}
            onChange={(value) => url.set({ state: value === 'all' ? null : value })}
            options={[
              { value: 'all', label: t('admins.filter.all') },
              { value: 'active', label: t('admins.filter.active') },
              { value: 'inactive', label: t('admins.filter.inactive') },
            ]}
          />
        </div>
      </PageHeader>

      {activeCount.data === 1 ? (
        <Alert tone="warn" title={t('admins.alone.title')}>
          {t('admins.alone.text')}
        </Alert>
      ) : null}

      <Alert tone="info" title={t('admins.rules.title')}>
        <p>{t('admins.rules.intro')}</p>
        <ul className="con-rules">
          <li>{t('admins.rules.self')}</li>
          <li>{t('admins.rules.last')}</li>
        </ul>
      </Alert>

      <QueryState
        query={list}
        isEmpty={(data) => data.total === 0}
        empty={
          <EmptyState
            icon="search"
            title={t('common.no_results')}
            description={t('admins.empty_filtered')}
            action={
              filtered ? (
                <Button icon="reset" onClick={() => url.reset()}>
                  {t('admins.reset_filters')}
                </Button>
              ) : undefined
            }
          />
        }
      >
        {(data) => (
          <Card
            padding="none"
            footer={<Pagination total={data.total} limit={PAGE_SIZE} offset={url.offset} onChange={(offset) => url.set({ offset: String(offset) })} />}
          >
            <Table columns={columns} rows={data.items} rowKey={(admin) => admin.id} loading={list.isFetching || act.isPending} caption={t('admins.title')} />
          </Card>
        )}
      </QueryState>

      {creating ? (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            setSecret({ name: created.full_name, email: created.email, password: created.temporary_password });
          }}
        />
      ) : null}
      <OneTimeSecretDialog title={t('console.secret.title_password')} secret={secret} onClose={() => setSecret(null)} />
    </div>
  );
}
