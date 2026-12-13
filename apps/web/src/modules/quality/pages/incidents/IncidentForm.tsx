// Recording an incident, or correcting one that is not closed. The links (departure, file, traveller, supplier)
// are offered to those who may read those records; the server completes the chain traveller → file → departure.
import { useState, type FormEvent } from 'react';
import { INCIDENT_CATEGORIES, INCIDENT_SEVERITIES, type IncidentCategory, type IncidentSeverity } from '@voyage/shared';
import { Alert, Button, DateInput, Field, FormGrid, Input, Modal, MoneyInput, Select, Textarea, enumKey, newIdempotencyKey, todayIso, useToast } from '@voyage/ui';
import { useAuth } from '../../../../core/auth';
import { useI18n } from '../../../../core/i18n';
import { useBookingTravellers, useUserDirectory, type BookingChoice, type DepartureChoice, type SupplierChoice } from '../../data/common';
import { useSaveIncident, type Incident, type IncidentInput } from '../../data/incidents';
import { fieldProblems, joinInstant, splitInstant, textOrNull, useSay } from '../../lib';
import { BookingPicker, DeparturePicker, SupplierPicker } from '../../parts/pickers';

const FIELDS = ['category', 'severity', 'title', 'description', 'occurred_at', 'departure_id', 'booking_id', 'booking_traveller_id', 'supplier_id', 'assigned_to', 'cost_minor', 'resolution'] as const;

