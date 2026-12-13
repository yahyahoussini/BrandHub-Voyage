// Field ties a label, a hint and an error to the control inside it. Kit controls read the tie through
// useFieldControl, so <Field label="Nom" error={…}><Input … /></Field> needs no ids written by hand.
import { createContext, useContext, useId, type ReactNode } from 'react';
import { cx } from '../lib/cx';

interface FieldContextValue {
  id: string;
  labelId: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
  group: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export interface FieldControlInput {
  id?: string;
  required?: boolean;
  invalid?: boolean;
  'aria-describedby'?: string;
  'aria-labelledby'?: string;
}

export interface FieldControlProps {
  id: string | undefined;
  required: boolean | undefined;
  invalid: boolean;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  /** Set only for group controls (Segmented) inside a Field with `group`: they are named by the label's id. */
  'aria-labelledby': string | undefined;
}

/** What a control must put on its element to be tied to the surrounding Field. The control's own props win. */
export function useFieldControl(own: FieldControlInput = {}): FieldControlProps {
  const field = useContext(FieldContext);
  const invalid = own.invalid ?? field?.invalid ?? false;
  return {
    id: own.id ?? (field && !field.group ? field.id : undefined),
    required: own.required ?? field?.required,
    invalid,
    'aria-describedby': own['aria-describedby'] ?? field?.describedBy,
    'aria-invalid': invalid ? true : undefined,
    'aria-labelledby': own['aria-labelledby'] ?? (field?.group ? field.labelId : undefined),
  };
}

export type FieldSpan = 1 | 2 | 3 | 4 | 'full';

export interface FieldProps {
  label: ReactNode;
  /** Help shown under the control. */
  hint?: ReactNode;
  /** A problem with the value. Shown in place of the hint and announced. */
  error?: ReactNode;
  required?: boolean;
  /** For a set of controls under one label (Segmented, several checkboxes): the label names the group. */
  group?: boolean;
  /** Columns taken inside a FormGrid. */
  span?: FieldSpan;
  /** Keeps the label for screen readers only (a search box in a toolbar). */
  hideLabel?: boolean;
  /** Use when the control inside is not a kit control and carries its own id. */
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}

export function Field({ label, hint, error, required = false, group = false, span, hideLabel = false, htmlFor, className, children }: FieldProps) {
  const auto = useId();
  const id = htmlFor ?? `${auto}-control`;
  const labelId = `${auto}-label`;
  const hintId = `${auto}-hint`;
  const errorId = `${auto}-error`;
  const hasError = error !== undefined && error !== null && error !== false && error !== '';
  const hasHint = hint !== undefined && hint !== null && hint !== false && hint !== '';
  const describedBy = hasError ? errorId : hasHint ? hintId : undefined;
  const labelContent = (
    <>
      {label}
      {required ? (
        <span className="bv-field__required" aria-hidden="true">
          *
        </span>
      ) : null}
    </>
  );

  return (
    <FieldContext.Provider value={{ id, labelId, describedBy, invalid: hasError, required, group }}>
      <div
        className={cx('bv-field', hasError && 'bv-field--invalid', span !== undefined && `bv-span-${span}`, className)}
        {...(group ? { role: 'group', 'aria-labelledby': labelId, 'aria-describedby': describedBy } : {})}
      >
        {group ? (
          <span id={labelId} className={cx('bv-field__label', hideLabel && 'bv-sr-only')}>
            {labelContent}
          </span>
        ) : (
          <label id={labelId} htmlFor={id} className={cx('bv-field__label', hideLabel && 'bv-sr-only')}>
            {labelContent}
          </label>
        )}
        {children}
        {hasError ? (
          <p id={errorId} className="bv-field__error" role="alert">
            {error}
          </p>
        ) : hasHint ? (
          <p id={hintId} className="bv-field__hint">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

export interface FormGridProps {
  /** Columns on wide screens. Two columns from 640px, the full count from 960px, one column below. Default 2. */
  columns?: 1 | 2 | 3 | 4;
  className?: string;
  children: ReactNode;
}

export function FormGrid({ columns = 2, className, children }: FormGridProps) {
  return <div className={cx('bv-form-grid', `bv-form-grid--${columns}`, className)}>{children}</div>;
}
