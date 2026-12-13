import { useId } from 'react';
import type { PaymentMethod } from '@voyage/shared';
import { Icon, cx, enumKey, useFieldControl } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { METHOD_ICON } from '../lib';

export interface MethodPickerProps<M extends PaymentMethod> {
  methods: readonly M[];
  value: M;
  onChange: (method: M) => void;
  disabled?: boolean;
}

/**
 * The ways of paying as large tiles, all visible: a cashier picks one in a single press. The kit's Segmented
 * stops at five choices and a receipt has six, so this is the module's own radio group (native radios underneath:
 * arrows move, the chosen tile is bold and ticked as well as coloured).
 */
export function MethodPicker<M extends PaymentMethod>({ methods, value, onChange, disabled = false }: MethodPickerProps<M>) {
  const { t } = useI18n();
  const name = useId();
  const field = useFieldControl();
  return (
    <div className="money-methods" role="radiogroup" aria-labelledby={field['aria-labelledby']} aria-describedby={field['aria-describedby']}>
      {methods.map((method) => {
        const checked = method === value;
        return (
          <label key={method} className={cx('money-method', checked && 'money-method--checked', disabled && 'money-method--disabled')}>
            <input type="radio" className="money-method__input" name={name} value={method} checked={checked} disabled={disabled} onChange={() => onChange(method)} />
            <Icon name={METHOD_ICON[method]} size={20} />
            <span className="money-method__label">{t(enumKey('payment_method', method))}</span>
            {checked ? <Icon name="check" size={16} className="money-method__tick" /> : null}
          </label>
        );
      })}
    </div>
  );
}
