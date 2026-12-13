import { useEffect } from 'react';

const PRODUCT = 'BrandHub Voyage';

/** Names the browser tab after the page: usePageTitle(t('catalogue.hotels.title')) → "Hôtels · BrandHub Voyage". */
export function usePageTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · ${PRODUCT}` : PRODUCT;
    return () => {
      document.title = PRODUCT;
    };
  }, [title]);
}
