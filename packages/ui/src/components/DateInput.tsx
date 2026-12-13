import type { Ref } from 'react';
import { Input, type InputProps } from './Input';

export interface DateInputProps extends Omit<InputProps, 'type' | 'value' | 'onChange' | 'onValueChange' | 'min' | 'max' | 'leading' | 'trailing'> {
  /** 'YYYY-MM-DD', or '' for no date. */
  value: string | null | undefined;
  /** Receives 'YYYY-MM-DD', or '' when the date is cleared. */
  onChange: (value: string) => void;
  /** Earliest and latest day allowed, 'YYYY-MM-DD'. */
  min?: string;
  max?: string;
  ref?: Ref<HTMLInputElement>;
}

/** The browser's own date picker: the right calendar and keyboard on every phone, and the value is always 'YYYY-MM-DD'. */
export function DateInput({ value, onChange, ...rest }: DateInputProps) {
  return <Input {...rest} type="date" value={value ?? ''} onValueChange={onChange} />;
}
