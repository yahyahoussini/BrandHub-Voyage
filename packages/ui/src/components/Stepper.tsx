import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { Icon } from './Icon';

export interface StepItem {
  id: string;
  label: string;
  /** A short line under the label on wide screens. */
  description?: string;
}

export interface StepperProps {
  steps: ReadonlyArray<StepItem>;
  /** The id of the step being filled in. */
  current: string;
  /** Lets the person go back to a step already done by pressing it. Steps ahead stay closed. */
  onStepClick?: (id: string) => void;
  className?: string;
}

/** Where the person is in a wizard (new booking: client → travellers → prices → payment). */
export function Stepper({ steps, current, onStepClick, className }: StepperProps) {
  const { t } = useI18n();
  const currentIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === current),
  );
  return (
    <nav className={cx('bv-stepper', className)} aria-label={t('common.step_of', { current: currentIndex + 1, total: steps.length })}>
      <p className="bv-stepper__summary">
        <span className="bv-stepper__count">{t('common.step_of', { current: currentIndex + 1, total: steps.length })}</span>
        <span className="bv-stepper__current">{steps[currentIndex]?.label}</span>
      </p>
      <ol className="bv-stepper__list">
        {steps.map((step, index) => {
          const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo';
          const body = (
            <>
              <span className="bv-stepper__marker bv-num" aria-hidden="true">
                {state === 'done' ? <Icon name="check" size={16} /> : index + 1}
              </span>
              <span className="bv-stepper__text">
                <span className="bv-stepper__label">{step.label}</span>
                {step.description ? <span className="bv-stepper__description">{step.description}</span> : null}
              </span>
            </>
          );
          return (
            <li key={step.id} className={cx('bv-stepper__step', `is-${state}`)} aria-current={state === 'current' ? 'step' : undefined}>
              {state === 'done' && onStepClick ? (
                <button type="button" className="bv-stepper__button" onClick={() => onStepClick(step.id)}>
                  {body}
                </button>
              ) : (
                <span className="bv-stepper__button">{body}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
