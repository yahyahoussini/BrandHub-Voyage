// /settings/users: who may sign in to the agency, with which roles and in which branches. A user is never deleted (bookings,
// receipts and the journal name them): the account is deactivated. A new account and a reset answer a one-time password,
// shown once here and never again.
import { useId, useState, type FormEvent } from 'react';
import { LOCALES, type Locale } from '@voyage/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  Menu,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  Select,
  StatusPill,
  Table,
  enumKey,
  isApiError,
  useConfirm,
  useErrorText,
  useToast,
  type Column,
  type MenuItem,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import {
  useAllBranches,
  useCreateUser,
  useResetPassword,
  useRevokeSessions,
  useRoles,
  useSetUserRoles,
  useUpdateUser,
  useUsers,
  type Branch,
  type Role,
  type RoleAssignment,
  type User,
  type UserInput,
} from './data';
import { fieldPathsOf, isEmail, isPhone, textOrNull } from './format';
import { DESK, Ltr, SettingsNav, roleName } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './settings.css';

const FILTERS = ['q', 'is_active', 'branch_id', 'role_id'] as const;
type StatusFilter = 'all' | 'true' | 'false';

/** The owner role is held for every branch: the server refuses to limit it. */
const isOwnerRole = (role: Pick<Role, 'code' | 'is_system'> | undefined) => role !== undefined && role.is_system && role.code === 'owner';

