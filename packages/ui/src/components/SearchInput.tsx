import { useEffect, useRef, useState, type Ref } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { useFieldControl } from './Field';
import { Icon } from './Icon';
import { Input, type InputProps } from './Input';

export interface SearchInputProps extends Omit<InputProps, 'type' | 'value' | 'onChange' | 'onValueChange' | 'leading' | 'trailing'> {
  /** The search text the list is filtered by. */
  value: string;
  /** Called once typing pauses (and at once on Enter or when cleared), not on every key. */
  onChange: (value: string) => void;
  /** Pause before onChange, in ms. Default 300. */
  delay?: number;
  ref?: Ref<HTMLInputElement>;
}

export function SearchInput({ value, onChange, delay = 300, placeholder, onKeyDown, ...rest }: SearchInputProps) {
  const { t } = useI18n();
  // Inside a Field the field's label names the box; alone, it names itself "Rechercher".
  const labelled = useFieldControl().id !== undefined || rest.id !== undefined || rest['aria-labelledby'] !== undefined;
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sent = useRef(value);

  // A value changed from outside (filters reset) replaces what is typed.
  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value;
      setText(value);
    }
  }, [value]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const emit = (next: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (next !== sent.current) {
      sent.current = next;
      onChange(next);
    }
  };

  const handleText = (next: string) => {
    setText(next);
    if (timer.current) clearTimeout(timer.current);
    if (next === '') emit('');
    else timer.current = setTimeout(() => emit(next.trim()), delay);
  };

  return (
    <Input
      {...rest}
      type="search"
      role="searchbox"
      enterKeyHint="search"
      autoComplete="off"
      placeholder={placeholder ?? t('common.search_placeholder')}
      aria-label={rest['aria-label'] ?? (labelled ? undefined : t('common.search'))}
      value={text}
      leading={<Icon name="search" size={18} />}
      trailing={
        text !== '' ? (
          <button type="button" className="bv-input__button" onClick={() => handleText('')} aria-label={t('common.clear')} disabled={rest.disabled}>
            <Icon name="close" size={16} />
          </button>
        ) : undefined
      }
      onValueChange={handleText}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          emit(text.trim());
        }
        onKeyDown?.(event);
      }}
    />
  );
}
