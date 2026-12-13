// /settings/roles: bundles of rights. The standard roles of the product are read-only (they can be duplicated); the agency
// adds its own beside them. Whoever manages users reads them; only whoever manages the agency creates, changes or deletes one.
import { useId, useState, type FormEvent } from 'react';
import type { Permission } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Field,
  FormGrid,
  Icon,
  Input,
  Menu,
  Modal,
  PageHeader,
  QueryState,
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
import { useDeleteRole, usePermissionGroups, useRoles, useSaveRole, type PermissionGroup, type Role, type RoleInput } from './data';
import { fieldPathsOf, textOrNull } from './format';
import { Ltr, SettingsNav, labelOf, roleName } from './parts';
import './settings.css';

type Dialog = { kind: 'view'; role: Role } | { kind: 'edit'; role: Role } | { kind: 'new'; from: Role | null };

export function RolesPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const roles = useRoles();
  const groups = usePermissionGroups();
  const remove = useDeleteRole();
  const mayManage = can('settings.manage');
  const mayOpenUsers = can('users.manage');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  usePageTitle(t('settings.roles.title'));

  const deleteRole = async (role: Role) => {
    const name = roleName(role, lang);
    const sure = await confirm({ title: t('settings.roles.delete_title', { name }), message: t('settings.roles.delete_message'), confirmLabel: t('settings.roles.delete'), tone: 'danger', confirmIcon: 'delete' });
    if (!sure) return;
    remove.mutate(role.id, { onSuccess: () => toast.success(t('settings.roles.deleted', { name })), onError: (error) => toast.error(error) });
  };

  const open = (role: Role) => setDialog(mayManage && !role.is_system ? { kind: 'edit', role } : { kind: 'view', role });

  const actionsOf = (role: Role): MenuItem[] => [
    { id: 'view', label: t('settings.roles.view'), icon: 'show', onSelect: () => setDialog({ kind: 'view', role }) },
    { id: 'edit', label: t('common.edit'), icon: 'edit', hidden: !mayManage || role.is_system, onSelect: () => setDialog({ kind: 'edit', role }) },
    { id: 'duplicate', label: t('settings.roles.duplicate'), icon: 'copy', hidden: !mayManage, onSelect: () => setDialog({ kind: 'new', from: role }) },
    { id: 'users', label: t('settings.roles.see_users'), icon: 'users', hidden: !mayOpenUsers || role.user_count === 0, to: `/settings/users?role_id=${role.id}` },
    { type: 'separator' },
    { id: 'delete', label: t('settings.roles.delete'), icon: 'delete', tone: 'danger', hidden: !mayManage || role.is_system, onSelect: () => void deleteRole(role) },
  ];

  const columns: Column<Role>[] = [
    {
      key: 'name',
      header: t('common.name'),
      primary: true,
      render: (role) => (
        <span className="settings-name">
          <span className="settings-name__main">{roleName(role, lang)}</span>
          <span className="settings-name__sub">
            <Ltr>{role.code}</Ltr>
          </span>
        </span>
      ),
    },
    {
      key: 'is_system',
      header: t('settings.roles.kind'),
      render: (role) => (role.is_system ? <Badge tone="info">{t('settings.roles.standard')}</Badge> : <Badge>{t('settings.roles.own')}</Badge>),
    },
    { key: 'permissions', header: t('settings.roles.rights'), numeric: true, render: (role) => t('settings.roles.rights_count', { count: role.permissions.length }) },
    {
      key: 'user_count',
      header: t('settings.roles.holders'),
      numeric: true,
      render: (role) =>
        mayOpenUsers && role.user_count > 0 ? (
          <AppLink to={`/settings/users?role_id=${role.id}`} onClick={(event) => event.stopPropagation()}>
            {role.user_count}
          </AppLink>
        ) : (
          role.user_count
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (role) => <Menu label={t('settings.roles.actions_for', { name: roleName(role, lang) })} items={actionsOf(role)} align="end" disabled={remove.isPending} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('settings.roles.title')}
        subtitle={roles.data ? t('settings.roles.count', { count: roles.data.length }) : t('settings.roles.subtitle')}
        actions={
          mayManage ? (
            <Button variant="primary" icon="add" onClick={() => setDialog({ kind: 'new', from: null })}>
              {t('settings.roles.new')}
            </Button>
          ) : undefined
        }
      >
        <SettingsNav />
      </PageHeader>

      <div className="bv-stack">
        {mayManage ? null : <Alert tone="info">{t('settings.roles.read_only_hint')}</Alert>}
        <QueryState query={roles} isEmpty={(list) => list.length === 0} empty={<EmptyState icon="shield" title={t('settings.roles.empty')} />}>
          {(list) => (
            <Card padding="none">
              <Table caption={t('settings.roles.title')} columns={columns} rows={list} rowKey={(role) => role.id} loading={roles.isFetching} onRowClick={open} />
            </Card>
          )}
        </QueryState>
      </div>

      {dialog?.kind === 'view' ? (
        <RoleView
          role={dialog.role}
          groups={groups.data}
          onClose={() => setDialog(null)}
          onDuplicate={mayManage ? () => setDialog({ kind: 'new', from: dialog.role }) : undefined}
        />
      ) : null}
      {dialog && dialog.kind !== 'view' ? (
        <QueryState query={groups}>
          {(loaded) => <RoleForm role={dialog.kind === 'edit' ? dialog.role : null} from={dialog.kind === 'new' ? dialog.from : null} groups={loaded} onClose={() => setDialog(null)} />}
        </QueryState>
      ) : null}
    </>
  );
}

