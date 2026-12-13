/** The product's name as one inline SVG: a small mark, "BrandHub" bold, "Voyage" regular. Takes the text colour around it. */
export function BrandMark({ height = 24 }: { height?: number }) {
  return (
    <svg className="app-brandmark" role="img" aria-label="BrandHub Voyage" viewBox="0 0 208 28" height={height} direction="ltr">
      <rect x="0" y="2" width="24" height="24" rx="7" fill="currentColor" opacity="0.18" />
      <path d="M7 9.5l5 9 5-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="7.2" r="1.5" fill="#F2B233" />
      <text x="32" y="20" fontSize="17" fill="currentColor" textAnchor="start">
        <tspan fontWeight="700">BrandHub</tspan>
        <tspan fontWeight="400" dx="5">
          Voyage
        </tspan>
      </text>
    </svg>
  );
}
