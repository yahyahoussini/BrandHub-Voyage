// Before the trip: the meetings with the travellers and who came, and the items handed to each traveller (badge,
// luggage tags, booklet, e-visa copy…), several at once, with who already has what.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateInput,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  Modal,
  Section,
  Segmented,
  Select,
  Textarea,
  formatDate,
  isApiError,
  useConfirm,
  useToast,
} from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import {
  HANDOVER_ITEMS,
  useCancelHandover,
  useDeleteMeeting,
  useHandOver,
  useMarkAttendance,
  useSaveMeeting,
  type AttendanceStatus,
  type FieldPageData,
  type Handover,
  type HandoverItem,
  type Meeting,
} from './data';
import { TravellerPicker } from './Picker';
import { latinName, useSay } from './lib';

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function MeetingsTab({ data, editable }: { data: FieldPageData; editable: boolean }) {
  return (
    <div className="bv-stack">
      <MeetingsCard data={data} editable={editable} />
      <HandoversCard data={data} editable={editable} />
    </div>
  );
}

// ── Meetings and attendance ──

function MeetingsCard({ data, editable }: { data: FieldPageData; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useDeleteMeeting(data.departure.id);
  const [editing, setEditing] = useState<Meeting | 'new' | null>(null);
  const [chosen, setChosen] = useState('');
  const meeting = data.meetings.find((m) => m.id === chosen) ?? data.meetings[0] ?? null;

  const onDelete = async (m: Meeting) => {
    const yes = await confirm({ title: t('field.meet.delete_title'), message: t('field.meet.delete_message'), confirmLabel: t('common.delete'), tone: 'danger', confirmIcon: 'delete' });
    if (!yes) return;
    remove.mutate(m.id, { onSuccess: () => toast.success(t('field.meet.deleted')), onError: (error) => toast.error(say(error)) });
  };

  return (
    <Section
      title={t('field.meet.title')}
      actions={
        editable ? (
          <Button icon="calendar-add" onClick={() => setEditing('new')}>
            {t('field.meet.add')}
          </Button>
        ) : undefined
      }
    >
      <Card>
        {data.meetings.length === 0 ? (
          <EmptyState compact icon="calendar" title={t('field.meet.empty')} description={t('field.meet.empty_hint')} />
        ) : (
          <div className="bv-stack">
            <ul className="field-meetings">
              {data.meetings.map((m) => (
                <li key={m.id} className="field-meeting">
                  <span className="field-name">
                    <strong>{t('field.meet.when', { date: formatDate(m.meeting_date, lang, 'long'), time: m.meeting_time })}</strong>
                    <span>{m.place}</span>
                    {m.notes ? <span className="field-muted">{m.notes}</span> : null}
                    <span className="field-muted">{t('field.meet.counts', { present: m.present, absent: m.absent, excused: m.excused })}</span>
                  </span>
                  {editable ? (
                    <span className="field-actions">
                      <IconButton icon="edit" label={t('field.meet.edit')} onClick={() => setEditing(m)} />
                      {m.present + m.absent + m.excused === 0 ? <IconButton icon="delete" label={t('common.delete')} onClick={() => onDelete(m)} /> : null}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {meeting ? (
              <AttendanceList
                key={meeting.id}
                data={data}
                meeting={meeting}
                editable={editable}
                picker={
                  data.meetings.length > 1 ? (
                    <Field label={t('field.meet.which')}>
                      <Select
                        value={meeting.id}
                        onChange={(value) => setChosen(value)}
                        options={data.meetings.map((m) => ({ value: m.id, label: t('field.meet.when', { date: formatDate(m.meeting_date, lang, 'short'), time: m.meeting_time }) }))}
                      />
                    </Field>
                  ) : null
                }
              />
            ) : null}
          </div>
        )}
      </Card>
      {editing ? <MeetingDialog data={data} meeting={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Section>
  );
}

function AttendanceList({ data, meeting, editable, picker }: { data: FieldPageData; meeting: Meeting; editable: boolean; picker: ReactNode }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const mark = useMarkAttendance(data.departure.id);
  const marks = useMemo(() => new Map(data.attendance.filter((a) => a.meeting_id === meeting.id).map((a) => [a.traveller_id, a.status])), [data.attendance, meeting.id]);

  const send = (list: { traveller_id: string; status: AttendanceStatus | null }[]) =>
    mark.mutate({ meetingId: meeting.id, marks: list }, { onSuccess: () => toast.success(t('field.meet.marked')), onError: (error) => toast.error(say(error)) });

  const statuses: AttendanceStatus[] = ['present', 'absent', 'excused'];
  const unmarked = data.travellers.filter((x) => !marks.has(x.id));
  return (
    <div className="bv-stack">
      <div className="field-picker__bar">
        <strong>{t('field.meet.attendance')}</strong>
        {editable && unmarked.length > 0 ? (
          <Button size="sm" icon="check-all" loading={mark.isPending} onClick={() => send(unmarked.map((x) => ({ traveller_id: x.id, status: 'present' })))}>
            {t('field.meet.all_present')}
          </Button>
        ) : null}
      </div>
      {picker}
      <ul className="field-attendance">
        {data.travellers.map((traveller) => {
          const status = marks.get(traveller.id) ?? null;
          const name = latinName(traveller);
          return (
            <li key={traveller.id}>
              <span className="field-name">
                <span dir="ltr">{name}</span>
                <span className="field-muted" dir="ltr">
                  {traveller.booking_ref}
                </span>
              </span>
              {editable ? (
                <span className="field-actions">
                  <Segmented<AttendanceStatus>
                    size="sm"
                    aria-label={t('field.meet.of', { name })}
                    value={status}
                    disabled={mark.isPending}
                    onChange={(value) => send([{ traveller_id: traveller.id, status: value }])}
                    options={statuses.map((s) => ({ value: s, label: t(`field.meet.status.${s}`) }))}
                  />
                  {status ? <IconButton size="sm" icon="close" label={t('field.meet.clear')} disabled={mark.isPending} onClick={() => send([{ traveller_id: traveller.id, status: null }])} /> : null}
                </span>
              ) : status ? (
                <Badge tone={status === 'present' ? 'ok' : status === 'absent' ? 'danger' : 'neutral'}>{t(`field.meet.status.${status}`)}</Badge>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function MeetingDialog({ data, meeting, onClose }: { data: FieldPageData; meeting: Meeting | null; onClose: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const save = useSaveMeeting(data.departure.id);
  const [date, setDate] = useState(meeting?.meeting_date ?? '');
  const [time, setTime] = useState(meeting?.meeting_time ?? '');
  const [place, setPlace] = useState(meeting?.place ?? data.departure.meeting_point ?? '');
  const [notes, setNotes] = useState(meeting?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (date === '') found.meeting_date = t('common.field.required');
    if (!TIME.test(time)) found.meeting_time = t('common.field.required');
    if (place.trim() === '') found.place = t('common.field.required');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    save.mutate(
      { id: meeting?.id, meeting_date: date, meeting_time: time, place: place.trim(), notes: blankToNull(notes) },
      {
        onSuccess: () => {
          toast.success(t('field.meet.saved'));
          onClose();
        },
        onError: (error) => {
          if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      title={meeting ? t('field.meet.dialog_edit') : t('field.meet.dialog_new')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="field-meeting" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="field-meeting" className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('field.meet.date')} error={errors.meeting_date} required>
            <DateInput value={date} onChange={setDate} max={data.departure.returns_on} />
          </Field>
          <Field label={t('field.meet.time')} error={errors.meeting_time} required>
            <Input type="time" value={time} onValueChange={setTime} dir="ltr" />
          </Field>
          <Field label={t('field.meet.place')} error={errors.place} required span="full">
            <Input value={place} onValueChange={setPlace} maxLength={200} />
          </Field>
          <Field label={t('field.meet.notes')} error={errors.notes} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={1000} rows={2} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

// ── Hand-overs ──

function HandoversCard({ data, editable }: { data: FieldPageData; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const give = useHandOver(data.departure.id);
  const cancel = useCancelHandover(data.departure.id);
  const [item, setItem] = useState<HandoverItem>('badge');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');

  const itemName = (h: Pick<Handover, 'item' | 'label'>) => (h.item === 'other' && h.label ? h.label : t(`field.item.${h.item}`));
  const sameItem = (h: Handover) => h.item === item && (item !== 'other' || (h.label ?? '').toLowerCase() === label.trim().toLowerCase());
  const holding = useMemo(() => {
    const map = new Map<string, Handover>();
    for (const h of data.handovers) if (sameItem(h)) map.set(h.traveller_id, h);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.handovers, item, label]);
  const done = new Set(holding.keys());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (item === 'other' && label.trim() === '') return setError(t('common.field.required'));
    if (selected.size === 0) return setError(t('field.pick.required'));
    setError('');
    give.mutate(
      { traveller_ids: [...selected], item, label: item === 'other' ? label.trim() : null, note: blankToNull(note) },
      {
        onSuccess: (result) => {
          toast.success(t('field.hand.done', { n: result.handed }));
          if (result.already_handed.length > 0) toast.info(t('field.hand.skipped', { names: result.already_handed.map((x) => x.name).join(', ') }));
          setSelected(new Set());
          setNote('');
        },
        onError: (failure) => setError(say(failure)),
      },
    );
  };

  const onCancel = async (h: Handover, name: string) => {
    const yes = await confirm({ title: t('field.hand.cancel_title'), message: t('field.hand.cancel_message', { item: itemName(h), name }), confirmLabel: t('field.hand.cancel_confirm'), tone: 'danger' });
    if (!yes) return;
    cancel.mutate({ id: h.id, reason: null }, { onSuccess: () => toast.success(t('field.hand.cancelled')), onError: (failure) => toast.error(say(failure)) });
  };

  return (
    <Section title={t('field.hand.title')} description={t('field.hand.intro')}>
      <Card>
        <form className="bv-stack" onSubmit={submit} noValidate>
          <FormGrid columns={2}>
            <Field label={t('field.hand.item')}>
              <Select<HandoverItem> value={item} onChange={(value) => value !== '' && setItem(value)} options={HANDOVER_ITEMS.map((i) => ({ value: i, label: t(`field.item.${i}`) }))} />
            </Field>
            {item === 'other' ? (
              <Field label={t('field.hand.label')} required>
                <Input value={label} onValueChange={setLabel} maxLength={80} />
              </Field>
            ) : null}
            {editable ? (
              <Field label={t('field.hand.note')} span="full">
                <Input value={note} onValueChange={setNote} maxLength={500} />
              </Field>
            ) : null}
          </FormGrid>
          <p className="field-muted">{t('field.hand.progress', { done: done.size, total: data.travellers.length })}</p>
          {editable ? (
            <>
              <TravellerPicker
                travellers={data.travellers}
                selected={selected}
                onChange={setSelected}
                done={done}
                disabled={give.isPending}
                note={(traveller) => {
                  const h = holding.get(traveller.id);
                  return h ? (
                    <span className="field-handed">
                      <Badge tone="ok">{t('field.hand.received', { at: formatDate(h.handed_at, lang, 'datetime') })}</Badge>
                      <IconButton size="sm" icon="undo" label={t('field.hand.cancel', { item: itemName(h), name: latinName(traveller) })} onClick={() => onCancel(h, latinName(traveller))} />
                    </span>
                  ) : undefined;
                }}
              />
              {error ? <Alert tone="danger">{error}</Alert> : null}
              <Button variant="primary" type="submit" icon="check" className="field-wide" loading={give.isPending} disabled={selected.size === 0}>
                {t('field.hand.give', { n: selected.size })}
              </Button>
            </>
          ) : (
            <ul className="field-attendance">
              {data.travellers.map((traveller) => {
                const h = holding.get(traveller.id);
                return (
                  <li key={traveller.id}>
                    <span dir="ltr">{latinName(traveller)}</span>
                    {h ? <Badge tone="ok">{t('field.hand.received', { at: formatDate(h.handed_at, lang, 'datetime') })}</Badge> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </form>
      </Card>
    </Section>
  );
}

