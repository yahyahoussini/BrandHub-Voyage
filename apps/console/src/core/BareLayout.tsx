// The frame of the pages drawn without the shell: first-run setup, sign-in, authenticator enrolment, the forced
// password change, "address not allowed", "server unreachable". A centred column, the brand above, the language below.
import type { ReactNode } from 'react';
import { LANGS, LANG_NAMES, Segmented, useI18n } from '@voyage/ui';
import { BrandMark } from './BrandMark';

export function BareLayout({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { t, lang, setLang } = useI18n();
  return (
    <div className="bare">
      <header className="bare__brand">
        <BrandMark height={30} />
      </header>
      <main className={wide ? 'bare__main bare__main--wide' : 'bare__main'}>{children}</main>
      <footer className="bare__footer">
        <Segmented size="sm" aria-label={t('common.language')} options={LANGS.map((value) => ({ value, label: LANG_NAMES[value] }))} value={lang} onChange={setLang} />
      </footer>
    </div>
  );
}
