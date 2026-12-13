// /settings/branches: the agency's points of sale. A branch is never deleted (bookings, receipts and cash desks point to it):
// it is deactivated, once nobody works in it any more.
import { useId, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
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
  isApiError,
  newIdempotencyKey,
  useConfirm,
  useErrorText,
  useToast,
  type Column,
  type MenuItem,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useBranchAction, useBranches, useSaveBranch, type Branch, type BranchAction, type BranchInput, type BranchUser } from './data';
import { fieldPathsOf, isPhone, textOrNull } from './format';
import { DESK, Ltr, SettingsNav } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './settings.css';

const FILTERS = ['q', 'is_active'] as const;
type StatusFilter = 'all' | 'true' | 'false';

export function BranchesPage() {
  const { t } = useI18n();
  const { can, refresh } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const url = useListUrl(FILTERS);
  const { values } = url;
  const status: StatusFilter = values.is_active === 'true' || values.is_active === 'false' ? values.is_active : 'all';
  const mayManage = can('settings.manage');
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  const [blocked, setBlocked] = useState<{ branch: Branch; users: BranchUser[] } | null>(null);
  usePageTitle(t('settings.branches.title'));

  const branches = useBranches({ q: values.q, is_active: status === 'all' ? undefined : status === 'true', limit: url.limit, offset: url.offset });
  const act = useBranchAction();
  const filtered = url.count(FILTERS) > 0;

  const run = async (branch: Branch, action: BranchAction) => {
    if (action !== 'activate') {
      const sure = await confirm({
        title: t(`settings.branches.${action}.title`, { name: branch.name }),
        message: t(`settings.branches.${action}.message`),
        confirmLabel: t(`settings.branches.${action}`),
        tone: action === 'deactivate' ? 'danger' : 'primary',
        confirmIcon: action === 'deactivate' ? 'block' : 'agency',
      });
      if (!sure) return;
    }
    act.mutate(
      { id: branch.id, action },
      {
        onSuccess: (saved) => {
          toast.success(t(`settings.branches.${action}.done`, { name: saved.name }));
          // The branch chooser of the shell reads the session: load it again so it follows.
          void refresh();
        },
        onError: (error) => {
          const users = isApiError(error) && error.code === 'branch_has_users' ? (error.details as { users?: BranchUser[] } | null)?.users : undefined;
          if (users && users.length > 0) setBlocked({ branch, users });
          else toast.error(error);
        },
      },
    );
  };

  const actionsOf = (branch: Branch): MenuItem[] => [
    { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setEditing(branch) },
    { id: 'head_office', label: t('settings.branches.head_office'), icon: 'agency', hidden: branch.is_head_office || !branch.is_active, onSelect: () => void run(branch, 'head_office') },
    { type: 'separator' },
    branch.is_active
      ? { id: 'deactivate', label: t('settings.branches.deactivate'), icon: 'block', tone: 'danger', onSelect: () => void run(branch, 'deactivate') }
      : { id: 'activate', label: t('settings.branches.activate'), icon: 'check', onSelect: () => void run(branch, 'activate') },
  ];

  const columns: Column<Branch>[] = [
    {
      key: 'name',
      header: t('common.name'),
      primary: true,
      render: (branch) => (
        <span className="settings-name">
          <span className="settings-name__main">
            {branch.name}
            {branch.is_head_office ? <Badge tone="info">{t('settings.branches.is_head_office')}</Badge> : null}
          </span>
        </span>
      ),
    },
    { key: 'code', header: t('settings.branches.code'), render: (branch) => <Ltr>{branch.code}</Ltr> },
    { key: 'city', header: t('common.city'), hideOnNarrow: true },
    { key: 'phone', header: t('common.phone'), hideOnNarrow: true, render: (branch) => <Ltr>{branch.phone}</Ltr> },
    { key: 'active_user_count', header: t('settings.branches.users'), numeric: true },
    {
      key: 'is_active',
      header: t('common.status'),
      render: (branch) => (
        <StatusPill tone={branch.is_active ? 'ok' : 'neutral'} icon={branch.is_active ? 'check' : 'block'}>
          {t(branch.is_active ? 'settings.branches.active' : 'settings.branches.inactive')}
        </StatusPill>
      ),
    },
    ...(mayManage
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (branch) => <Menu label={t('settings.branches.actions_for', { name: branch.name })} items={actionsOf(branch)} align="end" />,
          } satisfies Column<Branch>,
        ]
      : []),
  ];

  const newButton = (variant: 'primary' | 'secondary') =>
    mayManage ? (
      <Button variant={variant} icon="add" onClick={() => setEditing('new')}>
        {t('settings.branches.new')}
      </Button>
    ) : undefined;

  return (
    <>
      <PageHeader title={t('settings.branches.title')} subtitle={branches.data ? t('settings.branches.count', { count: branches.data.total }) : t('settings.branches.subtitle')} actions={newButton('primary')}>
        <SettingsNav />
        <div className="settings-toolbar">
          <div className="settings-toolbar__search">
            <SearchInput value={values.q} onChange={(q) => url.set({ q })} placeholder={t('settings.branches.search')} aria-label={t('settings.branches.search')} autoFocus={DESK} />
          </div>
          <Segmented<StatusFilter>
            aria-label={t('common.status')}
            size="sm"
            value={status}
            onChange={(next) => url.set({ is_active: next === 'all' ? null : next })}
            options={[
              { value: 'all', label: t('common.all') },
              { value: 'true', label: t('settings.branches.filter_active') },
              { value: 'false', label: t('settings.branches.filter_inactive') },
            ]}
          />
        </div>
      </PageHeader>

      <QueryState query={branches} isEmpty={(list) => list.total === 0 && !filtered} empty={<EmptyState icon="branch" title={t('settings.branches.empty')} description={mayManage ? t('settings.branches.empty_hint') : undefined} action={newButton('secondary')} />}>
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} />}>
            <Table
              caption={t('settings.branches.title')}
              columns={columns}
              rows={list.items}
              rowKey={(branch) => branch.id}
              loading={branches.isFetching || act.isPending}
              empty={<EmptyState compact icon="search" title={t('common.no_results')} description={t('settings.branches.no_match')} />}
            />
          </Card>
        )}
      </QueryState>

      {editing ? (
        <BranchForm
          branch={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      ) : null}

      {blocked ? (
        <Modal
          open
          onClose={() => setBlocked(null)}
          title={t('settings.branches.blocked.title', { name: blocked.branch.name })}
          description={t('settings.branches.blocked.message')}
          footer={
            <>
              <Button onClick={() => setBlocked(null)}>{t('common.close')}</Button>
              {can('users.manage') ? (
                <Button variant="primary" icon="users" to={`/settings/users?branch_id=${blocked.branch.id}`}>
                  {t('settings.branches.blocked.see_users')}
                </Button>
              ) : null}
            </>
          }
        >
          <Table
            caption={t('settings.branches.users')}
            dense
            columns={[
              { key: 'full_name', header: t('common.full_name'), primary: true },
              { key: 'email', header: t('common.email'), render: (user) => <Ltr>{user.email}</Ltr> },
              {
                key: 'why',
                header: t('settings.branches.blocked.why'),
                render: (user) => [user.home_branch ? t('settings.branches.blocked.home') : null, user.role_limited_here ? t('settings.branches.blocked.role') : null].filter(Boolean).join(' · '),
              },
            ]}
            rows={blocked.users}
            rowKey={(user) => user.id}
          />
        </Modal>
      ) : null}
    </>
  );
}

