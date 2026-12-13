// The cash desks of the agency: which are open and by whom; a supervisor adds, renames, moves and switches them off.
import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Checkbox, DateText, EmptyState, Field, Input, Menu, Modal, QueryState, Select, StatusPill, Table, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { type CashDesk, useCashDesks, useSaveDesk } from '../data/cash';
import { fieldProblems, useSay } from '../lib';

export function DesksPanel({ onShowSession }: { onShowSession: (sessionId: string) => void }) {
  const { t } = useI18n();
  const { can, user } = useAuth();
  const toast = useToast();
  const say = useSay();
  const supervises = can('cash.supervise');
  const [withInactive, setWithInactive] = useState(false);
  const desks = useCashDesks(withInactive);
  const save = useSaveDesk();
  /** 'new', the desk being edited, or null when the form is closed. */
  const [editing, setEditing] = useState<CashDesk | 'new' | null>(null);

  const setActive = (desk: CashDesk, isActive: boolean) =>
    save.mutate(
      { id: desk.id, is_active: isActive },
      {
        onSuccess: () => toast.success(t(isActive ? 'money.desks.activated' : 'money.desks.deactivated', { name: desk.name })),
        onError: (error) => toast.error(say(error)),
      },
    );

  const columns: Column<CashDesk>[] = [
    { key: 'name', header: t('money.cash_desk'), primary: true },
    { key: 'branch_name', header: t('common.branch'), render: (desk) => desk.branch_name ?? '—' },
    {
      key: 'is_active',
      header: t('common.status'),
      render: (desk) => <StatusPill tone={desk.is_active ? 'ok' : 'neutral'}>{t(desk.is_active ? 'money.desks.active' : 'money.desks.inactive')}</StatusPill>,
    },
    {
      key: 'open_session',
      header: t('money.desks.session'),
      render: (desk) =>
        desk.open_session ? (
          <>
            {t('money.cash.opened_by', { name: desk.open_session.opened_by_name ?? '—' })}
            <span className="money-sub">
              <DateText value={desk.open_session.opened_at} format="datetime" />
            </span>
          </>
        ) : (
          t('money.desks.no_session')
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (desk) => {
        const session = desk.open_session;
        const maySee = session !== null && (supervises || session.opened_by === user.id);
        if (!supervises) {
          return maySee && session ? (
            <Button size="sm" icon="show" onClick={() => onShowSession(session.id)}>
              {t('money.cash.see_sheet')}
            </Button>
          ) : null;
        }
        return (
          <Menu
            label={t('money.desks.actions_for', { name: desk.name })}
            items={[
              { id: 'sheet', label: t('money.cash.see_sheet'), icon: 'show', onSelect: () => session && onShowSession(session.id), hidden: !session },
              { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setEditing(desk) },
              { id: 'off', label: t('money.desks.deactivate'), icon: 'block', tone: 'danger', onSelect: () => setActive(desk, false), hidden: !desk.is_active },
              { id: 'on', label: t('money.desks.activate'), icon: 'check', onSelect: () => setActive(desk, true), hidden: desk.is_active },
            ]}
          />
        );
      },
    },
  ];

  return (
    <div className="bv-stack">
      {supervises ? (
        <div className="bv-row bv-row--between">
          <Checkbox checked={withInactive} onChange={setWithInactive} label={t('money.desks.with_inactive')} />
          <Button icon="add" onClick={() => setEditing('new')}>
            {t('money.desks.add')}
          </Button>
        </div>
      ) : null}
      <QueryState
        query={desks}
        isEmpty={(list) => list.items.length === 0}
        empty={<EmptyState icon="cash-desk" title={t('money.cash.no_desk_title')} description={t(supervises ? 'money.desks.empty_supervisor' : 'money.cash.no_desk_text')} />}
      >
        {(list) => (
          <Card padding="none">
            <Table caption={t('money.cash.tab_desks')} columns={columns} rows={list.items} rowKey={(desk) => desk.id} loading={desks.isFetching} />
          </Card>
        )}
      </QueryState>
      {editing !== null ? <DeskForm key={editing === 'new' ? 'new' : editing.id} desk={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

const DESK_FIELDS = ['name', 'branch_id'] as const;

function DeskForm({ desk, onClose }: { desk: CashDesk | null; onClose: () => void }) {
  const { t } = useI18n();
  const { branches, user } = useAuth();
  const toast = useToast();
  const say = useSay();
  const save = useSaveDesk();
  const activeBranches = branches.filter((branch) => branch.is_active || branch.id === desk?.branch_id);
  const [name, setName] = useState(desk?.name ?? '');
  const [branchId, setBranchId] = useState(desk?.branch_id ?? user.branch_id ?? activeBranches[0]?.id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (name.trim() === '') found.name = t('common.field.required');
    if (activeBranches.length > 0 && branchId === '') found.branch_id = t('common.field.required');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0) return;
    save.mutate(
      { id: desk?.id, name: name.trim(), ...(branchId !== '' ? { branch_id: branchId } : {}) },
      {
        onSuccess: (saved) => {
          toast.success(t(desk ? 'money.desks.saved' : 'money.desks.added', { name: saved.name }));
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, DESK_FIELDS);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t(desk ? 'money.desks.edit_title' : 'money.desks.add_title')}
      size="sm"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-desk-form" variant="primary" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="money-desk-form" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('money.desks.name')} error={errors.name} hint={t('money.desks.name_hint')} required>
          <Input
            value={name}
            maxLength={80}
            data-autofocus
            onValueChange={(value) => {
              setName(value);
              setErrors((before) => ({ ...before, name: '' }));
            }}
          />
        </Field>
        {activeBranches.length > 0 ? (
          <Field label={t('common.branch')} error={errors.branch_id} required>
            <Select
              value={branchId}
              placeholder={t('common.select')}
              onChange={(value) => {
                setBranchId(value);
                setErrors((before) => ({ ...before, branch_id: '' }));
              }}
              options={activeBranches.map((branch) => ({ value: branch.id, label: branch.name }))}
            />
          </Field>
        ) : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
