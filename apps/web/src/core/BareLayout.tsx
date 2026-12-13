// The frame of the pages drawn without the shell: sign-in, the forced password change, "agency suspended",
// "server unreachable". A centred column on the ground colour, the brand above, the language choice below.
import type { ReactNode } from 'react';
import { LANGS, LANG_NAMES, Segmented, useI18n } from '@voyage/ui';
import { BrandMark } from './BrandMark';

export function BareLayout({ children }: { children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  return (
    <div className="bare">
      <header className="bare__brand">
        <BrandMark height={30} />
      </header>
      <main className="bare__main">{children}</main>
      <footer className="bare__footer">
        <Segmented size="sm" aria-label={t('common.language')} options={LANGS.map((value) => ({ value, label: LANG_NAMES[value] }))} value={lang} onChange={setLang} />
      </footer>
    </div>
  );
}
