import { useId } from 'react';
import { cx } from '../lib/cx';
import { useFieldControl } from './Field';
import { Icon, type IconName } from './Icon';

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: string;
  icon?: IconName;
  disabled?: boolean;
}

export interface SegmentedProps<V extends string = string> {
  options: ReadonlyArray<SegmentedOption<V>>;
  value: V | null;
  onChange: (value: V) => void;
  /** Names the group for screen readers. Inside <Field group> the field's label is used. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
  size?: 'sm' | 'md';
  /** Stretches the choices over the full width. */
  block?: boolean;
  disabled?: boolean;
  name?: string;
  className?: string;
}

/** Two to five exclusive choices, all visible. Radio buttons underneath, so arrow keys move between the choices. */
export function Segmented<V extends string = string>({ options, value, onChange, size = 'md', block = false, disabled = false, name, className, ...aria }: SegmentedProps<V>) {
  const auto = useId();
  const field = useFieldControl({ 'aria-labelledby': aria['aria-labelledby'] });
  return (
    <div
      role="radiogroup"
      className={cx('bv-seg', size === 'sm' && 'bv-seg--sm', block && 'bv-seg--block', className)}
      aria-label={aria['aria-label']}
      aria-labelledby={aria['aria-label'] ? undefined : field['aria-labelledby']}
      aria-describedby={field['aria-describedby']}
      aria-invalid={field['aria-invalid']}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <label key={option.value} className={cx('bv-seg__item', selected && 'is-selected', (disabled || option.disabled) && 'is-disabled')}>
            <input
              type="radio"
              className="bv-sr-only"
              name={name ?? auto}
              value={option.value}
              checked={selected}
              disabled={disabled || option.disabled}
              onChange={() => onChange(option.value)}
            />
            {option.icon ? <Icon name={option.icon} size={16} /> : null}
            <span>{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}