export function UsersPage() {
  const { t, lang } = useI18n();
  const { user: me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const url = useListUrl(FILTERS);
  const { values } = url;
  const status: StatusFilter = values.is_active === 'true' || values.is_active === 'false' ? values.is_active : 'all';
  const [dialog, setDialog] = useState<{ kind: 'invite' } | { kind: 'profile' | 'roles'; user: User } | null>(null);
  const [password, setPassword] = useState<{ name: string; email: string; password: string } | null>(null);
  usePageTitle(t('settings.users.title'));

  const users = useUsers({ q: values.q, is_active: status === 'all' ? undefined : status === 'true', branch_id: values.branch_id, role_id: values.role_id, limit: url.limit, offset: url.offset });
  const branches = useAllBranches();
  const roles = useRoles();
  const update = useUpdateUser();
  const reset = useResetPassword();
  const revoke = useRevokeSessions();
  const filtered = url.count(FILTERS) > 0;
  const branchName = (id: string | null) => branches.data?.find((branch) => branch.id === id)?.name ?? '…';

  const setActive = async (user: User, active: boolean) => {
    if (!active) {
      const sure = await confirm({ title: t('settings.users.deactivate_title', { name: user.full_name }), message: t('settings.users.deactivate_message'), confirmLabel: t('settings.users.deactivate'), tone: 'danger', confirmIcon: 'user-off' });
      if (!sure) return;
    }
    update.mutate(
      { id: user.id, patch: { is_active: active } },
      { onSuccess: () => toast.success(t(active ? 'settings.users.activated' : 'settings.users.deactivated', { name: user.full_name })), onError: (error) => toast.error(error) },
    );
  };

  const resetPassword = async (user: User) => {
    const sure = await confirm({ title: t('settings.users.reset_title', { name: user.full_name }), message: t('settings.users.reset_message'), confirmLabel: t('settings.users.reset'), confirmIcon: 'key' });
    if (!sure) return;
    reset.mutate(user.id, { onSuccess: (answer) => setPassword({ name: user.full_name, email: answer.email, password: answer.temporary_password }), onError: (error) => toast.error(error) });
  };

  const revokeSessions = async (user: User) => {
    const sure = await confirm({ title: t('settings.users.revoke_title', { name: user.full_name }), message: t('settings.users.revoke_message'), confirmLabel: t('settings.users.revoke'), confirmIcon: 'sign-out' });
    if (!sure) return;
    revoke.mutate(user.id, { onSuccess: (answer) => toast.success(t('settings.users.revoked', { count: answer.revoked })), onError: (error) => toast.error(error) });
  };

  const actionsOf = (user: User): MenuItem[] => {
    const self = user.id === me.id;
    return [
      { id: 'profile', label: t('settings.users.edit'), icon: 'edit', onSelect: () => setDialog({ kind: 'profile', user }) },
      { id: 'roles', label: t('settings.users.edit_roles'), icon: 'shield', onSelect: () => setDialog({ kind: 'roles', user }) },
      { type: 'separator' },
      { id: 'reset', label: t('settings.users.reset'), icon: 'key', hidden: self || !user.is_active, onSelect: () => void resetPassword(user) },
      { id: 'revoke', label: t('settings.users.revoke'), icon: 'sign-out', hidden: self || user.active_session_count === 0, onSelect: () => void revokeSessions(user) },
      user.is_active
        ? { id: 'deactivate', label: t('settings.users.deactivate'), icon: 'user-off', tone: 'danger', hidden: self, onSelect: () => void setActive(user, false) }
        : { id: 'activate', label: t('settings.users.activate'), icon: 'user-check', onSelect: () => void setActive(user, true) },
    ];
  };

  const columns: Column<User>[] = [
    {
      key: 'full_name',
      header: t('common.full_name'),
      primary: true,
      render: (user) => (
        <span className="settings-name">
          <span className="settings-name__main">
            {user.full_name}
            {user.id === me.id ? <Badge tone="info">{t('settings.users.you')}</Badge> : null}
          </span>
          <span className="settings-name__sub">
            <Ltr>{user.email}</Ltr>
          </span>
        </span>
      ),
    },
    {
      key: 'roles',
      header: t('settings.users.roles'),
      render: (user) =>
        user.roles.length === 0 ? (
          <span className="bv-muted">{t('settings.users.no_role')}</span>
        ) : (
          <span className="settings-roles-cell">
            {user.roles.map((held) => {
              const role = roles.data?.find((one) => one.id === held.role_id);
              const name = role ? roleName(role, lang) : held.name;
              return <Badge key={`${held.role_id}:${held.branch_id ?? 'all'}`}>{held.branch_id ? `${name} · ${branchName(held.branch_id)}` : name}</Badge>;
            })}
          </span>
        ),
    },
    { key: 'branch_id', header: t('settings.users.home_branch'), hideOnNarrow: true, render: (user) => (user.branch_id ? branchName(user.branch_id) : <span className="bv-muted">{t('settings.users.no_branch')}</span>) },
    {
      key: 'last_login_at',
      header: t('settings.users.last_login'),
      hideOnNarrow: true,
      render: (user) => (
        <span className="settings-name">
          {user.last_login_at ? <DateText value={user.last_login_at} format="datetime" /> : <span className="bv-muted">{t('settings.users.never')}</span>}
          {user.active_session_count > 0 ? <span className="settings-name__sub">{t('settings.users.sessions', { count: user.active_session_count })}</span> : null}
        </span>
      ),
    },
    {
      key: 'is_active',
      header: t('common.status'),
      render: (user) => (
        <span className="settings-roles-cell">
          <StatusPill tone={user.is_active ? 'ok' : 'neutral'} icon={user.is_active ? 'check' : 'block'}>
            {t(user.is_active ? 'settings.users.active' : 'settings.users.inactive')}
          </StatusPill>
          {user.is_active && user.locked_until && new Date(user.locked_until).getTime() > Date.now() ? (
            <StatusPill tone="danger" icon="lock">
              {t('settings.users.locked')}
            </StatusPill>
          ) : null}
          {user.is_active && user.must_change_password ? (
            <StatusPill tone="warn" icon="key">
              {t('settings.users.must_change')}
            </StatusPill>
          ) : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (user) => <Menu label={t('settings.users.actions_for', { name: user.full_name })} items={actionsOf(user)} align="end" disabled={update.isPending || reset.isPending || revoke.isPending} />,
    },
  ];

  const inviteButton = (variant: 'primary' | 'secondary') => (
    <Button variant={variant} icon="user-add" onClick={() => setDialog({ kind: 'invite' })}>
      {t('settings.users.invite')}
    </Button>
  );

  return (
    <>
      <PageHeader title={t('settings.users.title')} subtitle={users.data ? t('settings.users.count', { count: users.data.total }) : t('settings.users.subtitle')} actions={inviteButton('primary')}>
        <SettingsNav />
        <div className="settings-toolbar">
          <div className="settings-toolbar__search">
            <SearchInput value={values.q} onChange={(q) => url.set({ q })} placeholder={t('settings.users.search')} aria-label={t('settings.users.search')} autoFocus={DESK} />
          </div>
          <Segmented<StatusFilter>
            aria-label={t('common.status')}
            size="sm"
            value={status}
            onChange={(next) => url.set({ is_active: next === 'all' ? null : next })}
            options={[
              { value: 'all', label: t('common.all') },
              { value: 'true', label: t('settings.users.filter_active') },
              { value: 'false', label: t('settings.users.filter_inactive') },
            ]}
          />
          <Select
            size="sm"
            aria-label={t('common.branch')}
            value={values.branch_id}
            onChange={(branch_id) => url.set({ branch_id })}
            placeholder={t('settings.users.all_branches')}
            options={(branches.data ?? []).map((branch) => ({ value: branch.id, label: branch.name }))}
          />
          <Select
            size="sm"
            aria-label={t('settings.users.role')}
            value={values.role_id}
            onChange={(role_id) => url.set({ role_id })}
            placeholder={t('settings.users.all_roles')}
            options={(roles.data ?? []).map((role) => ({ value: role.id, label: roleName(role, lang) }))}
          />
          {filtered ? (
            <Button variant="ghost" size="sm" icon="reset" onClick={url.reset}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <QueryState query={users} isEmpty={(list) => list.total === 0 && !filtered} empty={<EmptyState icon="users" title={t('settings.users.empty')} action={inviteButton('secondary')} />}>
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} />}>
            <Table
              caption={t('settings.users.title')}
              columns={columns}
              rows={list.items}
              rowKey={(user) => user.id}
              loading={users.isFetching}
              empty={<EmptyState compact icon="search" title={t('common.no_results')} description={t('settings.users.no_match')} />}
            />
          </Card>
        )}
      </QueryState>

      {dialog?.kind === 'invite' ? (
        <InviteForm
          branches={branches.data ?? []}
          roles={roles.data ?? []}
          onClose={() => setDialog(null)}
          onCreated={(created) => {
            setDialog(null);
            setPassword({ name: created.full_name, email: created.email, password: created.temporary_password });
          }}
        />
      ) : null}
      {dialog?.kind === 'profile' ? <ProfileForm user={dialog.user} branches={branches.data ?? []} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'roles' ? <RolesForm user={dialog.user} branches={branches.data ?? []} roles={roles.data ?? []} onClose={() => setDialog(null)} /> : null}
      {password ? <PasswordModal {...password} onClose={() => setPassword(null)} /> : null}
    </>
  );
}

// --- The pieces of the forms ---------------------------------------------------------------------------------------------

/** The choices of a home branch: the active branches, plus the one already set if it has been deactivated since. */
function branchOptions(branches: Branch[], keep: string | null) {
  return branches.filter((branch) => branch.is_active || branch.id === keep).map((branch) => ({ value: branch.id, label: branch.name }));
}

const localeOptions = (t: (key: string) => string) => LOCALES.map((value) => ({ value, label: t(enumKey('locale', value)) }));

interface Row extends RoleAssignment {
  key: number;
}

let nextRowKey = 1;
const toRows = (assignments: RoleAssignment[]): Row[] => assignments.map((assignment) => ({ ...assignment, key: nextRowKey++ }));

/** Checks the rows before sending: each names a role, and no role is given twice for the same branch. */
function checkRows(rows: Row[], t: (key: string) => string): Record<number, string> {
  const errors: Record<number, string> = {};
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.role_id === '') errors[row.key] = t('common.field.required');
    const pair = `${row.role_id}:${row.branch_id ?? 'all'}`;
    if (row.role_id !== '' && seen.has(pair)) errors[row.key] = t('settings.users.role_twice');
    seen.add(pair);
  }
  return errors;
}

