import { Alert, AsyncSelect } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { type BookingHit, searchBookings } from '../data/account';

export interface BookingSelectProps {
  value: BookingHit | null;
  onChange: (booking: BookingHit | null) => void;
  invalid?: boolean;
}

/** Picks a file inside a form (a refund request, an invoice): searches the bookings list by reference or customer. */
export function BookingSelect({ value, onChange, invalid }: BookingSelectProps) {
  const { t } = useI18n();
  const { can } = useAuth();
  if (!can('bookings.read')) {
    return (
      <Alert tone="warn" title={t('money.picker.forbidden_title')}>
        {t('money.picker.forbidden_text')}
      </Alert>
    );
  }
  return (
    <AsyncSelect<BookingHit>
      value={value}
      onChange={onChange}
      invalid={invalid}
      leadingIcon="booking"
      placeholder={t('money.picker.search')}
      getKey={(booking) => booking.id}
      getLabel={(booking) => (booking.customer_name ? `${booking.ref} — ${booking.customer_name}` : booking.ref)}
      load={(q, signal) => searchBookings({ q, with_balance: false, limit: 15 }, signal).then((list) => list.items)}
    />
  );
}
