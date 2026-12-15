// /print/passport-slip?batch=… (or ?ids=…) — the hand-over slip on A4: one movement, the passports it covers, and the
// two signature boxes (who hands over, who receives). A family's or a group's passports recorded in one action are one
// slip. Printed in French and in Arabic whatever the language of the screen, since the customer and the partner both
// read it; English is added when the screen is in English. Server: GET /passports/slip, GET /agency for the letterhead.
import { Fragment } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { PassportAction } from '@voyage/shared';
import { Alert, Button, COMMON_DICTIONARY, EmptyState, PrintPage, QueryState, enumKey, formatDate, isApiError, useI18n, type Lang, type PrintAgency } from '@voyage/ui';
import { api } from '../../core/api';
import { usePageTitle } from '../../core/title';
import { useAgencyIdentity, usePassportSlip, type AgencyIdentity, type PassportSlip } from './data';
import { VISA_DICTIONARY } from './i18n';
import { useSay } from './lib';
import './visa.css';

export function letterhead(agency: AgencyIdentity): PrintAgency {
  return {
    name: agency.trade_name,
    legal_name: agency.legal_name,
    address: agency.address,
    city: agency.city,
    phone: agency.phone,
    email: agency.email,
    website: agency.website,
    licence_type: agency.licence_type,
    licence_no: agency.licence_no,
    ice: agency.ice,
    rc: agency.rc,
    if_no: agency.if_no,
    patente: agency.patente,
    cnss: agency.cnss,
    logo_url: agency.logo_attachment_id ? api.url(`/attachments/${agency.logo_attachment_id}/download`) : null,
  };
}

