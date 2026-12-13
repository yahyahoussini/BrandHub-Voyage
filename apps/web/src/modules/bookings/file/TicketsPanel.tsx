// Airline tickets of a file: ticket number, PNR, airline, the traveller and the line they belong to.
// A ticket is recorded once the file is confirmed; it can be corrected, voided or marked refunded afterwards.
import { useState } from 'react';
import { Button, Card, DateInput, DateText, EmptyState, Field, FormGrid, IconButton, Input, Money, MoneyInput, Select, StatusPill, Table, Textarea, enumKey, useI18n, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { fileApi, type TicketInput } from '../data';
import { TICKET_TONE, fileRules, personName, trimOrNull } from '../lib';
import { TICKET_STATUSES, type FileTicket, type TicketStatus } from '../types';
import { ActionDialog, useFileWriter } from './writer';

export function TicketsPanel() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { file, busy } = useFileWriter();
  const [dialog, setDialog] = useState<{ ticket?: FileTicket } | null>(null);
  const rules = fileRules(file);
  const mayWrite = can('bookings.write');
  const mayAdd = mayWrite && rules.canTicket && file.lines.some((line) => line.status !== 'cancelled');

  const columns: Column<FileTicket>[] = [
    {
      key: 'ticket_no',
      header: t('bookings.file.ticket.number'),
      primary: true,
      render: (row) => (
        <span dir="ltr" className="bv-nowrap bookings-cellstack__main">
          {row.ticket_no}
        </span>
      ),
    },
    { key: 'pnr', header: t('bookings.file.ticket.pnr'), render: (row) => (row.pnr ? <span dir="ltr">{row.pnr}</span> : '—') },
    { key: 'airline', header: t('bookings.file.ticket.airline'), hideOnNarrow: true, render: (row) => row.airline ?? '—' },
    {
      key: 'who',
      header: t('bookings.field.traveller'),
      render: (row) => (
        <span className="bookings-cellstack">
          <span>{row.traveller_name ?? '—'}</span>
          <span className="bv-muted">{row.line_label}</span>
        </span>
      ),
    },
    { key: 'issued_on', header: t('bookings.file.ticket.issued_on'), hideOnNarrow: true, render: (row) => (row.issued_on ? <DateText value={row.issued_on} /> : '—') },
    {
      key: 'amount',
      header: t('bookings.file.ticket.fare_taxes'),
      numeric: true,
      hideOnNarrow: true,
      render: (row) => (row.fare_minor === null && row.taxes_minor === null ? '—' : <Money minor={(row.fare_minor ?? 0) + (row.taxes_minor ?? 0)} currency={file.currency} />),
    },
    { key: 'status', header: t('common.status'), render: (row) => <StatusPill tone={TICKET_TONE[row.status]}>{t(`bookings.file.ticket.status.${row.status}`)}</StatusPill> },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) => (mayWrite ? <IconButton icon="edit" variant="ghost" label={t('bookings.file.ticket.edit', { number: row.ticket_no })} onClick={() => setDialog({ ticket: row })} disabled={busy} /> : null),
    },
  ];

  return (
    <Card
      title={t('bookings.file.tab.tickets')}
      padding="none"
      actions={
        mayAdd ? (
          <Button variant="secondary" size="sm" icon="ticket" onClick={() => setDialog({})} disabled={busy}>
            {t('bookings.file.ticket.add')}
          </Button>
        ) : undefined
      }
    >
      <Table
        columns={columns}
        rows={file.tickets}
        rowKey={(row) => row.id}
        caption={t('bookings.file.tab.tickets')}
        empty={<EmptyState compact icon="ticket" title={t('bookings.file.ticket.empty')} description={rules.canTicket ? undefined : t('bookings.file.ticket.after_confirmation')} />}
      />
      {dialog && <TicketDialog ticket={dialog.ticket} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function TicketDialog({ ticket, onClose }: { ticket?: FileTicket; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { file, busy, run } = useFileWriter();
  const lines = file.lines.filter((line) => line.status !== 'cancelled' && line.kind !== 'discount' && line.kind !== 'penalty');
  const flights = lines.filter((line) => line.kind === 'flight');
  const [lineId, setLineId] = useState(ticket?.booking_line_id ?? (flights.length === 1 ? (flights[0]?.id ?? '') : lines.length === 1 ? (lines[0]?.id ?? '') : ''));
  const [number, setNumber] = useState(ticket?.ticket_no ?? '');
  const [travellerId, setTravellerId] = useState(ticket?.traveller_id ?? '');
  const [airline, setAirline] = useState(ticket?.airline ?? '');
  const [pnr, setPnr] = useState(ticket?.pnr ?? '');
  const [issuedOn, setIssuedOn] = useState(ticket?.issued_on ?? '');
  const [fare, setFare] = useState<number | null>(ticket?.fare_minor ?? null);
  const [taxes, setTaxes] = useState<number | null>(ticket?.taxes_minor ?? null);
  const [status, setStatus] = useState<TicketStatus>(ticket?.status ?? 'issued');
  const [notes, setNotes] = useState(ticket?.notes ?? '');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const travellers = file.travellers.filter((x) => x.status === 'active' || x.id === ticket?.traveller_id);

  const send = async () => {
    const found: Record<string, string> = {};
    if (!ticket && !lineId) found.line = t('common.field.required');
    if (number.trim().length < 3) found.number = t('bookings.field.too_short', { min: 3 });
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const body: TicketInput = {
      ticket_no: number.trim(),
      traveller_id: travellerId || null,
      airline: trimOrNull(airline),
      pnr: trimOrNull(pnr),
      issued_on: issuedOn || null,
      fare_minor: fare,
      taxes_minor: taxes,
      notes: trimOrNull(notes),
    };
    const result = ticket
      ? await run((version) => fileApi.editTicket(file.id, version, ticket.id, { ...body, status }), t('bookings.file.done.ticket_edited', { number: body.ticket_no ?? '' }))
      : await run((version) => fileApi.addTicket(file.id, version, { ...body, booking_line_id: lineId }), t('bookings.file.done.ticket_added', { number: body.ticket_no ?? '' }));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={ticket ? t('bookings.file.ticket.edit', { number: ticket.ticket_no }) : t('bookings.file.ticket.add')}
      confirmLabel={ticket ? t('common.save') : t('common.add')}
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="lg"
    >
      <FormGrid columns={2}>
        {!ticket && (
          <Field label={t('bookings.file.ticket.line')} required error={problems.line} span="full">
            <Select value={lineId} onChange={setLineId} placeholder={t('common.select')} options={lines.map((line) => ({ value: line.id, label: `${t(enumKey('booking_line_kind', line.kind))} — ${line.label}` }))} />
          </Field>
        )}
        <Field label={t('bookings.file.ticket.number')} required error={problems.number}>
          <Input value={number} onValueChange={setNumber} dir="ltr" maxLength={40} autoComplete="off" data-autofocus />
        </Field>
        <Field label={t('bookings.file.ticket.pnr')}>
          <Input value={pnr} onValueChange={setPnr} dir="ltr" maxLength={60} autoComplete="off" />
        </Field>
        <Field label={t('bookings.file.ticket.airline')}>
          <Input value={airline} onValueChange={setAirline} maxLength={60} />
        </Field>
        <Field label={t('bookings.field.traveller')}>
          <Select value={travellerId} onChange={setTravellerId} placeholder={t('common.none')} options={travellers.map((x) => ({ value: x.id, label: personName(x.person, lang) }))} />
        </Field>
        <Field label={t('bookings.file.ticket.issued_on')}>
          <DateInput value={issuedOn} onChange={setIssuedOn} />
        </Field>
        {ticket && (
          <Field label={t('common.status')}>
            <Select<TicketStatus> value={status} onChange={(value) => value && setStatus(value)} options={TICKET_STATUSES.map((value) => ({ value, label: t(`bookings.file.ticket.status.${value}`) }))} />
          </Field>
        )}
        <Field label={t('bookings.file.ticket.fare')}>
          <MoneyInput value={fare} onChange={setFare} currency={file.currency} />
        </Field>
        <Field label={t('bookings.file.ticket.taxes')}>
          <MoneyInput value={taxes} onChange={setTaxes} currency={file.currency} />
        </Field>
      </FormGrid>
      <Field label={t('common.notes')}>
        <Textarea value={notes} onValueChange={setNotes} rows={2} maxLength={1000} />
      </Field>
    </ActionDialog>
  );
}