function Assignments({ rows, onChange, roles, branches, errors }: { rows: Row[]; onChange: (rows: Row[]) => void; roles: Role[]; branches: Branch[]; errors: Record<number, string> }) {
  const { t, lang } = useI18n();
  const change = (key: number, patch: Partial<RoleAssignment>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  return (
    <div className="bv-stack bv-stack--sm">
      <ul className="settings-assignments">
        {rows.map((row) => {
          const role = roles.find((one) => one.id === row.role_id);
          const owner = isOwnerRole(role);
          return (
            <li key={row.key} className="settings-assignment">
              <Field label={t('settings.users.role')} error={errors[row.key]} required>
                <Select
                  value={row.role_id}
                  onChange={(roleId) => change(row.key, isOwnerRole(roles.find((one) => one.id === roleId)) ? { role_id: roleId, branch_id: null } : { role_id: roleId })}
                  placeholder={t('common.select')}
                  options={roles.map((one) => ({ value: one.id, label: roleName(one, lang) }))}
                />
              </Field>
              <Field label={t('settings.users.role_branch')}>
                <Select
                  value={row.branch_id ?? 'all'}
                  onChange={(value) => change(row.key, { branch_id: value === 'all' || value === '' ? null : value })}
                  disabled={owner}
                  options={[{ value: 'all', label: t('settings.users.all_branches') }, ...branchOptions(branches, row.branch_id)]}
                />
              </Field>
              <IconButton icon="remove" label={t('settings.users.remove_role')} onClick={() => onChange(rows.filter((one) => one.key !== row.key))} />
            </li>
          );
        })}
      </ul>
      {rows.length === 0 ? <Alert tone="warn">{t('settings.users.no_role_warning')}</Alert> : null}
      <div>
        <Button size="sm" icon="add" onClick={() => onChange([...rows, { key: nextRowKey++, role_id: '', branch_id: null }])}>
          {t('settings.users.add_role')}
        </Button>
      </div>
    </div>
  );
}

type ProfileValues = { full_name: string; phone: string; locale: Locale; branch_id: string };
type ProfileErrors = Partial<Record<keyof ProfileValues | 'email', string>>;

function checkProfile(values: ProfileValues, t: (key: string) => string): ProfileErrors {
  const found: ProfileErrors = {};
  const name = values.full_name.trim();
  if (name.length < 2 || name.length > 120) found.full_name = t('settings.users.name_invalid');
  if (values.phone.trim() !== '' && !isPhone(values.phone)) found.phone = t('common.field.invalid_phone');
  return found;
}

function profileInput(values: ProfileValues): UserInput {
  return { full_name: values.full_name.trim(), phone: textOrNull(values.phone), locale: values.locale, branch_id: values.branch_id === '' ? null : values.branch_id };
}

/** Field errors of a 400 `validation` in this page's words; the paths the server names are the body's. */
function mapProfileErrors(error: unknown, t: (key: string) => string): ProfileErrors {
  const mapped: ProfileErrors = {};
  for (const path of fieldPathsOf(error)) {
    if (path === 'email') mapped.email = t('common.field.invalid_email');
    else if (path === 'full_name') mapped.full_name = t('settings.users.name_invalid');
    else if (path === 'phone') mapped.phone = t('common.field.invalid_phone');
  }
  if (isApiError(error) && error.code === 'duplicate') mapped.email = t('settings.users.email_taken');
  return mapped;
}

function ProfileFields({ values, set, errors, branches, keepBranch }: { values: ProfileValues; set: <K extends keyof ProfileValues>(name: K, value: ProfileValues[K]) => void; errors: ProfileErrors; branches: Branch[]; keepBranch: string | null }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('common.full_name')} error={errors.full_name} required>
        <Input value={values.full_name} onValueChange={(value) => set('full_name', value)} maxLength={120} autoComplete="off" />
      </Field>
      <Field label={t('common.phone')} error={errors.phone}>
        <Input type="tel" dir="ltr" value={values.phone} onValueChange={(value) => set('phone', value)} maxLength={40} autoComplete="off" />
      </Field>
      <Field label={t('settings.users.language')}>
        <Select<Locale> value={values.locale} onChange={(value) => value !== '' && set('locale', value)} options={localeOptions(t)} />
      </Field>
      <Field label={t('settings.users.home_branch')} error={errors.branch_id}>
        <Select value={values.branch_id} onChange={(value) => set('branch_id', value)} placeholder={t('settings.users.no_branch')} options={branchOptions(branches, keepBranch)} />
      </Field>
    </>
  );
}

