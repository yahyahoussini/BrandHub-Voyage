// /print/visas?departure=… — every visa of a departure on paper: first the list (traveller, passport, visa number,
// e-visa kept), then each e-visa kept as a picture on its own page. A PDF e-visa cannot be drawn inside a web page in
// a way every browser prints, so the list says which ones to print from the zip (the files are named in list order).
// Server: GET /departures/:id/visas, GET /visa-cases/:id/evisa, GET /agency for the letterhead.
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, EmptyState, PrintPage, QueryState, enumKey, formatDate, isApiError, saveBlob, useI18n, useToast } from '@voyage/ui';
import { api } from '../../core/api';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { downloadEvisaZip, useAgencyIdentity, useDepartureVisas, type AgencyIdentity, type DepartureVisas } from './data';
import { useSay } from './lib';
import { letterhead } from './PassportSlipPage';
import './visa.css';

export function VisaPrintPage() {
  const [params] = useSearchParams();
  const { t } = useI18n();
  const say = useSay();
  const departureId = params.get('departure') ?? undefined;
  const board = useDepartureVisas(departureId);
  const agency = useAgencyIdentity();
  usePageTitle(t('visa.print.title'));

  if (!departureId) return <EmptyState icon="search" title={t('visa.departure.not_found')} description={t('visa.departure.not_found_hint')} action={<Button to="/visa">{t('visa.back')}</Button>} />;
  return (
    <QueryState
      query={board}
      renderError={(error, retry) =>
        isApiError(error) && error.status === 404 ? (
          <EmptyState icon="search" title={t('visa.departure.not_found')} description={t('visa.departure.not_found_hint')} action={<Button to="/visa">{t('visa.back')}</Button>} />
        ) : (
          <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
            {say(error)}
          </Alert>
        )
      }
    >
      {(loaded) => <QueryState query={agency}>{(identity) => <VisaSheets data={loaded} agency={identity} />}</QueryState>}
    </QueryState>
  );
}

function VisaSheets({ data, agency }: { data: DepartureVisas; agency: AgencyIdentity }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const toast = useToast();
  const say = useSay();
  // The same order as the zip: by family name, then first name (the server sorts the board the same way).
  const cases = data.items
    .filter((c) => c.status !== 'cancelled')
    .slice()
    .sort((a, b) => `${a.traveller.last_name ?? ''} ${a.traveller.first_name ?? ''}`.localeCompare(`${b.traveller.last_name ?? ''} ${b.traveller.first_name ?? ''}`, 'fr'));
  const pictures = cases.filter((c) => c.evisa && c.evisa.mime_type.startsWith('image/'));
  const pdfs = cases.filter((c) => c.evisa && c.evisa.mime_type === 'application/pdf');
  const zip = () =>
    downloadEvisaZip(data.departure.id).then(
      ({ blob, filename }) => saveBlob(blob, filename ?? 'e-visas.zip'),
      (error) => toast.error(say(error)),
    );

  return (
    <PrintPage
      agency={letterhead(agency)}
      title={t('visa.print.title')}
      reference={<span dir="ltr">{data.departure.code}</span>}
      meta={
        <>
          <p>{tripTitle(data.departure)}</p>
          <p>
            {formatDate(data.departure.departs_on, lang)} → {formatDate(data.departure.returns_on, lang)}
          </p>
        </>
      }
      orientation="landscape"
      footer={agency.settings?.document_footer || undefined}
      actions={
        pdfs.length > 0 ? (
          <Button icon="download" onClick={() => void zip()}>
            {t('visa.evisa.zip')}
          </Button>
        ) : undefined
      }
    >
      {pdfs.length > 0 ? (
        <Alert tone="info" className="visa-screen-only">
          {t('visa.print.pdf_hint', { count: pdfs.length })}
        </Alert>
      ) : null}
      <table className="visa-slip__table">
        <caption className="bv-sr-only">{t('visa.print.title')}</caption>
        <thead>
          <tr>
            {['visa.slip.col.no', 'visa.slip.col.name', 'visa.col.passport', 'visa.field.visa_no', 'common.status', 'visa.print.col.evisa'].map((key) => (
              <th key={key} scope="col">
                {t(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cases.map((c, index) => (
            <tr key={c.id} className="bv-avoid-break">
              <td>{index + 1}</td>
              <td dir="ltr">
                {(c.traveller.last_name ?? '').toUpperCase()} {c.traveller.first_name}
              </td>
              <td dir="ltr">{c.traveller.passport_no ?? '—'}</td>
              <td dir="ltr">{c.visa_no ?? '—'}</td>
              <td>{t(enumKey('visa_status', c.status))}</td>
              <td>{c.evisa ? t(c.evisa.mime_type === 'application/pdf' ? 'visa.print.evisa_pdf' : 'visa.print.evisa_picture') : t('visa.print.evisa_none')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {pictures.map((c) => (
        <figure key={c.id} className="visa-print__evisa">
          <figcaption dir="ltr">
            {(c.traveller.last_name ?? '').toUpperCase()} {c.traveller.first_name} · {c.traveller.passport_no ?? '—'}
          </figcaption>
          <img src={api.url(`/visa-cases/${c.id}/evisa`)} alt={t('visa.print.evisa_of', { name: `${c.traveller.last_name ?? ''} ${c.traveller.first_name ?? ''}`.trim() })} />
        </figure>
      ))}
    </PrintPage>
  );
}
