// Pieces the lead screens share: the status pill, the follow-up date and time, and the pickers of a colleague,
// a departure and a booking.
import type { LeadStatus } from '@voyage/shared';
import { AsyncSelect, DateInput, DateText, Input, Money, Select, StatusPill, enumKey } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { useTripTitle } from '../../core/tripTitle';
import { OPEN_LEAD_STATUSES, searchBookings, searchDepartures, useColleagues, type BookingOption, type DepartureOption, type Lead } from './leadsData';
import { Ltr } from './parts';
import { BOOKING_STATUS_TONE, LEAD_STATUS_TONE } from './tones';

export function LeadStatusPill({ status }: { status: LeadStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={LEAD_STATUS_TONE[status]}>{t(enumKey('lead_status', status))}</StatusPill>;
}

/** A follow-up whose time has come on a lead that is still open. */
export function isOverdue(lead: Pick<Lead, 'status' | 'next_action_at'>, now: number = Date.now()): boolean {
  return lead.next_action_at !== null && OPEN_LEAD_STATUSES.includes(lead.status) && new Date(lead.next_action_at).getTime() <= now;
}

/** When the lead is to be called back, with a warning once the time has come. */
export function NextAction({ lead }: { lead: Pick<Lead, 'status' | 'next_action_at'> }) {
  const { t } = useI18n();
  if (!lead.next_action_at) return <>—</>;
  return (
    <span className="crm-inline">
      <DateText value={lead.next_action_at} format="datetime" />
      {isOverdue(lead) ? (
        <StatusPill tone="warn" icon="clock">
          {t('crm.lead.overdue')}
        </StatusPill>
      ) : null}
    </span>
  );
}

/** A day and an hour in the user's own time: the kit has a date input, the browser has the time input. */
export function DateTimeField({ day, time, onChange, min, labels }: { day: string; time: string; onChange: (day: string, time: string) => void; min?: string; labels: { day: string; time: string } }) {
  return (
    <div className="crm-datetime">
      <DateInput aria-label={labels.day} value={day} min={min} onChange={(next) => onChange(next, time)} />
      <Input type="time" aria-label={labels.time} value={time} disabled={day === ''} onValueChange={(next) => onChange(day, next)} />
    </div>
  );
}

/** Who follows the lead. The list comes from GET /users/directory, which every signed-in user may read. */
export function ColleagueSelect({ value, onChange, placeholder, 'aria-label': ariaLabel }: { value: string; onChange: (userId: string) => void; placeholder: string; 'aria-label'?: string }) {
  const colleagues = useColleagues();
  const options = (colleagues.data ?? []).map((colleague) => ({ value: colleague.id, label: colleague.full_name }));
  return <Select aria-label={ariaLabel} value={options.some((option) => option.value === value) ? value : ''} onChange={onChange} placeholder={placeholder} options={options} disabled={colleagues.isPending} />;
}

export function DeparturePicker({ value, onChange }: { value: DepartureOption | null; onChange: (departure: DepartureOption | null) => void }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  return (
    <AsyncSelect<DepartureOption>
      value={value}
      onChange={onChange}
      leadingIcon="departure"
      placeholder={t('crm.lead.departure_placeholder')}
      getKey={(departure) => departure.id}
      getLabel={(departure) => `${departure.code} · ${tripTitle(departure)}`}
      load={searchDepartures}
      renderOption={(departure) => (
        <span className="crm-option">
          <span>{tripTitle(departure)}</span>
          <span className="bv-muted crm-option__facts">
            <Ltr>{departure.code}</Ltr>
            {departure.departs_on ? <DateText value={departure.departs_on} format="short" /> : null}
          </span>
        </span>
      )}
    />
  );
}

export function BookingPicker({ value, onChange }: { value: BookingOption | null; onChange: (booking: BookingOption | null) => void }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  return (
    <AsyncSelect<BookingOption>
      value={value}
      onChange={onChange}
      autoFocus
      leadingIcon="booking"
      placeholder={t('crm.lead.booking_placeholder')}
      getKey={(booking) => booking.id}
      getLabel={(booking) => (booking.customer_name ? `${booking.ref} · ${booking.customer_name}` : booking.ref)}
      load={searchBookings}
      renderOption={(booking) => (
        <span className="crm-option">
          <span className="crm-inline">
            <Ltr>{booking.ref}</Ltr>
            <StatusPill tone={BOOKING_STATUS_TONE[booking.status]}>{t(enumKey('booking_status', booking.status))}</StatusPill>
          </span>
          <span className="bv-muted crm-option__facts">
            {booking.customer_name ? <span>{booking.customer_name}</span> : null}
            {booking.departure_title ? <span>{tripTitle(booking)}</span> : null}
            <Money minor={booking.total_minor} currency={booking.currency} />
          </span>
        </span>
      )}
    />
  );
}