/** A text of this module, or a label of the kit, in one given language. */
export function wordIn(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const text = VISA_DICTIONARY[lang][key] ?? COMMON_DICTIONARY[lang]?.[key] ?? VISA_DICTIONARY.fr[key] ?? COMMON_DICTIONARY.fr?.[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** Who signs on each side, by movement: [hands over, receives]. */
const SIDES: Record<PassportAction, [string, string]> = {
  received_from_customer: ['customer', 'agency'],
  returned_to_customer: ['agency', 'customer'],
  sent_to_partner: ['agency', 'partner'],
  returned_from_partner: ['partner', 'agency'],
  handed_to_guide: ['agency', 'guide'],
  lost: ['agency', 'agency'],
  stored: ['agency', 'agency'],
};

export function PassportSlipPage() {
  const [params] = useSearchParams();
  const { t } = useI18n();
  const say = useSay();
  const batch = params.get('batch');
  const ids = params.get('ids');
  const slip = usePassportSlip(batch ? { batch } : ids ? { ids } : null);
  const agency = useAgencyIdentity();
  usePageTitle(t('visa.slip.title'));

  if (!batch && !ids) return <EmptyState icon="search" title={t('visa.slip.not_found')} description={t('visa.slip.not_found_hint')} action={<Button to="/visa?tab=passports">{t('visa.passports.back')}</Button>} />;
  return (
    <QueryState
      query={slip}
      renderError={(error, retry) =>
        isApiError(error) && (error.status === 404 || error.status === 400) ? (
          <EmptyState icon="search" title={t('visa.slip.not_found')} description={t('visa.slip.not_found_hint')} action={<Button to="/visa?tab=passports">{t('visa.passports.back')}</Button>} />
        ) : (
          <Alert tone="danger" actions={isApiError(error) && error.status === 422 ? <Button to="/visa?tab=passports">{t('visa.passports.back')}</Button> : <Button onClick={retry}>{t('common.retry')}</Button>}>
            {say(error)}
          </Alert>
        )
      }
    >
      {(loaded) => <QueryState query={agency}>{(identity) => <SlipDocument slip={loaded} agency={identity} />}</QueryState>}
    </QueryState>
  );
}

function SlipDocument({ slip, agency }: { slip: PassportSlip; agency: AgencyIdentity }) {
  const { lang } = useI18n();
  // French and Arabic always; the screen's language first.
  const langs: Lang[] = lang === 'ar' ? ['ar', 'fr'] : lang === 'en' ? ['en', 'fr', 'ar'] : ['fr', 'ar'];
  const lines = (key: string, vars?: Record<string, string | number>) =>
    langs.map((l) => (
      <span key={l} lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'} className="visa-slip__lang">
        {wordIn(l, key, vars)}
      </span>
    ));
  const [giver, taker] = SIDES[slip.action];
  const party = (side: string) => (side === 'agency' ? (slip.handled_by.map((user) => user.full_name).filter(Boolean).join(', ') || agency.trade_name) : side === 'customer' ? '' : (slip.counterparty ?? ''));

  return (
    <PrintPage
      agency={letterhead(agency)}
      title={langs.map((l) => wordIn(l, 'visa.slip.title')).join(' · ')}
      reference={slip.batch_id ? <span dir="ltr">{slip.batch_id.slice(0, 8).toUpperCase()}</span> : undefined}
      meta={
        <>
          <p>{langs.map((l) => formatDate(slip.date, l, 'long')).filter((text, index, all) => all.indexOf(text) === index).join(' · ')}</p>
          <p>{langs.map((l) => wordIn(l, enumKey('passport_action', slip.action))).join(' · ')}</p>
        </>
      }
      footer={agency.settings?.document_footer || undefined}
    >
      <div className="visa-slip">
        <p className="visa-slip__statement">{lines(`visa.slip.statement.${slip.action}`, { count: slip.total, party: slip.counterparty ?? '…………………………', agency: agency.trade_name })}</p>
        {slip.location && slip.direction === 'incoming' ? <p className="visa-slip__statement">{lines('visa.slip.kept_at', { place: slip.location })}</p> : null}
        <table className="visa-slip__table">
          <caption className="bv-sr-only">{wordIn(lang, 'visa.slip.title')}</caption>
          <thead>
            <tr>
              {['visa.slip.col.no', 'visa.slip.col.name', 'visa.slip.col.name_ar', 'visa.slip.col.passport', 'visa.slip.col.expires', 'visa.slip.col.file'].map((key) => (
                <th key={key} scope="col">
                  {lines(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slip.passports.map((passport, index) => (
              <Fragment key={passport.passport_custody_id}>
                <tr className="bv-avoid-break">
                  <td>{index + 1}</td>
                  <td>
                    <span dir="ltr">
                      {(passport.last_name ?? '').toUpperCase()} {passport.first_name}
                    </span>
                    {passport.note ? <span className="visa-slip__note">{passport.note}</span> : null}
                  </td>
                  <td dir="rtl" lang="ar">
                    {[passport.first_name_ar, passport.last_name_ar].filter(Boolean).join(' ') || '—'}
                  </td>
                  <td dir="ltr">{passport.passport_no ?? '—'}</td>
                  <td>{passport.passport_expires_on ? formatDate(passport.passport_expires_on, lang, 'short') : '—'}</td>
                  <td dir="ltr">{passport.booking_ref ?? '—'}</td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
        <p className="visa-slip__total">{lines('visa.slip.total', { count: slip.total })}</p>
        <div className="bv-print__signatures bv-avoid-break">
          {(
            [
              ['visa.slip.hands_over', giver],
              ['visa.slip.receives', taker],
            ] as const
          ).map(([key, side]) => (
            <div key={key} className="bv-print__signature">
              {lines(key)}
              <span className="visa-slip__party">
                {langs.map((l) => wordIn(l, `visa.slip.side.${side}`)).join(' · ')}
                {party(side) ? ` : ${party(side)}` : ''}
              </span>
              <span className="visa-slip__sign">{lines('visa.slip.signature')}</span>
            </div>
          ))}
        </div>
      </div>
    </PrintPage>
  );
}