/** The rights of a role, group by group: granted ones with a check, the others quieter with a cross. */
function RoleView({ role, groups, onClose, onDuplicate }: { role: Role; groups: PermissionGroup[] | undefined; onClose: () => void; onDuplicate?: () => void }) {
  const { t, lang } = useI18n();
  const granted = new Set<Permission>(role.permissions);
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={roleName(role, lang)}
      description={role.is_system ? t('settings.roles.system_hint') : t('settings.roles.rights_count', { count: role.permissions.length })}
      footer={
        <>
          <Button onClick={onClose}>{t('common.close')}</Button>
          {onDuplicate ? (
            <Button variant="primary" icon="copy" onClick={onDuplicate}>
              {t('settings.roles.duplicate')}
            </Button>
          ) : null}
        </>
      }
    >
      {groups === undefined ? null : (
        <div className="settings-rights">
          {groups.map((group) => (
            <fieldset key={group.id} className="settings-rights__group">
              <legend>{labelOf(group.label, lang)}</legend>
              <ul className="settings-rights__list">
                {group.permissions.map((right) => {
                  const has = granted.has(right.code);
                  return (
                    <li key={right.code} className={has ? 'settings-rights__item' : 'settings-rights__item settings-rights__item--off'}>
                      <Icon name={has ? 'check' : 'close'} size={18} label={t(has ? 'settings.roles.has_right' : 'settings.roles.lacks_right')} />
                      <span>{labelOf(right.label, lang)}</span>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
        </div>
      )}
    </Modal>
  );
}

type Values = { code: string; name: string; name_ar: string; name_en: string };
type Errors = Partial<Record<keyof Values, string>>;
const CODE_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

/** Creates a role (empty, or a copy of `from`) or changes one of the agency's own. */
function RoleForm({ role, from, groups, onClose }: { role: Role | null; from: Role | null; groups: PermissionGroup[]; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const save = useSaveRole(role?.id);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const source = role ?? from;
  const [values, setValues] = useState<Values>({
    code: role?.code ?? '',
    name: role ? role.name : from ? t('settings.roles.copy_name', { name: from.name }).slice(0, 80) : '',
    name_ar: role?.name_ar ?? '',
    name_en: role?.name_en ?? '',
  });
  const [rights, setRights] = useState<Set<Permission>>(() => new Set(source?.permissions ?? []));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  // A right the user does not hold cannot be given (the server refuses it); one the role already has may still be taken away.
  const mayGive = (right: Permission) => can(right) || rights.has(right);

  const set = (name: keyof Values, value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  const toggle = (codes: Permission[], on: boolean) =>
    setRights((before) => {
      const next = new Set(before);
      for (const code of codes) {
        if (on && can(code)) next.add(code);
        if (!on) next.delete(code);
      }
      return next;
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (!role && !CODE_PATTERN.test(values.code.trim())) found.code = t('settings.roles.code_invalid');
    if (values.name.trim() === '') found.name = t('common.field.required');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;

    // In the product's order, once each: the same order the server keeps.
    const permissions = groups.flatMap((group) => group.permissions.map((right) => right.code)).filter((code) => rights.has(code));
    const input: RoleInput = { name: values.name.trim(), name_ar: textOrNull(values.name_ar), name_en: textOrNull(values.name_en), permissions };
    save.mutate(
      { code: values.code.trim(), input, idempotencyKey },
      {
        onSuccess: (saved) => {
          toast.success(role ? t('common.saved') : t('settings.roles.created', { name: roleName(saved, lang) }));
          onClose();
        },
        onError: (error) => {
          const mapped: Errors = {};
          for (const path of fieldPathsOf(error)) {
            if (path === 'code') mapped.code = t('settings.roles.code_invalid');
            else if (path === 'name') mapped.name = t('common.field.required');
          }
          if (isApiError(error) && error.code === 'duplicate') mapped.code = t('settings.roles.code_taken');
          setErrors(mapped);
          setFailure(Object.keys(mapped).length > 0 ? null : say(error));
        },
      },
    );
  };

  const title = role ? t('settings.roles.edit_title', { name: roleName(role, lang) }) : t('settings.roles.new');
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      size="xl"
      title={title}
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
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate aria-label={title}>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('settings.roles.name_fr')} error={errors.name} required>
            <Input data-autofocus value={values.name} onValueChange={(value) => set('name', value)} maxLength={80} autoComplete="off" />
          </Field>
          {role ? (
            <Field label={t('settings.roles.code')}>
              <Input dir="ltr" value={role.code} readOnly />
            </Field>
          ) : (
            <Field label={t('settings.roles.code')} hint={t('settings.roles.code_help')} error={errors.code} required>
              <Input dir="ltr" value={values.code} onValueChange={(value) => set('code', value.toLowerCase())} maxLength={40} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </Field>
          )}
          <Field label={t('settings.roles.name_ar')} hint={t('settings.roles.name_hint')} error={errors.name_ar}>
            <Input dir="rtl" lang="ar" value={values.name_ar} onValueChange={(value) => set('name_ar', value)} maxLength={80} autoComplete="off" />
          </Field>
          <Field label={t('settings.roles.name_en')} hint={t('settings.roles.name_hint')} error={errors.name_en}>
            <Input dir="ltr" lang="en" value={values.name_en} onValueChange={(value) => set('name_en', value)} maxLength={80} autoComplete="off" />
          </Field>
        </FormGrid>

        <Field label={t('settings.roles.rights')} hint={rights.size === 0 ? t('settings.roles.no_rights') : t('settings.roles.rights_count', { count: rights.size })} group>
          <div className="settings-rights">
            {groups.map((group) => {
              const codes = group.permissions.map((right) => right.code);
              const held = codes.filter((code) => rights.has(code)).length;
              const groupName = labelOf(group.label, lang);
              return (
                <fieldset key={group.id} className="settings-rights__group">
                  <legend>{groupName}</legend>
                  <Checkbox
                    checked={held === codes.length}
                    indeterminate={held > 0 && held < codes.length}
                    onChange={(on) => toggle(codes, on)}
                    disabled={codes.every((code) => !mayGive(code))}
                    label={t('settings.roles.group_all', { group: groupName })}
                  />
                  <ul className="settings-rights__list">
                    {group.permissions.map((right) => (
                      <li key={right.code}>
                        <Checkbox
                          checked={rights.has(right.code)}
                          onChange={(on) => toggle([right.code], on)}
                          disabled={!mayGive(right.code)}
                          label={labelOf(right.label, lang)}
                          description={mayGive(right.code) ? undefined : t('settings.roles.not_yours')}
                        />
                      </li>
                    ))}
                  </ul>
                </fieldset>
              );
            })}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