function InviteForm({ branches, roles, onClose, onCreated }: { branches: Branch[]; roles: Role[]; onClose: () => void; onCreated: (created: User & { temporary_password: string }) => void }) {
  const { t } = useI18n();
  const { agency } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const create = useCreateUser();
  const [email, setEmail] = useState('');
  const [values, setValues] = useState<ProfileValues>({ full_name: '', phone: '', locale: agency.default_locale, branch_id: '' });
  const [rows, setRows] = useState<Row[]>([]);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const set = <K extends keyof ProfileValues>(name: K, value: ProfileValues[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = checkProfile(values, t);
    if (email.trim() === '') found.email = t('common.field.required');
    else if (!isEmail(email)) found.email = t('common.field.invalid_email');
    const badRows = checkRows(rows, t);
    setErrors(found);
    setRowErrors(badRows);
    setFailure(null);
    if (Object.keys(found).length > 0 || Object.keys(badRows).length > 0) return;

    create.mutate(
      { ...profileInput(values), email: email.trim().toLowerCase(), roles: rows.map(({ role_id, branch_id }) => ({ role_id, branch_id })) },
      {
        onSuccess: (created) => {
          toast.success(t('settings.users.invited', { name: created.full_name }));
          onCreated(created);
        },
        onError: (error) => {
          const mapped = mapProfileErrors(error, t);
          setErrors(mapped);
          setFailure(Object.keys(mapped).length > 0 ? null : say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!create.isPending}
      size="lg"
      title={t('settings.users.invite')}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="user-add" loading={create.isPending}>
            {t('settings.users.invite')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate aria-label={t('settings.users.invite')}>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('common.email')} error={errors.email} required span="full">
            <Input
              type="email"
              dir="ltr"
              data-autofocus
              value={email}
              onValueChange={(value) => {
                setEmail(value);
                setErrors((before) => ({ ...before, email: undefined }));
              }}
              maxLength={200}
              autoComplete="off"
            />
          </Field>
          <ProfileFields values={values} set={set} errors={errors} branches={branches} keepBranch={null} />
        </FormGrid>
        <Field label={t('settings.users.roles')} hint={t('settings.users.roles_hint')} group>
          <Assignments rows={rows} onChange={setRows} roles={roles} branches={branches} errors={rowErrors} />
        </Field>
      </form>
    </Modal>
  );
}

function ProfileForm({ user, branches, onClose }: { user: User; branches: Branch[]; onClose: () => void }) {
  const { t } = useI18n();
  const { user: me, refresh } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const update = useUpdateUser();
  const [email, setEmail] = useState(user.email);
  const [values, setValues] = useState<ProfileValues>({ full_name: user.full_name, phone: user.phone ?? '', locale: user.locale, branch_id: user.branch_id ?? '' });
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [failure, setFailure] = useState<string | null>(null);

  const set = <K extends keyof ProfileValues>(name: K, value: ProfileValues[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = checkProfile(values, t);
    const address = email.trim().toLowerCase();
    if (address === '') found.email = t('common.field.required');
    else if (!isEmail(address)) found.email = t('common.field.invalid_email');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    const whole = profileInput(values);
    const before: UserInput = { full_name: user.full_name, phone: user.phone, locale: user.locale, branch_id: user.branch_id };
    const patch: Partial<UserInput> & { email?: string } = Object.fromEntries(Object.entries(whole).filter(([key, value]) => value !== before[key as keyof UserInput]));
    // The address is sent only when it changes: the server then checks that the caller may re-address this account.
    if (address !== user.email) patch.email = address;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    update.mutate(
      { id: user.id, patch },
      {
        onSuccess: (saved) => {
          toast.success(t('common.saved'));
          // One's own name, address, language or branch is part of the session.
          if (saved.id === me.id) void refresh();
          onClose();
        },
        onError: (error) => {
          const mapped = mapProfileErrors(error, t);
          setErrors(mapped);
          setFailure(Object.keys(mapped).length > 0 ? null : say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!update.isPending}
      title={t('settings.users.edit_title', { name: user.full_name })}
      description={<Ltr>{user.email}</Ltr>}
      footer={
        <>
          <Button onClick={onClose} disabled={update.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={update.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate aria-label={t('settings.users.edit_title', { name: user.full_name })}>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('common.email')} error={errors.email} hint={t('settings.users.email_hint')} required span="full">
            <Input
              type="email"
              dir="ltr"
              value={email}
              onValueChange={(value) => {
                setEmail(value);
                setErrors((before) => ({ ...before, email: undefined }));
              }}
              maxLength={200}
              autoComplete="off"
            />
          </Field>
          <ProfileFields values={values} set={set} errors={errors} branches={branches} keepBranch={user.branch_id} />
        </FormGrid>
      </form>
    </Modal>
  );
}

function RolesForm({ user, branches, roles, onClose }: { user: User; branches: Branch[]; roles: Role[]; onClose: () => void }) {
  const { t } = useI18n();
  const { user: me, refresh } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const save = useSetUserRoles();
  const [rows, setRows] = useState<Row[]>(() => toRows(user.roles.map(({ role_id, branch_id }) => ({ role_id, branch_id }))));
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const bad = checkRows(rows, t);
    setRowErrors(bad);
    setFailure(null);
    if (Object.keys(bad).length > 0) return;
    save.mutate(
      { id: user.id, roles: rows.map(({ role_id, branch_id }) => ({ role_id, branch_id })) },
      {
        onSuccess: () => {
          toast.success(t('settings.users.roles_saved', { name: user.full_name }));
          // One's own roles are one's rights: the session reads them again.
          if (user.id === me.id) void refresh();
          onClose();
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      size="lg"
      title={t('settings.users.roles_title', { name: user.full_name })}
      description={t('settings.users.roles_hint')}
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
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate aria-label={t('settings.users.roles_title', { name: user.full_name })}>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <Assignments rows={rows} onChange={setRows} roles={roles} branches={branches} errors={rowErrors} />
      </form>
    </Modal>
  );
}

/** The one-time password, shown once: the server keeps only its hash. */
function PasswordModal({ name, email, password, onClose }: { name: string; email: string; password: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const copy = () => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard) {
      toast.warning(t('settings.users.copy_failed'));
      return;
    }
    clipboard.writeText(password).then(
      () => toast.success(t('common.copied')),
      () => toast.warning(t('settings.users.copy_failed')),
    );
  };
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={false}
      title={t('settings.users.password_title', { name })}
      description={t('settings.users.password_message')}
      footer={
        <Button variant="primary" icon="check" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="bv-stack bv-stack--sm">
        <p className="bv-muted">{t('settings.users.password_for', { email })}</p>
        <div className="settings-password" aria-label={t('settings.users.password_label')} role="group">
          <span className="settings-password__value" dir="ltr">
            {password}
          </span>
          <Button icon="copy" onClick={copy}>
            {t('common.copy')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
