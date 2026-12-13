// The currency of a document and, for a foreign one, the rate it is booked at ("1 EUR = 10,85 DH").
// Left empty, the server takes the newest rate recorded on or before the document's day.
import { Field, Input, Select } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { COMMON_CURRENCIES } from '../lib';

export interface CurrencyRateProps {
  currency: string;
  onCurrency: (currency: string) => void;
  rate: string;
  onRate: (rate: string) => void;
  currencyError?: string;
  rateError?: string;
  /** The currency is fixed by something else (the invoice a payment goes against). */
  currencyLocked?: boolean;
  currencyHint?: string;
}

export function CurrencyRate({ currency, onCurrency, rate, onRate, currencyError, rateError, currencyLocked, currencyHint }: CurrencyRateProps) {
  const { t } = useI18n();
  const known = (COMMON_CURRENCIES as readonly string[]).includes(currency) ? [...COMMON_CURRENCIES] : [...COMMON_CURRENCIES, currency];
  return (
    <>
      <Field label={t('common.currency')} error={currencyError} hint={currencyHint} required>
        <Select value={currency} disabled={currencyLocked} onChange={(value) => value !== '' && onCurrency(value)} options={known.map((code) => ({ value: code, label: code }))} />
      </Field>
      {currency !== 'MAD' ? (
        <Field label={t('finance.fx.rate_of', { currency })} error={rateError} hint={t('finance.fx.rate_hint')}>
          <Input value={rate} onValueChange={onRate} inputMode="decimal" dir="ltr" maxLength={20} trailing="DH" />
        </Field>
      ) : null}
    </>
  );
}
