// Pickers for records other modules own: a supplier (catalogue), a departure (departures), a file sold line by line (bookings).
import { AsyncSelect, enumKey, formatDate } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { loadDepartures, loadFreeBookings, loadSuppliers, useSupplierName, type BookingChoice, type DepartureChoice, type SupplierChoice } from '../data/common';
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
        <span className="finance-option">
          <span>{option.name}</span>
          <span className="bv-muted">
            {[option.kind ? t(enumKey('supplier_kind', option.kind)) : null, option.city, option.default_currency, option.is_active === false ? t('common.archived') : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      )}
      leadingIcon="supplier"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('finance.pick.supplier')}
      aria-label={ariaLabel ?? t('finance.supplier')}
    />
  );
}

/** The "supplier" filter of a list. The address only carries the id: the name is read from the supplier itself. */
export function SupplierFilter({ supplierId, onChange }: { supplierId: string; onChange: (supplierId: string) => void }) {
  const { t } = useI18n();
  const chosen = useSupplierName(supplierId);
  return (
    <SupplierPicker
      value={supplierId === '' ? null : { id: supplierId, name: chosen.data?.name ?? '…' }}
      onChange={(supplier) => onChange(supplier?.id ?? '')}
      placeholder={t('finance.all_suppliers')}
      aria-label={t('finance.supplier')}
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
        <span className="finance-option">
          <span>
            <span dir="ltr">{option.code}</span> · {tripTitle(option)}
          </span>
          <span className="bv-muted">
            {formatDate(option.departs_on, lang)} · {t(enumKey('departure_status', option.status))}
          </span>
        </span>
      )}
      leadingIcon="departure"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('finance.pick.departure')}
      aria-label={ariaLabel ?? t('finance.departure')}
    />
  );
}

export function FreeBookingPicker({ value, onChange, invalid, disabled, placeholder, 'aria-label': ariaLabel }: PickerProps<BookingChoice>) {
  const { t } = useI18n();
  return (
    <AsyncSelect<BookingChoice>
      value={value}
      onChange={onChange}
      load={loadFreeBookings}
      getKey={(option) => option.id}
      getLabel={(option) => option.ref}
      renderOption={(option) => (
        <span className="finance-option">
          <span dir="ltr">{option.ref}</span>
          <span className="bv-muted">{[t(enumKey('booking_kind', option.kind)), option.customer_name].filter(Boolean).join(' · ')}</span>
        </span>
      )}
      leadingIcon="booking"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('finance.pick.booking')}
      aria-label={ariaLabel ?? t('finance.booking')}
    />
  );
}
