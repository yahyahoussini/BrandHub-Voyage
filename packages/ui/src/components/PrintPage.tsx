// A document on A4 (receipt, contract, rooming list, manifest): the agency's header block, the content, a footer
// with the legal identifiers. On screen it is a sheet with a toolbar; on paper only the sheet remains.
import type { ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { formatDate } from '../i18n/format';
import { cx } from '../lib/cx';
import { Button } from './Button';

export interface PrintAgency {
  /** Trade name, printed large. */
  name: string;
  legal_name?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  /** Licence d'agence de voyages: type (ODV / DV) and number. */
  licence_type?: string | null;
  licence_no?: string | null;
  ice?: string | null;
  rc?: string | null;
  if_no?: string | null;
  patente?: string | null;
  cnss?: string | null;
  /** Address of the logo image (an attachment download URL). */
  logo_url?: string | null;
}

export interface PrintPageProps {
  /** Who issues the document. The field names are the columns of `agency`, so the API row can be passed as it is (with `name: trade_name`). */
  agency: PrintAgency;
  /** The document's name: "Reçu de paiement", "Contrat de voyage". */
  title: string;
  /** Its number: "R-2027-00012". */
  reference?: ReactNode;
  /** Lines under the reference at the end of the header: date, branch, cashier. */
  meta?: ReactNode;
  /** Printed above the identifiers at the foot of the page (the agency's `document_footer` setting). */
  footer?: ReactNode;
  /** 'landscape' for wide tables (rooming list, manifest). Default 'portrait'. */
  orientation?: 'portrait' | 'landscape';
  /** Where the "Retour" button leads. Without it the browser goes one page back. */
  onBack?: () => void;
  /** Extra buttons in the toolbar (download PDF, send). Not printed. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

function joined(parts: ReadonlyArray<string | null | undefined | false>, separator: string): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.trim() !== '').join(separator);
}

export function PrintPage({ agency, title, reference, meta, footer, orientation = 'portrait', onBack, actions, className, children }: PrintPageProps) {
  const { t, lang } = useI18n();
  const contact = joined([agency.phone, agency.email, agency.website], ' · ');
  const place = joined([agency.address, agency.city], ', ');
  const identifiers = joined(
    [
      agency.licence_no && `${t('common.print.licence')}${agency.licence_type ? ` ${agency.licence_type}` : ''} ${agency.licence_no}`,
      agency.ice && `ICE ${agency.ice}`,
      agency.rc && `RC ${agency.rc}`,
      agency.if_no && `IF ${agency.if_no}`,
      agency.patente && `${t('common.print.patente')} ${agency.patente}`,
      agency.cnss && `CNSS ${agency.cnss}`,
    ],
    ' · ',
  );

  return (
    <div className={cx('bv-print', className)}>
      <div className="bv-print__toolbar bv-no-print">
        <Button variant="ghost" icon="arrow-start" onClick={onBack ?? (() => window.history.back())}>
          {t('common.back')}
        </Button>
        <div className="bv-print__toolbar-actions">
          {actions}
          <Button variant="primary" icon="print" onClick={() => window.print()}>
            {t('common.print')}
          </Button>
        </div>
      </div>
      <article className={cx('bv-print__sheet', orientation === 'landscape' && 'bv-print__sheet--landscape')}>
        <header className="bv-print__header">
          <div className="bv-print__agency">
            {agency.logo_url ? <img className="bv-print__logo" src={agency.logo_url} alt="" /> : null}
            <div>
              <p className="bv-print__agency-name">{agency.name}</p>
              {agency.legal_name && agency.legal_name !== agency.name ? <p className="bv-print__agency-line">{agency.legal_name}</p> : null}
              {place ? <p className="bv-print__agency-line">{place}</p> : null}
              {contact ? (
                <p className="bv-print__agency-line" dir="ltr">
                  {contact}
                </p>
              ) : null}
            </div>
          </div>
          <div className="bv-print__document">
            <h1 className="bv-print__title">{title}</h1>
            {reference !== undefined ? <p className="bv-print__reference bv-num">{reference}</p> : null}
            {meta !== undefined ? <div className="bv-print__meta">{meta}</div> : null}
          </div>
        </header>
        <main className="bv-print__content">{children}</main>
        <footer className="bv-print__footer">
          {footer !== undefined && footer !== null && footer !== '' ? <p className="bv-print__footer-text">{footer}</p> : null}
          {identifiers ? <p className="bv-print__identifiers">{identifiers}</p> : null}
          <p className="bv-print__printed">{t('common.print.printed_on', { date: formatDate(new Date(), lang, 'datetime') })}</p>
        </footer>
      </article>
    </div>
  );
}

/** Starts a new sheet of paper here. Invisible on screen. */
export function PageBreak() {
  return <div className="bv-page-break" aria-hidden="true" />;
}

export interface PrintSignaturesProps {
  /** One box per signer: ["Le client", "L'agence"]. */
  labels: ReadonlyArray<string>;
}

/** Signature boxes side by side at the end of a document, kept on one page. */
export function PrintSignatures({ labels }: PrintSignaturesProps) {
  return (
    <div className="bv-print__signatures bv-avoid-break">
      {labels.map((label) => (
        <div key={label} className="bv-print__signature">
          <p>{label}</p>
        </div>
      ))}
    </div>
  );
}
