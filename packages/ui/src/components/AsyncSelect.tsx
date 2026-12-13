// Search-as-you-type picker: type a few letters, the list comes from the server, pick with the keyboard or a tap.
// Used wherever a record is chosen among many (a person, a departure, a supplier, a hotel).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { useDebounced, useOutsidePress, usePopoverPosition } from '../lib/dom';
import { errorText } from '../lib/errors';
import { useFieldControl } from './Field';
import { Icon, type IconName } from './Icon';

export interface AsyncSelectProps<T> {
  /** The chosen record, or null. */
  value: T | null;
  onChange: (value: T | null) => void;
  /** Fetches the choices for what was typed ('' when the list opens). Pass the signal to the request so stale searches are cancelled. */
  load: (query: string, signal: AbortSignal) => Promise<ReadonlyArray<T>>;
  /** A stable identity (the record's id). */
  getKey: (option: T) => string;
  /** The text shown in the box once chosen, and in the list unless renderOption is given. */
  getLabel: (option: T) => string;
  /** A richer line for the list (name + phone, departure + dates…). */
  renderOption?: (option: T, state: { active: boolean; selected: boolean }) => ReactNode;
  /** Shows a button that empties the choice. Default true. */
  clearable?: boolean;
  placeholder?: string;
  /** Letters needed before searching. Default 0: the list opens with the server's first results. */
  minChars?: number;
  /** Pause after typing before searching, in ms. Default 250. */
  debounce?: number;
  /** Adds a last line "Créer « … »" that hands what was typed to the caller (open a creation form). */
  onCreate?: (query: string) => void;
  leadingIcon?: IconName;
  disabled?: boolean;
  invalid?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  autoFocus?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  className?: string;
}

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

