import { useI18n } from '@voyage/ui';

/**
 * BrandHub's mark and name with the "Back office" label beside it, so nobody takes this application for the
 * agencies' one. Takes the text colour around it.
 */
export function BrandMark({ height = 24 }: { height?: number }) {
  const { t } = useI18n();
  return (
    <span className="con-brand">
      <svg className="con-brand__mark" role="img" aria-label="BrandHub Voyage" viewBox="0 0 126 28" height={height} direction="ltr">
        <rect x="0" y="2" width="24" height="24" rx="7" fill="currentColor" opacity="0.18" />
        <path d="M7 9.5l5 9 5-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="7.2" r="1.5" fill="#F2B233" />
        <text x="32" y="20" fontSize="17" fontWeight="700" fill="currentColor" textAnchor="start">
          BrandHub
        </text>
      </svg>
      <span className="con-brand__label">{t('console.brand.label')}</span>
    </span>
  );
}
