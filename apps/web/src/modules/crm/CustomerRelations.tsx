// Family and mahram links of a person. The rooming rules and the mahram check of Umrah bookings read these rows,
// so the screen says each link in a full sentence: "X is the <relation> of Y".
import { useId, useState, type FormEvent } from 'react';
import { PERSON_RELATIONS, type PersonRelation } from '@voyage/shared';
import { Alert, AppLink, ApiError, Button, Card, DateText, EmptyState, Field, IconButton, Modal, Select, Table, Textarea, enumKey, useConfirm, useErrorText, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useAddRelation, useRemoveRelation, type Person, type PersonDetail, type PersonRelationItem } from './data';
import { personName, textOrNull } from './format';
import { Ltr, PersonNames, PersonPicker } from './parts';

export function CustomerRelations({ person }: { person: PersonDetail }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const mayWrite = can('crm.write');
  const [adding, setAdding] = useState(false);
  const remove = useRemoveRelation(person.id);

  const drop = async (relation: PersonRelationItem) => {
    const sentence = t('crm.relation.sentence', { related: personName(relation.related_person), relation: t(enumKey('person_relation', relation.relation)), person: personName(person) });
    if (!(await confirm({ title: t('crm.relation.remove_title'), message: `${sentence} ${t('crm.relation.remove_text')}`, confirmLabel: t('common.remove'), tone: 'danger', confirmIcon: 'delete' }))) return;
    remove.mutate(relation.id, { onSuccess: () => toast.success(t('crm.relation.removed')), onError: (error) => toast.error(error) });
  };

  const columns: Column<PersonRelationItem>[] = [
    {
      key: 'person',
      header: t('crm.relation.person'),
      primary: true,
      render: (relation) => (
        <AppLink to={`/customers/${relation.related_person.id}`}>
          <PersonNames person={relation.related_person} />
        </AppLink>
      ),
    },
    { key: 'relation', header: t('crm.relation.relation'), render: (relation) => t(enumKey('person_relation', relation.relation)) },
    { key: 'birth_date', header: t('crm.field.birth_date'), hideOnNarrow: true, render: (relation) => <DateText value={relation.related_person.birth_date} format="short" /> },
    { key: 'phone', header: t('common.phone'), hideOnNarrow: true, render: (relation) => <Ltr>{relation.related_person.phone}</Ltr> },
    { key: 'notes', header: t('common.notes'), hideOnNarrow: true, render: (relation) => relation.notes ?? '—' },
    ...(mayWrite
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (relation) => (
              <IconButton
                icon="delete"
                variant="ghost"
                size="sm"
                label={t('crm.relation.remove_label', { name: personName(relation.related_person) })}
                loading={remove.isPending && remove.variables === relation.id}
                onClick={() => void drop(relation)}
              />
            ),
          } satisfies Column<PersonRelationItem>,
        ]
      : []),
  ];

  return (
    <Card
      padding="none"
      title={t('crm.customer.tab.family')}
      subtitle={t('crm.relation.subtitle')}
      actions={
        mayWrite ? (
          <Button size="sm" icon="add" onClick={() => setAdding(true)}>
            {t('crm.relation.add')}
          </Button>
        ) : undefined
      }
    >
      <Table
        caption={t('crm.customer.tab.family')}
        columns={columns}
        rows={person.relations}
        rowKey={(relation) => relation.id}
        empty={<EmptyState compact icon="users" title={t('crm.relation.empty')} description={mayWrite ? t('crm.relation.empty_hint') : undefined} />}
      />
      {adding ? <RelationDialog person={person} onClose={() => setAdding(false)} /> : null}
    </Card>
  );
}

function RelationDialog({ person, onClose }: { person: PersonDetail; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const add = useAddRelation(person.id);
  const [related, setRelated] = useState<Person | null>(null);
  const [relation, setRelation] = useState<PersonRelation | ''>('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<{ related?: string; relation?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: { related?: string; relation?: string } = {};
    if (!related) found.related = t('common.field.required');
    if (relation === '') found.relation = t('common.field.required');
    // The server refuses a woman as mahram; saying it here spares a round trip.
    if (relation === 'mahram' && related?.sex === 'F') found.relation = t('error.mahram_must_be_male');
    setErrors(found);
    setFailure(null);
    if (!related || relation === '' || Object.keys(found).length > 0) return;

    add.mutate(
      { related_person_id: related.id, relation, notes: textOrNull(notes) },
      {
        onSuccess: () => {
          toast.success(t('crm.relation.added'));
          onClose();
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'duplicate') setErrors({ relation: t('crm.relation.duplicate') });
          else if (error instanceof ApiError && error.code === 'mahram_must_be_male') setErrors({ relation: say(error) });
          else setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!add.isPending}
      title={t('crm.relation.add_title', { name: personName(person) })}
      footer={
        <>
          <Button onClick={onClose} disabled={add.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={add.isPending}>
            {t('common.add')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <Field label={t('crm.relation.person')} error={errors.related} hint={t('crm.relation.person_hint')} required>
          <PersonPicker
            autoFocus
            value={related}
            excludeId={person.id}
            onChange={(next) => {
              setRelated(next);
              setErrors((before) => ({ ...before, related: undefined }));
            }}
          />
        </Field>
        <Field
          label={t('crm.relation.relation')}
          error={errors.relation}
          hint={related && relation !== '' ? t('crm.relation.sentence', { related: personName(related), relation: t(enumKey('person_relation', relation)), person: personName(person) }) : t('crm.relation.relation_hint', { name: personName(person) })}
          required
        >
          <Select<PersonRelation>
            value={relation}
            placeholder={t('crm.relation.choose')}
            onChange={(next) => {
              setRelation(next);
              setErrors((before) => ({ ...before, relation: undefined }));
            }}
            options={PERSON_RELATIONS.map((value) => ({ value, label: t(enumKey('person_relation', value)) }))}
          />
        </Field>
        <Field label={t('common.notes')}>
          <Textarea value={notes} onValueChange={setNotes} maxLength={500} rows={2} />
        </Field>
      </form>
    </Modal>
  );
}
