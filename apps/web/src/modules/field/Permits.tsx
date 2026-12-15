// Nusuk permit slots (Rawdah, Umrah) copied by hand from Nusuk, in Saudi time: recorded for several pilgrims at once,
// listed by day and hour, changed or removed one by one.
import { useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, DateInput, EmptyState, Field, FormGrid, IconButton, Input, Modal, Section, Segmented, formatDate, isApiError, useConfirm, useToast } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { useDeletePermit, useRecordPermits, useUpdatePermit, type FieldPageData, type Permit, type PermitInput, type PermitKind } from './data';
import { TravellerPicker } from './Picker';
import { latinName, useSay } from './lib';

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KINDS: PermitKind[] = ['rawdah', 'umrah'];

export function PermitsTab({ data, editable }: { data: FieldPageData; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useDeletePermit(data.departure.id);
  const [dialog, setDialog] = useState<Permit | 'new' | null>(null);
  const nameOf = (id: string) => {
    const traveller = data.travellers.find((x) => x.id === id);
    return traveller ? latinName(traveller) : '—';
  };
  const slot = (p: Permit) =>
    p.end_time
      ? t('field.perm.slot_range', { date: formatDate(p.slot_date, lang, 'short'), time: p.slot_time, end: p.end_time })
      : t('field.perm.slot', { date: formatDate(p.slot_date, lang, 'short'), time: p.slot_time });

  const onDelete = async (p: Permit) => {
    const name = nameOf(p.traveller_id);
    const yes = await confirm({
      title: t('field.perm.delete_title'),
      message: t('field.perm.delete_message', { kind: t(`field.permit.${p.kind}`), date: formatDate(p.slot_date, lang, 'short'), time: p.slot_time, name }),
      confirmLabel: t('common.delete'),
      tone: 'danger',
      confirmIcon: 'delete',
    });
    if (!yes) return;
    remove.mutate(p.id, { onSuccess: () => toast.success(t('field.perm.deleted')), onError: (error) => toast.error(say(error)) });
  };

  // By day and hour, then by pilgrim, as the guide walks the group to the slot.
  const days = new Map<string, Permit[]>();
  for (const p of data.permits) days.set(p.slot_date, [...(days.get(p.slot_date) ?? []), p]);

  return (
    <Section
      title={t('field.perm.title')}
      description={t('field.perm.intro')}
      actions={
        editable ? (
          <Button icon="add" onClick={() => setDialog('new')}>
            {t('field.perm.add')}
          </Button>
        ) : undefined
      }
    >
      <Card>
        {data.permits.length === 0 ? (
          <EmptyState compact icon="calendar-clock" title={t('field.perm.empty')} />
        ) : (
          <div className="bv-stack">
            {[...days.entries()].map(([date, permits]) => (
              <div key={date} className="field-day">
                <strong>{formatDate(date, lang, 'long')}</strong>
                <ul className="field-attendance">
                  {permits.map((p) => (
                    <li key={p.id}>
                      <span className="field-name">
                        <span dir="ltr">{nameOf(p.traveller_id)}</span>
                        <span className="field-muted">
                          <Badge tone={p.kind === 'rawdah' ? 'info' : 'paper'}>{t(`field.permit.${p.kind}`)}</Badge> <span dir="ltr">{slot(p)}</span>
                          {p.reference ? (
                            <>
                              {' · '}
                              <span dir="ltr">{p.reference}</span>
                            </>
                          ) : null}
                        </span>
                        {p.notes ? <span className="field-muted">{p.notes}</span> : null}
                      </span>
                      {editable ? (
                        <span className="field-actions">
                          <IconButton icon="edit" label={t('field.perm.dialog_edit', { name: nameOf(p.traveller_id) })} onClick={() => setDialog(p)} />
                          <IconButton icon="delete" label={t('field.perm.delete', { name: nameOf(p.traveller_id) })} onClick={() => onDelete(p)} />
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Card>
      {dialog ? <PermitDialog data={data} permit={dialog === 'new' ? null : dialog} name={dialog === 'new' ? '' : nameOf(dialog.traveller_id)} onClose={() => setDialog(null)} /> : null}
    </Section>
  );
}

function PermitDialog({ data, permit, name, onClose }: { data: FieldPageData; permit: Permit | null; name: string; onClose: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const record = useRecordPermits(data.departure.id);
  const update = useUpdatePermit(data.departure.id);
  const busy = record.isPending || update.isPending;
  const [kind, setKind] = useState<PermitKind>(permit?.kind ?? 'rawdah');
  const [date, setDate] = useState(permit?.slot_date ?? '');
  const [time, setTime] = useState(permit?.slot_time ?? '');
  const [end, setEnd] = useState(permit?.end_time ?? '');
  const [reference, setReference] = useState(permit?.reference ?? '');
  const [notes, setNotes] = useState(permit?.notes ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (date === '') found.slot_date = t('common.field.required');
    if (!TIME.test(time)) found.slot_time = t('common.field.required');
    if (end !== '' && (!TIME.test(end) || end <= time)) found.end_time = t('field.perm.end_error');
    if (!permit && selected.size === 0) found.traveller_ids = t('field.pick.required');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    const input: PermitInput = { kind, slot_date: date, slot_time: time, end_time: end === '' ? null : end, reference: blankToNull(reference), notes: blankToNull(notes) };
    const fail = (error: unknown) => {
      if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
      setFailure(say(error));
    };
    if (permit) {
      update.mutate(
        { id: permit.id, ...input },
        {
          onSuccess: () => {
            toast.success(t('field.perm.saved'));
            onClose();
          },
          onError: fail,
        },
      );
    } else {
      record.mutate(
        { ...input, traveller_ids: [...selected] },
        {
          onSuccess: (result) => {
            toast.success(t('field.perm.recorded', { n: result.recorded }));
            onClose();
          },
          onError: fail,
        },
      );
    }
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      dismissable={!busy}
      title={permit ? t('field.perm.dialog_edit', { name }) : t('field.perm.dialog_new')}
      description={t('field.perm.intro')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="field-permit" icon="save" loading={busy}>
            {permit ? t('common.save') : t('field.perm.save', { n: selected.size })}
          </Button>
        </>
      }
    >
      <form id="field-permit" className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('field.perm.kind')} group span="full">
            <Segmented<PermitKind> value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: t(`field.permit.${k}`) }))} />
          </Field>
          <Field label={t('field.perm.date')} error={errors.slot_date} required>
            <DateInput value={date} onChange={setDate} min={data.departure.departs_on} max={data.departure.returns_on} />
          </Field>
          <Field label={t('field.perm.time')} error={errors.slot_time} required>
            <Input type="time" value={time} onValueChange={setTime} dir="ltr" />
          </Field>
          <Field label={t('field.perm.end')} error={errors.end_time}>
            <Input type="time" value={end} onValueChange={setEnd} dir="ltr" />
          </Field>
          <Field label={t('field.perm.reference')} error={errors.reference}>
            <Input value={reference} onValueChange={setReference} maxLength={60} dir="ltr" />
          </Field>
          <Field label={t('field.perm.notes')} error={errors.notes} span="full">
            <Input value={notes} onValueChange={setNotes} maxLength={300} />
          </Field>
        </FormGrid>
        {permit ? null : (
          <Field label={t('field.pick.label')} error={errors.traveller_ids} group>
            <TravellerPicker travellers={data.travellers} selected={selected} onChange={setSelected} disabled={busy} />
          </Field>
        )}
      </form>
    </Modal>
  );
}
