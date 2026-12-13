import { useEffect } from 'react';

const PRODUCT = 'Back office · BrandHub Voyage';

/** Names the browser tab after the page: usePageTitle(t('agencies.title')) → "Agences · Back office · BrandHub Voyage". */
export function usePageTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · ${PRODUCT}` : PRODUCT;
    return () => {
      document.title = PRODUCT;
    };
  }, [title]);
}
