// A rating 1–5 said in words and figures (the stars only decorate), and its input.
import { Segmented, formatNumber } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';

const SCALE = ['1', '2', '3', '4', '5'] as const;
type Step = (typeof SCALE)[number];

/** "★★★★☆ 4/5", read aloud as "4 sur 5"; an average keeps its two decimals. Nothing to show: "Pas de note". */
export function Rating({ value }: { value: number | null | undefined }) {
  const { t, lang } = useI18n();
  if (value === null || value === undefined) return <span className="bv-muted">{t('quality.no_rating')}</span>;
  const shown = formatNumber(value, lang, { maximumFractionDigits: 2 });
  const full = Math.round(value);
  return (
    <span className="quality-rating" role="img" aria-label={t('quality.stars', { value: shown })}>
      <span className="quality-rating__stars" aria-hidden="true">
        {'★'.repeat(full)}
        <span className="quality-rating__off">{'☆'.repeat(5 - full)}</span>
      </span>
      <span className="quality-rating__value" aria-hidden="true">
        {shown}/5
      </span>
    </span>
  );
}

/** Five choices with arrow keys between them (radio buttons underneath). */
export function RatingInput({ value, onChange, 'aria-label': ariaLabel }: { value: number | null; onChange: (value: number) => void; 'aria-label'?: string }) {
  return (
    <Segmented<Step>
      value={value === null ? null : (String(value) as Step)}
      onChange={(next) => onChange(Number(next))}
      options={SCALE.map((step) => ({ value: step, label: `${step} ★` }))}
      aria-label={ariaLabel}
    />
  );
}
