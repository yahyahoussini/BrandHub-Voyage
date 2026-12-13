// The small forms of the rooming board: a reason for an exception, rooms to add, a room's facts, a new version.
import { useState, type ReactNode } from 'react';
import { ROOM_GENDER_TAGS, type RoomGenderTag } from '@voyage/shared';
import { ApiError, Button, ConfirmDialog, Field, FormGrid, Input, Modal, Select, Textarea, enumKey } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import type { NewRooms, PlanSummary, Room, RoomPatch } from './data';

export const CAPACITIES = [1, 2, 3, 4, 5, 6] as const;

/** The size picker: the kit's Select takes text values, the server numbers. */
function SizeSelect({ value, onChange, disabled }: { value: number | ''; onChange: (value: number | '') => void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <Select<string>
      value={value === '' ? '' : String(value)}
      onChange={(next) => onChange(next === '' ? '' : Number(next))}
      disabled={disabled}
      options={CAPACITIES.map((capacity) => ({ value: String(capacity), label: t(enumKey('occupancy', capacity)) }))}
    />
  );
}

/** A reason of 3 to 500 characters, as the server takes it for every exception. */
export function reasonProblem(reason: string): boolean {
  const length = reason.trim().length;
  return length < 3 || length > 500;
}

interface ReasonDialogProps {
  open: boolean;
  title: string;
  /** What is being accepted, in words. */
  children?: ReactNode;
  confirmLabel: string;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** Asks why a rule is knowingly broken: the reason is kept on the placement or the plan, with its author. */
export function ReasonDialog({ open, title, children, confirmLabel, busy, onConfirm, onCancel }: ReasonDialogProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const close = () => {
    setReason('');
    setError('');
    onCancel();
  };
  return (
    <ConfirmDialog
      open={open}
      title={title}
      confirmLabel={confirmLabel}
      confirmIcon="shield-check"
      busy={busy}
      onCancel={close}
      onConfirm={() => {
        if (reasonProblem(reason)) {
          setError(t('rooming.reason_invalid'));
          return;
        }
        onConfirm(reason.trim());
        setReason('');
        setError('');
      }}
    >
      <div className="bv-stack bv-stack--sm">
        {children}
        <Field label={t('rooming.reason')} hint={t('rooming.reason_hint')} error={error} required>
          <Textarea
            value={reason}
            onValueChange={(value) => {
              setReason(value);
              setError('');
            }}
            maxLength={500}
            rows={3}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

function tagOptions(t: (key: string) => string, mayMix: boolean) {
  return ROOM_GENDER_TAGS.filter((tag) => tag !== 'MIXED' || mayMix).map((value) => ({ value, label: t(enumKey('room_gender_tag', value)) }));
}

interface AddRoomsDialogProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (rooms: NewRooms, fail: (error: unknown) => Record<string, string>) => void;
}

/** Rooms of one size, several at once; without a label the server numbers them (DBL-01, DBL-02…). */
export function AddRoomsDialog({ open, busy, onClose, onSubmit }: AddRoomsDialogProps) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [capacity, setCapacity] = useState<number | ''>(2);
  const [count, setCount] = useState('1');
  const [label, setLabel] = useState('');
  const [tag, setTag] = useState<RoomGenderTag | ''>('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = () => {
    const found: Record<string, string> = {};
    const n = Number(count);
    if (capacity === '') found.capacity = t('common.field.required');
    if (!Number.isInteger(n) || n < 1 || n > 60) found.count = t('rooming.rooms.count_invalid');
    if (label.trim().length > 40) found.label = t('rooming.rooms.label_invalid');
    setErrors(found);
    if (Object.keys(found).length > 0 || capacity === '') return;
    onSubmit({ capacity, count: n, ...(label.trim() ? { label: label.trim() } : {}), ...(tag ? { gender_tag: tag } : {}) }, (error) => {
      const fields = error instanceof ApiError ? error.fieldErrors : {};
      setErrors(fields);
      return fields;
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('rooming.rooms.add')}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="add" loading={busy} onClick={submit}>
            {t('rooming.rooms.add_submit')}
          </Button>
        </>
      }
    >
      <FormGrid columns={2}>
        <Field label={t('rooming.rooms.size')} error={errors.capacity} required>
          <SizeSelect value={capacity} onChange={setCapacity} />
        </Field>
        <Field label={t('rooming.rooms.count')} error={errors.count} required>
          <Input value={count} onValueChange={setCount} inputMode="numeric" dir="ltr" maxLength={2} />
        </Field>
        <Field label={t('rooming.rooms.label')} hint={t('rooming.rooms.label_hint')} error={errors.label}>
          <Input value={label} onValueChange={setLabel} maxLength={40} dir="ltr" />
        </Field>
        <Field label={t('rooming.rooms.tag')} hint={t('rooming.rooms.tag_hint')} error={errors.gender_tag}>
          <Select<RoomGenderTag> value={tag} onChange={setTag} placeholder={t('rooming.rooms.tag_auto')} options={tagOptions(t, can('rooming.override'))} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

interface RoomDialogProps {
  room: Room | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (patch: RoomPatch, fail: (error: unknown) => Record<string, string>) => void;
}

/** A room's label, size, tag and the hotel's own facts. A frozen room keeps its size and tag. */
export function RoomDialog({ room, busy, onClose, onSubmit }: RoomDialogProps) {
  return room ? <RoomForm key={room.id} room={room} busy={busy} onClose={onClose} onSubmit={onSubmit} /> : null;
}

function RoomForm({ room, busy, onClose, onSubmit }: RoomDialogProps & { room: Room }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [label, setLabel] = useState(room.label);
  const [capacity, setCapacity] = useState<number | ''>(room.capacity);
  const [tag, setTag] = useState<RoomGenderTag | ''>(room.gender_tag_auto ? '' : (room.gender_tag ?? ''));
  const [hotelRoomNo, setHotelRoomNo] = useState(room.hotel_room_no ?? '');
  const [floor, setFloor] = useState(room.floor ?? '');
  const [notes, setNotes] = useState(room.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mayMix = can('rooming.override') || room.gender_tag === 'MIXED';

  const submit = () => {
    const found: Record<string, string> = {};
    if (label.trim().length < 1 || label.trim().length > 40) found.label = t('rooming.rooms.label_invalid');
    if (capacity === '') found.capacity = t('common.field.required');
    setErrors(found);
    if (Object.keys(found).length > 0 || capacity === '') return;
    const patch: RoomPatch = {
      label: label.trim(),
      hotel_room_no: hotelRoomNo.trim() || null,
      floor: floor.trim() || null,
      notes: notes.trim() || null,
    };
    if (!room.is_frozen) {
      patch.capacity = capacity;
      const chosen = tag === '' ? null : tag;
      const before = room.gender_tag_auto ? null : room.gender_tag;
      if (chosen !== before) patch.gender_tag = chosen;
    }
    onSubmit(patch, (error) => {
      const fields = error instanceof ApiError ? error.fieldErrors : {};
      setErrors(fields);
      return fields;
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('rooming.rooms.edit_title', { label: room.label })}
      description={room.is_frozen ? t('rooming.rooms.frozen_hint') : undefined}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" loading={busy} onClick={submit}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <FormGrid columns={2}>
        <Field label={t('rooming.rooms.label')} error={errors.label} required>
          <Input value={label} onValueChange={setLabel} maxLength={40} dir="ltr" />
        </Field>
        <Field label={t('rooming.rooms.size')} error={errors.capacity} required>
          <SizeSelect value={capacity} onChange={setCapacity} disabled={room.is_frozen} />
        </Field>
        <Field label={t('rooming.rooms.tag')} hint={t('rooming.rooms.tag_hint')} error={errors.gender_tag}>
          <Select<RoomGenderTag> value={tag} onChange={setTag} disabled={room.is_frozen} placeholder={t('rooming.rooms.tag_auto')} options={tagOptions(t, mayMix)} />
        </Field>
        <Field label={t('rooming.rooms.hotel_room_no')} error={errors.hotel_room_no}>
          <Input value={hotelRoomNo} onValueChange={setHotelRoomNo} maxLength={40} dir="ltr" />
        </Field>
        <Field label={t('rooming.rooms.floor')} error={errors.floor}>
          <Input value={floor} onValueChange={setFloor} maxLength={40} />
        </Field>
        <Field label={t('common.notes')} error={errors.notes} span="full">
          <Textarea value={notes} onValueChange={setNotes} maxLength={2000} rows={2} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

export interface CopySource {
  plan: PlanSummary;
  city: string;
}

interface NewPlanDialogProps {
  open: boolean;
  busy: boolean;
  /** Plans of the departure a new draft may start from; the first one is proposed. */
  sources: CopySource[];
  onClose: () => void;
  onSubmit: (copyFrom: string | null) => void;
}

/** A new draft for a stay: empty, or a copy of a plan of the same departure (rooms and placements of those still roomed). */
export function NewPlanDialog({ open, busy, sources, onClose, onSubmit }: NewPlanDialogProps) {
  const { t } = useI18n();
  const [source, setSource] = useState<string | ''>(sources[0]?.plan.id ?? '');
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('rooming.plan.new_title')}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="add" loading={busy} onClick={() => onSubmit(source === '' ? null : source)}>
            {t('rooming.plan.create')}
          </Button>
        </>
      }
    >
      <Field label={t('rooming.plan.copy_from')} hint={t('rooming.plan.copy_hint')}>
        <Select<string>
          value={source}
          onChange={setSource}
          placeholder={t('rooming.plan.copy_none')}
          options={sources.map(({ plan, city }) => ({ value: plan.id, label: t('rooming.plan.copy_option', { city, version: plan.version, status: t(enumKey('rooming_plan_status', plan.status)) }) }))}
        />
      </Field>
    </Modal>
  );
}