export function AsyncSelect<T>({
  value,
  onChange,
  load,
  getKey,
  getLabel,
  renderOption,
  clearable = true,
  placeholder,
  minChars = 0,
  debounce = 250,
  onCreate,
  leadingIcon,
  disabled = false,
  invalid,
  required,
  id,
  name,
  autoFocus,
  className,
  ...aria
}: AsyncSelectProps<T>) {
  const { t } = useI18n();
  const field = useFieldControl({ id, required, invalid, 'aria-describedby': aria['aria-describedby'] });
  const auto = useId();
  const listId = `${auto}-list`;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<ReadonlyArray<T>>([]);
  const [state, setState] = useState<LoadState>('idle');
  const [problem, setProblem] = useState('');
  const [active, setActive] = useState(-1);

  const searched = useDebounced(query, debounce);
  const position = usePopoverPosition(wrapperRef, open, { matchWidth: true });
  // The loader is usually an inline function; reading it through a ref keeps one request per search, not per render.
  const loadRef = useRef(load);
  loadRef.current = load;
  // Same for the translator: it only words a failure, and a language switch must not restart the search.
  const wording = useRef(t);
  wording.current = t;

  const close = () => {
    setOpen(false);
    setQuery('');
    setActive(-1);
  };
  useOutsidePress([wrapperRef, listRef], open, close);

  const term = searched.trim();
  const tooShort = term.length < minChars;

  useEffect(() => {
    if (!open) return;
    if (tooShort) {
      setOptions([]);
      setState('idle');
      return;
    }
    const controller = new AbortController();
    setState('loading');
    loadRef.current(term, controller.signal).then(
      (found) => {
        if (controller.signal.aborted) return;
        setOptions(found);
        setState('ready');
        setActive(found.length > 0 ? 0 : -1);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setOptions([]);
        setProblem(errorText(error, wording.current));
        setState('error');
      },
    );
    return () => controller.abort();
  }, [open, term, tooShort]);

  const createQuery = onCreate && query.trim() !== '' ? query.trim() : null;
  const lineCount = options.length + (createQuery !== null ? 1 : 0);
  const optionId = (index: number) => `${auto}-option-${index}`;

  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${auto}-option-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, auto]);

  const choose = (index: number) => {
    const option = options[index];
    if (option !== undefined) {
      onChange(option);
      close();
    } else if (createQuery !== null && index === options.length) {
      close();
      onCreate?.(createQuery);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) setOpen(true);
        else if (lineCount > 0) setActive((i) => (i + 1) % lineCount);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) setOpen(true);
        else if (lineCount > 0) setActive((i) => (i <= 0 ? lineCount - 1 : i - 1));
        break;
      case 'Enter':
        if (open) {
          // Never submit the surrounding form while the list is open.
          event.preventDefault();
          if (active >= 0) choose(active);
        }
        break;
      case 'Escape':
        if (open) {
          // Handled here: a surrounding Modal must stay open.
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        break;
      case 'Tab':
        if (open) close();
        break;
      default:
        break;
    }
  };

  const selectedKey = value !== null ? getKey(value) : null;
  const selectedLabel = value !== null ? getLabel(value) : '';
  const showClear = clearable && value !== null && !disabled;

  return (
    <div
      ref={wrapperRef}
      className={cx('bv-input', 'bv-async', field.invalid && 'bv-input--invalid', disabled && 'is-disabled', open && 'is-open', className)}
      onMouseDown={(event) => {
        // A press on the frame (not on the text) still opens the list and keeps the caret in the box.
        if (event.target !== inputRef.current && !disabled) {
          event.preventDefault();
          inputRef.current?.focus();
          setOpen(true);
        }
      }}
    >
      <span className="bv-input__adorn">
        <Icon name={leadingIcon ?? 'search'} size={18} />
      </span>
      <input
        ref={inputRef}
        id={field.id}
        name={name}
        className="bv-input__control"
        type="text"
        role="combobox"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        required={field.required}
        placeholder={open && selectedLabel ? selectedLabel : placeholder}
        value={open ? query : selectedLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
        aria-invalid={field['aria-invalid']}
        aria-describedby={field['aria-describedby']}
        aria-label={aria['aria-label']}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(-1);
          if (!open) setOpen(true);
        }}
        onClick={() => {
          if (!open) setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {showClear ? (
        <button
          type="button"
          className="bv-input__button"
          aria-label={t('common.clear')}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => {
            onChange(null);
            close();
            inputRef.current?.focus();
          }}
        >
          <Icon name="close" size={16} />
        </button>
      ) : null}
      <span className="bv-input__adorn bv-async__chevron">
        <Icon name="chevron-down" size={18} />
      </span>
      {open && position
        ? createPortal(
            // preventDefault on mousedown keeps the caret in the box while a line is pressed.
            <div ref={listRef} className="bv-popover bv-async__list" style={position} onMouseDown={(event) => event.preventDefault()}>
              <div id={listId} role="listbox" aria-label={aria['aria-label'] ?? placeholder ?? t('common.select')}>
                {options.map((option, index) => {
                  const key = getKey(option);
                  const isSelected = key === selectedKey;
                  const isActive = index === active;
                  return (
                    <div
                      key={key}
                      id={optionId(index)}
                      role="option"
                      aria-selected={isSelected}
                      className={cx('bv-option', isActive && 'is-active', isSelected && 'is-selected')}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(index)}
                    >
                      <span className="bv-option__body">{renderOption ? renderOption(option, { active: isActive, selected: isSelected }) : getLabel(option)}</span>
                      {isSelected ? <Icon name="check" size={16} /> : null}
                    </div>
                  );
                })}
                {createQuery !== null ? (
                  <div
                    id={optionId(options.length)}
                    role="option"
                    aria-selected={false}
                    className={cx('bv-option', 'bv-option--create', active === options.length && 'is-active')}
                    onMouseEnter={() => setActive(options.length)}
                    onClick={() => choose(options.length)}
                  >
                    <Icon name="add" size={16} />
                    <span className="bv-option__body">{t('common.async.create', { query: createQuery })}</span>
                  </div>
                ) : null}
              </div>
              <div className="bv-async__status" role="status">
                {state === 'loading' ? (
                  <span className="bv-async__note">
                    <Icon name="loading" size={16} /> {t('common.loading')}
                  </span>
                ) : state === 'error' ? (
                  <span className="bv-async__note bv-async__note--error">{problem}</span>
                ) : tooShort ? (
                  <span className="bv-async__note">{t('common.async.type_to_search')}</span>
                ) : state === 'ready' && options.length === 0 ? (
                  <span className="bv-async__note">{t('common.no_results')}</span>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
