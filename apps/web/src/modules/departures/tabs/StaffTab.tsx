// Staff: who accompanies the group — the group leader, the mourchid, guides, a doctor. Each one is a user of the
// agency, a person of the customer file, or simply a name and a phone number.
import { useState, type FormEvent } from 'react';
import { Alert, AsyncSelect, Badge, Button, Card, EmptyState, Field, FormGrid, IconButton, Input, Modal, Segmented, Select, Skeleton, Table, Textarea, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { STAFF_ROLES, loadPersons, useStaff, useUserDirectory, type DepartureDetail, type PersonOption, type Staff, type StaffInput, type StaffRole } from '../data';
import { fieldErrorsOf, useSay } from '../lib';
import { RemovePart } from './RemovePart';

type Identity = 'user' | 'person' | 'name';
const PHONE_PATTERN = /^[+0-9 ().-]{5,30}$/;

const personName = (person: Pick<PersonOption, 'first_name' | 'last_name'>): string => [person.first_name, person.last_name].filter(Boolean).join(' ');

function StaffDialog({ departure, staff, onClose }: { departure: DepartureDetail; staff: Staff | null; onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const { save } = useStaff(departure.id);
  const seesPersons = can('crm.read');
  const [role, setRole] = useState<StaffRole>(staff?.role ?? (departure.staff.some((other) => other.role === 'group_leader') ? 'mourchid' : 'group_leader'));
  const [identity, setIdentity] = useState<Identity>(staff?.user_id ? 'user' : staff?.person_id && seesPersons ? 'person' : staff ? 'name' : 'user');
  const [userId, setUserId] = useState(staff?.user_id ?? '');
  const [person, setPerson] = useState<PersonOption | null>(staff?.person_id ? { id: staff.person_id, first_name: staff.person_name, last_name: null, phone: null } : null);
  const [fullName, setFullName] = useState(staff?.full_name ?? '');
  const [phone, setPhone] = useState(staff?.phone ?? '');
  const [notes, setNotes] = useState(staff?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const directory = useUserDirectory(identity === 'user');
  const users = (directory.data ?? []).filter((user) => user.is_active || user.id === staff?.user_id);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (identity === 'user' && userId === '') found.user_id = t('common.field.required');
    if (identity === 'person' && !person) found.person_id = t('common.field.required');
    if (identity === 'name' && fullName.trim() === '') found.full_name = t('common.field.required');
    if (phone.trim() !== '' && !PHONE_PATTERN.test(phone.trim())) found.phone = t('common.field.invalid_phone');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    const input: StaffInput = {
      role,
      user_id: identity === 'user' ? userId : null,
      person_id: identity === 'person' ? (person?.id ?? null) : null,
      full_name: identity === 'name' ? fullName.trim() : null,
      phone: phone.trim() === '' ? null : phone.trim(),
      notes: notes.trim() === '' ? null : notes.trim(),
    };
    save.mutate(
      { partId: staff?.id, input },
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

  const identities: Identity[] = seesPersons ? ['user', 'person', 'name'] : ['user', 'name'];

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      title={staff ? t('departures.staff.edit') : t('departures.staff.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-staff" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="departures-staff" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('departures.staff.role')} error={errors.role} required>
            <Select<StaffRole> value={role} onChange={(value) => value !== '' && setRole(value)} options={STAFF_ROLES.map((value) => ({ value, label: t(`departures.staff.role.${value}`) }))} />
          </Field>
          <Field label={t('departures.staff.identity')} group span="full">
            <Segmented<Identity>
              value={identity}
              onChange={(next) => {
                setIdentity(next);
                setErrors({});
              }}
              options={identities.map((value) => ({ value, label: t(`departures.staff.identity.${value}`) }))}
            />
          </Field>
          {identity === 'user' ? (
            <Field label={t('departures.staff.user')} error={errors.user_id ?? (directory.isError ? say(directory.error) : undefined)} span="full" required>
              {directory.isPending ? <Skeleton variant="block" height={40} /> : <Select value={userId} onChange={setUserId} placeholder={t('departures.staff.user_placeholder')} options={users.map((user) => ({ value: user.id, label: user.full_name }))} />}
            </Field>
          ) : null}
          {identity === 'person' ? (
            <Field label={t('departures.staff.person')} hint={t('departures.staff.person_hint')} error={errors.person_id} span="full" required>
              <AsyncSelect<PersonOption>
                value={person}
                onChange={(chosen) => {
                  setPerson(chosen);
                  if (chosen?.phone && phone.trim() === '') setPhone(chosen.phone);
                }}
                load={loadPersons}
                getKey={(option) => option.id}
                getLabel={personName}
                renderOption={(option) => (
                  <span className="departures-option">
                    <span>{personName(option)}</span>
                    {option.phone ? (
                      <span className="bv-muted" dir="ltr">
                        {option.phone}
                      </span>
                    ) : null}
                  </span>
                )}
                leadingIcon="user"
                placeholder={t('departures.staff.person_placeholder')}
              />
            </Field>
          ) : null}
          {identity === 'name' ? (
            <Field label={t('common.full_name')} error={errors.full_name} span="full" required>
              <Input value={fullName} onValueChange={setFullName} maxLength={200} />
            </Field>
          ) : null}
          <Field label={t('common.phone')} hint={t('departures.staff.phone_hint')} error={errors.phone}>
            <Input value={phone} onValueChange={setPhone} type="tel" inputMode="tel" dir="ltr" maxLength={30} />
          </Field>
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={2000} rows={2} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

export function StaffTab({ departure, editable }: { departure: DepartureDetail; editable: boolean }) {
  const { t } = useI18n();
  const { remove } = useStaff(departure.id);
  const [dialog, setDialog] = useState<{ staff: Staff | null } | null>(null);
  const [removing, setRemoving] = useState<Staff | null>(null);
  const staff = [...departure.staff].sort((a, b) => STAFF_ROLES.indexOf(a.role) - STAFF_ROLES.indexOf(b.role));
  const nameOf = (member: Staff): string => member.display_name ?? t('departures.staff.unnamed');

  const columns: Column<Staff>[] = [
    { key: 'role', header: t('departures.staff.role'), render: (member) => <Badge tone={member.role === 'group_leader' || member.role === 'mourchid' ? 'info' : 'neutral'}>{t(`departures.staff.role.${member.role}`)}</Badge> },
    {
      key: 'display_name',
      header: t('common.name'),
      primary: true,
      render: (member) => (
        <span className="departures-two-lines">
          <span>{nameOf(member)}</span>
          <span className="bv-muted">{t(`departures.staff.source.${member.user_id ? 'user' : member.person_id ? 'person' : 'name'}`)}</span>
        </span>
      ),
    },
    {
      key: 'phone',
      header: t('common.phone'),
      render: (member) =>
        member.phone ? (
          <a href={`tel:${member.phone.replace(/[^+0-9]/g, '')}`} dir="ltr">
            {member.phone}
          </a>
        ) : (
          <span className="bv-muted">—</span>
        ),
    },
    { key: 'notes', header: t('common.notes'), hideOnNarrow: true, render: (member) => member.notes ?? <span className="bv-muted">—</span> },
    ...(editable
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (member) => (
              <span className="departures-row-actions">
                <IconButton icon="edit" variant="ghost" size="sm" label={t('departures.staff.edit_one', { name: nameOf(member) })} onClick={() => setDialog({ staff: member })} />
                <IconButton icon="delete" variant="ghost" size="sm" label={t('departures.staff.delete_one', { name: nameOf(member) })} onClick={() => setRemoving(member)} />
              </span>
            ),
          },
        ] satisfies Column<Staff>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{t('departures.staff.intro')}</p>
        {editable ? (
          <Button variant="primary" icon="user-add" onClick={() => setDialog({ staff: null })}>
            {t('departures.staff.add')}
          </Button>
        ) : null}
      </div>
      <Card padding="none">
        <Table
          caption={t('departures.tab.staff')}
          columns={columns}
          rows={staff}
          rowKey={(member) => member.id}
          empty={<EmptyState compact icon="users" title={t('departures.staff.empty')} description={editable ? t('departures.staff.empty_hint') : undefined} />}
        />
      </Card>

      {dialog ? <StaffDialog departure={departure} staff={dialog.staff} onClose={() => setDialog(null)} /> : null}
      <RemovePart
        partId={removing?.id ?? null}
        title={t('departures.staff.delete_title', { name: removing ? nameOf(removing) : '' })}
        message={t('departures.staff.delete_message')}
        remove={remove}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
