import { useState, type ChangeEvent, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { useFieldControl } from './Field';
import { Icon } from './Icon';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Draws the error outline. Inside a Field with an error this is automatic. */
  invalid?: boolean;
  /** Shown inside the box before the text (an icon, a unit). */
  leading?: ReactNode;
  /** Shown inside the box after the text (a unit, a small button). */
  trailing?: ReactNode;
  /** The new text, without reading it from the event. */
  onValueChange?: (value: string) => void;
  size?: 'sm' | 'md';
  ref?: Ref<HTMLInputElement>;
}

export function Input({ invalid, leading, trailing, onValueChange, onChange, size = 'md', className, style, id, required, ref, ...rest }: InputProps) {
  const field = useFieldControl({ id, required, invalid, 'aria-describedby': rest['aria-describedby'] });
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange?.(event);
    onValueChange?.(event.target.value);
  };
  return (
    <div className={cx('bv-input', size === 'sm' && 'bv-input--sm', field.invalid && 'bv-input--invalid', rest.disabled && 'is-disabled', className)} style={style}>
      {leading !== undefined && leading !== null ? <span className="bv-input__adorn">{leading}</span> : null}
      <input
        {...rest}
        ref={ref}
        id={field.id}
        required={field.required}
        aria-invalid={field['aria-invalid']}
        aria-describedby={field['aria-describedby']}
        className="bv-input__control"
        onChange={handleChange}
      />
      {trailing !== undefined && trailing !== null ? <span className="bv-input__adorn">{trailing}</span> : null}
    </div>
  );
}

export interface PasswordInputProps extends Omit<InputProps, 'type' | 'trailing'> {}

/** A password box with a button that shows or hides what was typed. */
export function PasswordInput(props: PasswordInputProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <Input
      {...props}
      type={visible ? 'text' : 'password'}
      spellCheck={false}
      autoCapitalize="none"
      trailing={
        <button
          type="button"
          className="bv-input__button"
          onClick={() => setVisible((v) => !v)}
          aria-label={t(visible ? 'common.password.hide' : 'common.password.show')}
          aria-pressed={visible}
          disabled={props.disabled}
        >
          <Icon name={visible ? 'hide' : 'show'} size={18} />
        </button>
      }
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  onValueChange?: (value: string) => void;
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ invalid, onValueChange, onChange, className, id, required, rows = 3, ref, ...rest }: TextareaProps) {
  const field = useFieldControl({ id, required, invalid, 'aria-describedby': rest['aria-describedby'] });
  return (
    <textarea
      {...rest}
      ref={ref}
      id={field.id}
      rows={rows}
      required={field.required}
      aria-invalid={field['aria-invalid']}
      aria-describedby={field['aria-describedby']}
      className={cx('bv-textarea', field.invalid && 'bv-textarea--invalid', className)}
      onChange={(event) => {
        onChange?.(event);
        onValueChange?.(event.target.value);
      }}
    />
  );
}