type Values = Record<keyof BranchInput, string>;
type Errors = Partial<Record<keyof BranchInput, string>>;

function BranchForm({ branch, onClose, onSaved }: { branch: Branch | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const save = useSaveBranch(branch?.id);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [values, setValues] = useState<Values>({ code: branch?.code ?? '', name: branch?.name ?? '', city: branch?.city ?? '', address: branch?.address ?? '', phone: branch?.phone ?? '' });
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);

  const set = (name: keyof Values, value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (values.code.trim() === '') found.code = t('common.field.required');
    else if (!/^[A-Z0-9][A-Z0-9_-]{0,11}$/.test(values.code.trim())) found.code = t('settings.branches.error.code');
    if (values.name.trim() === '') found.name = t('common.field.required');
    if (values.phone.trim() !== '' && !isPhone(values.phone)) found.phone = t('common.field.invalid_phone');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;

    const input: BranchInput = { code: values.code.trim(), name: values.name.trim(), city: textOrNull(values.city), address: textOrNull(values.address), phone: textOrNull(values.phone) };
    save.mutate(
      { input, idempotencyKey },
      {
        onSuccess: (saved) => {
          toast.success(t(branch ? 'common.saved' : 'settings.branches.created', { name: saved.name }));
          onSaved();
        },
        onError: (error) => {
          const mapped: Errors = {};
          for (const path of fieldPathsOf(error)) {
            if (path === 'code') mapped.code = t('settings.branches.error.code');
            else if (path === 'phone') mapped.phone = t('common.field.invalid_phone');
          }
          // 409: the code is the one thing two branches may not share.
          if (isApiError(error) && error.code === 'duplicate') mapped.code = t('settings.branches.error.code_taken');
          setErrors(mapped);
          setFailure(mapped.code && isApiError(error) && error.code === 'duplicate' ? null : say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      title={branch ? t('settings.branches.edit_title', { name: branch.name }) : t('settings.branches.new')}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('common.name')} error={errors.name} required>
            <Input name="name" data-autofocus value={values.name} onValueChange={(value) => set('name', value)} maxLength={120} autoComplete="off" />
          </Field>
          <Field label={t('settings.branches.code')} error={errors.code} hint={t('settings.branches.code.help')} required>
            <Input name="code" dir="ltr" value={values.code} onValueChange={(value) => set('code', value.toUpperCase())} maxLength={12} autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label={t('common.city')} error={errors.city}>
            <Input name="city" value={values.city} onValueChange={(value) => set('city', value)} maxLength={100} />
          </Field>
          <Field label={t('common.phone')} error={errors.phone}>
            <Input name="phone" type="tel" dir="ltr" value={values.phone} onValueChange={(value) => set('phone', value)} maxLength={40} />
          </Field>
          <Field label={t('common.address')} error={errors.address} span="full">
            <Input name="address" value={values.address} onValueChange={(value) => set('address', value)} maxLength={300} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
