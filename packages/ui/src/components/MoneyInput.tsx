import { useEffect, useRef, useState, type Ref } from 'react';
import { amountText, parseAmount } from '../lib/money';
import { Input, type InputProps } from './Input';

const CURRENCY_LABEL: Record<string, string> = { MAD: 'DH', EUR: '€', USD: '$', TRY: 'TL' };

export interface MoneyInputProps extends Omit<InputProps, 'type' | 'value' | 'onChange' | 'onValueChange' | 'inputMode' | 'leading' | 'trailing'> {
  /** The amount in minor units (centimes): 125000 is 1 250,00. null for no amount. */
  value: number | null | undefined;
  /** Receives minor units while the text reads as an amount, null when the box is emptied. */
  onChange: (minor: number | null) => void;
  /** Shown after the amount: 'MAD' is written "DH". Default 'MAD'; pass null to show nothing. */
  currency?: string | null;
  /** Lets a minus sign through (corrections). Default false. */
  allowNegative?: boolean;
  /** Tells the form the text is not an amount (true) or is fine again (false), so it can refuse to save. */
  onValidityChange?: (invalid: boolean) => void;
  ref?: Ref<HTMLInputElement>;
}

/** An amount typed the way it is written in Morocco ("1 250,00"; "1250.5" is understood too), held as integer minor units. */
export function MoneyInput({ value, onChange, currency = 'MAD', allowNegative = false, onValidityChange, onBlur, onFocus, invalid, className, ...rest }: MoneyInputProps) {
  const [text, setText] = useState(() => amountText(value));
  const [bad, setBad] = useState(false);
  const focused = useRef(false);
  const lastSent = useRef<number | null>(value ?? null);

  // Follow a value set from outside (form reset, computed default) unless the person is typing it right now.
  useEffect(() => {
    const incoming = value ?? null;
    if (focused.current && incoming === lastSent.current) return;
    lastSent.current = incoming;
    setText(amountText(incoming));
    setBad(false);
  }, [value]);

  const report = (nextBad: boolean) => {
    if (nextBad !== bad) {
      setBad(nextBad);
      onValidityChange?.(nextBad);
    }
  };

  const handleText = (next: string) => {
    setText(next);
    const parsed = parseAmount(next, allowNegative);
    if (parsed.ok) {
      report(false);
      if (parsed.minor !== lastSent.current) {
        lastSent.current = parsed.minor;
        onChange(parsed.minor);
      }
    }
    // Text that is not an amount yet ("12,") is only flagged when the person leaves the box.
  };

  return (
    <Input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      dir="ltr"
      className={['bv-money-input', className].filter(Boolean).join(' ')}
      value={text}
      invalid={invalid || bad || undefined}
      trailing={currency ? <span className="bv-money-input__currency">{CURRENCY_LABEL[currency] ?? currency}</span> : undefined}
      onValueChange={handleText}
      onFocus={(event) => {
        focused.current = true;
        event.target.select();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        focused.current = false;
        const parsed = parseAmount(text, allowNegative);
        if (parsed.ok) setText(amountText(parsed.minor));
        report(!parsed.ok);
        onBlur?.(event);
      }}
    />
  );
}
