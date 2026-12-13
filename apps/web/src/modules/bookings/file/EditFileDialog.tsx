// The file's own facts (PATCH /bookings/:id): customer while the sale is not confirmed, quote validity, the trip's
// dates and destination for sales without a departure, the seller, and the two notes. Only what changed is sent.
import { useState } from 'react';
import { DateInput, Field, FormGrid, Input, Select, Textarea, useI18n } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { fileApi, useSellers, type FilePatch } from '../data';
import { fieldErrorsOf, fileRules, trimOrNull } from '../lib';
import { OrganisationPicker, PersonPicker } from '../parts';
import type { Organisation, Person } from '../types';
import { ActionDialog, useFileWriter } from './writer';

export function EditFileDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { file, busy, run } = useFileWriter();
  const rules = fileRules(file);
  const sellers = useSellers();

  const [customer, setCustomer] = useState<Person | null>(file.customer);
  const [organisation, setOrganisation] = useState<Organisation | null>(
    file.organisation ? { id: file.organisation.id, kind: file.organisation.kind, name: file.organisation.name, ice: file.organisation.ice, city: file.organisation.city, phone: file.organisation.phone } : null,
  );
  const [validUntil, setValidUntil] = useState(file.quote_valid_until ?? '');
  const [start, setStart] = useState(file.travel_start ?? '');
  const [end, setEnd] = useState(file.travel_end ?? '');
  const [destination, setDestination] = useState(file.destination_label ?? '');
  const [seller, setSeller] = useState(file.sales_user_id ?? '');
  const [notes, setNotes] = useState(file.notes ?? '');
  const [internal, setInternal] = useState(file.internal_notes ?? '');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);

  const mayCustomer = rules.canChangeCustomer && can('crm.read');
  const mayTrip = rules.open && !file.is_departure_sale;
  const sellerOptions = (sellers.data ?? []).filter((user) => user.is_active || user.id === file.sales_user_id).map((user) => ({ value: user.id, label: user.full_name }));
  if (file.sales_user && !sellerOptions.some((option) => option.value === file.sales_user?.id)) sellerOptions.unshift({ value: file.sales_user.id, label: file.sales_user.full_name });

  const send = async () => {
    const found: Record<string, string> = {};
    if (mayTrip && start && end && end < start) found.travel_end = t('bookings.field.end_before_start');
    setProblems(found);
    if (Object.keys(found).length > 0) return;

    const patch: FilePatch = {};
    if (rules.open) {
      if (mayCustomer && (customer?.id ?? null) !== file.customer_person_id) patch.customer_person_id = customer?.id ?? null;
      if (mayCustomer && (organisation?.id ?? null) !== file.organisation_id) patch.organisation_id = organisation?.id ?? null;
      if (file.status === 'quote' && (validUntil || null) !== file.quote_valid_until) patch.quote_valid_until = validUntil || null;
      if (mayTrip) {
        if ((start || null) !== file.travel_start) patch.travel_start = start || null;
        if ((end || null) !== file.travel_end) patch.travel_end = end || null;
        if (trimOrNull(destination) !== file.destination_label) patch.destination_label = trimOrNull(destination);
      }
      if (seller && seller !== file.sales_user_id) patch.sales_user_id = seller;
    }
    if (trimOrNull(notes) !== file.notes) patch.notes = trimOrNull(notes);
    if (trimOrNull(internal) !== file.internal_notes) patch.internal_notes = trimOrNull(internal);
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    const result = await run((version) => fileApi.patch(file.id, version, patch), t('bookings.file.done.edit', { ref: file.ref }));
    if (result.ok) onClose();
    else {
      setError(result.error);
      setProblems(fieldErrorsOf(result.error));
    }
  };

  return (
    <ActionDialog
      title={t('bookings.file.edit.title', { ref: file.ref })}
      description={rules.open ? undefined : t('bookings.file.edit.closed')}
      confirmLabel={t('common.save')}
      confirmIcon="save"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="lg"
    >
      <FormGrid columns={2}>
        {mayCustomer && (
          <Field label={t('bookings.field.customer')} error={problems.customer_person_id} hint={t('bookings.file.edit.customer_hint')}>
            <PersonPicker value={customer} onChange={setCustomer} clearable aria-label={t('bookings.field.customer')} />
          </Field>
        )}
        {mayCustomer && (
          <Field label={t('bookings.field.organisation')} error={problems.organisation_id}>
            <OrganisationPicker value={organisation} onChange={setOrganisation} />
          </Field>
        )}
        {rules.open && (
          <Field label={t('bookings.field.seller')} error={problems.sales_user_id}>
            <Select options={sellerOptions} value={seller} onChange={setSeller} placeholder={t('common.select')} />
          </Field>
        )}
        {file.status === 'quote' && (
          <Field label={t('bookings.file.quote_valid_until')} error={problems.quote_valid_until}>
            <DateInput value={validUntil} onChange={setValidUntil} />
          </Field>
        )}
        {mayTrip && (
          <>
            <Field label={t('bookings.field.travel_start')} error={problems.travel_start}>
              <DateInput value={start} onChange={setStart} />
            </Field>
            <Field label={t('bookings.field.travel_end')} error={problems.travel_end}>
              <DateInput value={end} onChange={setEnd} min={start || undefined} />
            </Field>
            <Field label={t('bookings.field.destination')} error={problems.destination_label} span="full">
              <Input value={destination} onValueChange={setDestination} maxLength={200} />
            </Field>
          </>
        )}
        <Field label={t('bookings.field.notes')} hint={t('bookings.field.notes_hint')} error={problems.notes} span="full">
          <Textarea value={notes} onValueChange={setNotes} rows={3} maxLength={4000} />
        </Field>
        <Field label={t('bookings.field.internal_notes')} hint={t('bookings.field.internal_notes_hint')} error={problems.internal_notes} span="full">
          <Textarea value={internal} onValueChange={setInternal} rows={3} maxLength={4000} />
        </Field>
      </FormGrid>
    </ActionDialog>
  );
}
