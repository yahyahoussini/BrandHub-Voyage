// Pickers for records other modules own: a supplier (catalogue), a departure (departures), a booking file (bookings).
import { AsyncSelect, enumKey, formatDate } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { loadBookings, loadDepartures, loadSuppliers, useDepartureName, type BookingChoice, type DepartureChoice, type SupplierChoice } from '../data/common';
import { useTripTitle } from '../../../core/tripTitle';

interface PickerProps<T> {
  value: T | null;
  onChange: (value: T | null) => void;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  'aria-label'?: string;
}

export function SupplierPicker({ value, onChange, invalid, disabled, placeholder, 'aria-label': ariaLabel }: PickerProps<SupplierChoice>) {
  const { t } = useI18n();
  return (
    <AsyncSelect<SupplierChoice>
      value={value}
      onChange={onChange}
      load={loadSuppliers}
      getKey={(option) => option.id}
      getLabel={(option) => option.name}
      renderOption={(option) => (
        <span className="quality-option">
          <span>{option.name}</span>
          <span className="bv-muted">
            {[option.kind ? t(enumKey('supplier_kind', option.kind)) : null, option.city, option.is_active === false ? t('common.archived') : null].filter(Boolean).join(' · ')}
          </span>
        </span>
      )}
      leadingIcon="supplier"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('quality.pick.supplier')}
      aria-label={ariaLabel ?? t('quality.supplier')}
    />
  );
}

export function DeparturePicker({ value, onChange, invalid, disabled, placeholder, 'aria-label': ariaLabel }: PickerProps<DepartureChoice>) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  return (
    <AsyncSelect<DepartureChoice>
      value={value}
      onChange={onChange}
      load={loadDepartures}
      getKey={(option) => option.id}
      getLabel={(option) => (option.title ? `${option.code} · ${tripTitle(option)}` : option.code)}
      renderOption={(option) => (
        <span className="quality-option">
          <span>
            <span dir="ltr">{option.code}</span>
            {option.title ? ` · ${tripTitle(option)}` : ''}
          </span>
          <span className="bv-muted">
            {formatDate(option.departs_on, lang)} · {t(enumKey('departure_status', option.status))}
          </span>
        </span>
      )}
      leadingIcon="departure"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('quality.pick.departure')}
      aria-label={ariaLabel ?? t('quality.departure')}
    />
  );
}

/** The "departure" filter of a list. The address only carries the id: the code is read from the departure itself. */
export function DepartureFilter({ departureId, onChange }: { departureId: string; onChange: (departureId: string) => void }) {
  const { t } = useI18n();
  const chosen = useDepartureName(departureId);
  const value: DepartureChoice | null =
    departureId === ''
      ? null
      : { id: departureId, code: chosen.data?.code ?? '…', title: chosen.data?.title ?? '', title_ar: chosen.data?.title_ar ?? null, status: chosen.data?.status ?? 'open', departs_on: chosen.data?.departs_on ?? '', returns_on: null };
  return <DeparturePicker value={value} onChange={(departure) => onChange(departure?.id ?? '')} placeholder={t('quality.all_departures')} aria-label={t('quality.departure')} />;
}

export function BookingPicker({ value, onChange, invalid, disabled, placeholder, 'aria-label': ariaLabel }: PickerProps<BookingChoice>) {
  const { t } = useI18n();
  return (
    <AsyncSelect<BookingChoice>
      value={value}
      onChange={onChange}
      load={loadBookings}
      getKey={(option) => option.id}
      getLabel={(option) => option.ref}
      renderOption={(option) => (
        <span className="quality-option">
          <span dir="ltr">{option.ref}</span>
          <span className="bv-muted">
            {[option.customer_name, option.departure_code, t(enumKey('booking_status', option.status))].filter(Boolean).join(' · ')}
          </span>
        </span>
      )}
      leadingIcon="booking"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('quality.pick.booking')}
      aria-label={ariaLabel ?? t('quality.booking')}
    />
  );
}
