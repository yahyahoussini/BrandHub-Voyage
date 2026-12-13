import type { Ref, SelectHTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import { useFieldControl } from './Field';
import { Icon } from './Icon';

export interface SelectOption<V extends string = string> {
  value: V;
  label: string;
  disabled?: boolean;
}

export interface SelectProps<V extends string = string> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'size' | 'multiple'> {
  options: ReadonlyArray<SelectOption<V>>;
  /** The chosen value; '' while nothing is chosen (needs `placeholder`). */
  value: V | '';
  /** Receives '' when the placeholder line is chosen again. */
  onChange: (value: V | '') => void;
  /** A first line with the empty value: "Choisir…", or "Tous" for a filter. */
  placeholder?: string;
  invalid?: boolean;
  size?: 'sm' | 'md';
  ref?: Ref<HTMLSelectElement>;
}

/** The native list: right for short closed lists (statuses, kinds). For long or searched lists use AsyncSelect. */
export function Select<V extends string = string>({ options, value, onChange, placeholder, invalid, size = 'md', className, style, id, required, ref, ...rest }: SelectProps<V>) {
  const field = useFieldControl({ id, required, invalid, 'aria-describedby': rest['aria-describedby'] });
  return (
    <div className={cx('bv-select', size === 'sm' && 'bv-select--sm', field.invalid && 'bv-select--invalid', rest.disabled && 'is-disabled', className)} style={style}>
      <select
        {...rest}
        ref={ref}
        id={field.id}
        required={field.required}
        aria-invalid={field['aria-invalid']}
        aria-describedby={field['aria-describedby']}
        className="bv-select__control"
        value={value}
        onChange={(event) => onChange(event.target.value as V | '')}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <span className="bv-select__chevron">
        <Icon name="chevron-down" size={18} />
      </span>
    </div>
  );
}
