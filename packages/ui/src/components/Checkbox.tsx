import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../lib/cx';
import { useFieldControl } from './Field';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'checked' | 'size' | 'children'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The text beside the box. Without it, give `aria-label`. */
  label?: ReactNode;
  /** A second, quieter line under the label. */
  description?: ReactNode;
  /** Neither on nor off: "some of the lines are selected". */
  indeterminate?: boolean;
}

export function Checkbox({ checked, onChange, label, description, indeterminate = false, className, id, ...rest }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  const field = useFieldControl({ 'aria-describedby': rest['aria-describedby'] });
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label className={cx('bv-check', rest.disabled && 'is-disabled', className)}>
      <input
        {...rest}
        ref={ref}
        id={id}
        type="checkbox"
        className="bv-check__input"
        checked={checked}
        aria-describedby={field['aria-describedby']}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label !== undefined || description !== undefined ? (
        <span className="bv-check__text">
          {label !== undefined ? <span className="bv-check__label">{label}</span> : null}
          {description !== undefined ? <span className="bv-check__description">{description}</span> : null}
        </span>
      ) : null}
    </label>
  );
}

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'checked' | 'size' | 'children' | 'role'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
}

/** An on/off setting that takes effect as a setting (a rule, a feature); for "I agree" or a selection use Checkbox. */
export function Switch({ checked, onChange, label, description, className, ...rest }: SwitchProps) {
  const field = useFieldControl({ 'aria-describedby': rest['aria-describedby'] });
  return (
    <label className={cx('bv-switch', rest.disabled && 'is-disabled', className)}>
      <input
        {...rest}
        type="checkbox"
        role="switch"
        className="bv-switch__input"
        checked={checked}
        aria-checked={checked}
        aria-describedby={field['aria-describedby']}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label !== undefined || description !== undefined ? (
        <span className="bv-check__text">
          {label !== undefined ? <span className="bv-check__label">{label}</span> : null}
          {description !== undefined ? <span className="bv-check__description">{description}</span> : null}
        </span>
      ) : null}
    </label>
  );
}