function nowClock(): string {
  const at = new Date();
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

export function IncidentForm({ incident, onClose, onSaved }: { incident: Incident | null; onClose: () => void; onSaved?: (incident: Incident) => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const save = useSaveIncident();
  const users = useUserDirectory();
  const [idempotencyKey] = useState(newIdempotencyKey);
  const started = incident ? splitInstant(incident.occurred_at) : { day: todayIso(), time: nowClock() };

  const [category, setCategory] = useState<IncidentCategory | ''>(incident?.category ?? '');
  const [severity, setSeverity] = useState<IncidentSeverity>(incident?.severity ?? 'medium');
  const [title, setTitle] = useState(incident?.title ?? '');
  const [description, setDescription] = useState(incident?.description ?? '');
  const [day, setDay] = useState(started.day);
  const [time, setTime] = useState(started.time);
  const [departure, setDeparture] = useState<DepartureChoice | null>(
    incident?.departure_id ? { id: incident.departure_id, code: incident.departure_code ?? '…', title: incident.departure_title ?? '', status: 'open', departs_on: '', returns_on: null } : null,
  );
  const [booking, setBooking] = useState<BookingChoice | null>(
    incident?.booking_id ? { id: incident.booking_id, ref: incident.booking_ref ?? '…', kind: 'umrah', status: 'confirmed', customer_name: null, departure_code: null } : null,
  );
  const [travellerId, setTravellerId] = useState(incident?.booking_traveller_id ?? '');
  const [supplier, setSupplier] = useState<SupplierChoice | null>(incident?.supplier_id ? { id: incident.supplier_id, name: incident.supplier_name ?? '…' } : null);
  const [assignedTo, setAssignedTo] = useState(incident?.assigned_to ?? '');
  const [cost, setCost] = useState<number | null>(incident?.cost_minor ?? null);
  const [costInvalid, setCostInvalid] = useState(false);
  const [resolution, setResolution] = useState(incident?.resolution ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const mayPickDeparture = can('departures.read');
  const mayPickBooking = can('bookings.read');
  const mayPickSupplier = can('catalogue.read');
  const travellers = useBookingTravellers(mayPickBooking ? (booking?.id ?? null) : null);
  const resolved = incident?.status === 'resolved';

  const clear = (name: string) => setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const occurredAt = joinInstant(day, time);
    const momentTouched = incident === null || day !== started.day || time !== started.time;
    if (category === '') found.category = t('common.field.required');
    if (title.trim() === '') found.title = t('common.field.required');
    if (occurredAt === null) found.occurred_at = t('common.field.invalid_date');
    else if (momentTouched && Date.parse(occurredAt) > Date.now() + 60_000) found.occurred_at = t('quality.incidents.not_in_future');
    if (costInvalid) found.cost_minor = t('common.field.invalid_amount');
    if (resolved && resolution.trim() === '') found.resolution = t('quality.incidents.resolution_required');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || category === '' || occurredAt === null) return;

    const full: IncidentInput = {
      category,
      severity,
      title: title.trim(),
      description: textOrNull(description),
      occurred_at: occurredAt,
      departure_id: departure?.id ?? null,
      booking_id: booking?.id ?? null,
      booking_traveller_id: booking && travellerId !== '' ? travellerId : null,
      supplier_id: supplier?.id ?? null,
      assigned_to: assignedTo === '' ? null : assignedTo,
      cost_minor: cost,
    };
    const done = {
      onSuccess: (saved: Incident) => {
        toast.success(t(incident ? 'quality.incidents.saved' : 'quality.incidents.added'));
        onSaved?.(saved);
        onClose();
      },
      onError: (error: unknown) => {
        const { fields, unshown } = fieldProblems(error, FIELDS);
        setErrors(fields);
        if (unshown) setFailure(say(error));
      },
    };
    if (incident === null) {
      save.mutate({ input: full, idempotencyKey }, done);
      return;
    }
    // Only what changed is sent: the moment it happened stays exact when it was not touched.
    const patch: Partial<IncidentInput> = {};
    if (full.category !== incident.category) patch.category = full.category;
    if (full.severity !== incident.severity) patch.severity = full.severity;
    if (full.title !== incident.title) patch.title = full.title;
    if (full.description !== incident.description) patch.description = full.description;
    if (momentTouched) patch.occurred_at = full.occurred_at;
    if (full.departure_id !== incident.departure_id) patch.departure_id = full.departure_id;
    if (full.booking_id !== incident.booking_id) patch.booking_id = full.booking_id;
    if (full.booking_traveller_id !== incident.booking_traveller_id) patch.booking_traveller_id = full.booking_traveller_id;
    if (full.supplier_id !== incident.supplier_id) patch.supplier_id = full.supplier_id;
    if (full.assigned_to !== incident.assigned_to) patch.assigned_to = full.assigned_to;
    if (full.cost_minor !== incident.cost_minor) patch.cost_minor = full.cost_minor;
    if (resolved && resolution.trim() !== (incident.resolution ?? '')) patch.resolution = resolution.trim();
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    save.mutate({ id: incident.id, input: patch }, done);
  };

  const userOptions = (users.data ?? []).map((user) => ({ value: user.id, label: user.full_name }));
  if (incident?.assigned_to && !userOptions.some((option) => option.value === incident.assigned_to)) {
    userOptions.push({ value: incident.assigned_to, label: incident.assigned_to_name ?? '…' });
  }
  const travellerOptions = (travellers.data ?? [])
    .filter((traveller) => traveller.status === 'active' || traveller.id === travellerId)
    .map((traveller) => ({
      value: traveller.id,
      label: [traveller.person.first_name, traveller.person.last_name].filter(Boolean).join(' ') || '…',
    }));

  return (
    <Modal
      open
      onClose={onClose}
      title={incident ? t('quality.incidents.edit_title', { ref: incident.ref }) : t('quality.incidents.add')}
      size="lg"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="quality-incident-form" variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="quality-incident-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('quality.incidents.title_field')} error={errors.title} required span="full">
            <Input value={title} maxLength={200} data-autofocus onValueChange={(value) => { setTitle(value); clear('title'); }} />
          </Field>
          <Field label={t('quality.incidents.category')} error={errors.category} required>
            <Select<IncidentCategory>
              value={category}
              placeholder={t('quality.incidents.pick_category')}
              onChange={(value) => { setCategory(value); clear('category'); }}
              options={INCIDENT_CATEGORIES.map((value) => ({ value, label: t(enumKey('incident_category', value)) }))}
            />
          </Field>
          <Field label={t('quality.incidents.severity')} error={errors.severity} required hint={severity === 'critical' ? t('quality.incidents.critical_hint') : undefined}>
            <Select<IncidentSeverity>
              value={severity}
              onChange={(value) => { if (value !== '') setSeverity(value); clear('severity'); }}
              options={INCIDENT_SEVERITIES.map((value) => ({ value, label: t(enumKey('incident_severity', value)) }))}
            />
          </Field>
          <Field label={t('quality.incidents.occurred_day')} error={errors.occurred_at} required>
            <DateInput value={day} max={incident === null ? todayIso() : undefined} onChange={(value) => { setDay(value); clear('occurred_at'); }} />
          </Field>
          <Field label={t('quality.incidents.occurred_time')}>
            <Input type="time" value={time} dir="ltr" onValueChange={(value) => { setTime(value); clear('occurred_at'); }} />
          </Field>
          <Field label={t('common.description')} error={errors.description} span="full">
            <Textarea value={description} rows={3} maxLength={4000} onValueChange={(value) => { setDescription(value); clear('description'); }} />
          </Field>
          {mayPickDeparture ? (
            <Field label={t('quality.departure')} error={errors.departure_id} hint={t('quality.incidents.departure_hint')}>
              <DeparturePicker value={departure} onChange={(next) => { setDeparture(next); clear('departure_id'); }} />
            </Field>
          ) : null}
          {mayPickBooking ? (
            <Field label={t('quality.booking')} error={errors.booking_id}>
              <BookingPicker
                value={booking}
                onChange={(next) => {
                  setBooking(next);
                  setTravellerId('');
                  clear('booking_id');
                }}
              />
            </Field>
          ) : null}
          {mayPickBooking && booking ? (
            <Field label={t('quality.incidents.traveller')} error={errors.booking_traveller_id}>
              <Select
                value={travellerId}
                placeholder={travellers.isLoading ? t('common.loading') : t('quality.incidents.whole_booking')}
                onChange={(value) => { setTravellerId(value); clear('booking_traveller_id'); }}
                options={travellerOptions}
              />
            </Field>
          ) : null}
          {mayPickSupplier ? (
            <Field label={t('quality.supplier')} error={errors.supplier_id} hint={t('quality.incidents.supplier_hint')}>
              <SupplierPicker value={supplier} onChange={(next) => { setSupplier(next); clear('supplier_id'); }} />
            </Field>
          ) : null}
          <Field label={t('quality.incidents.assigned_to')} error={errors.assigned_to}>
            <Select value={assignedTo} placeholder={t('quality.incidents.nobody')} onChange={(value) => { setAssignedTo(value); clear('assigned_to'); }} options={userOptions} />
          </Field>
          <Field label={t('quality.incidents.cost')} error={errors.cost_minor} hint={t('quality.incidents.cost_hint')}>
            <MoneyInput value={cost} onChange={(minor) => { setCost(minor); clear('cost_minor'); }} onValidityChange={setCostInvalid} />
          </Field>
          {resolved ? (
            <Field label={t('quality.incidents.resolution')} error={errors.resolution} required span="full">
              <Textarea value={resolution} rows={3} maxLength={2000} onValueChange={(value) => { setResolution(value); clear('resolution'); }} />
            </Field>
          ) : null}
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
