// /customers/import/:id: one import. A draft goes through two steps (what each column holds, then every line with
// its problems and the people already known) and writes nothing until confirmed; a confirmed import shows its result.
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Alert, Button, PageHeader, QueryState, Stepper, useConfirm, useToast } from '@voyage/ui';
import { isApiError, saveBlob } from '../../core/api';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { downloadAttachment } from './data';
import { ImportCheck } from './ImportCheck';
import { ImportColumns } from './ImportColumns';
import { useDiscardImport, useImport, type PersonImport } from './importData';
import { ImportStatusPill } from './importParts';
import { ImportResult } from './ImportResult';
import './crm.css';

type Step = 'columns' | 'check';

const listOf = (imp: PersonImport | undefined): string => (imp?.departure_id ? `/customers/import?departure_id=${imp.departure_id}` : '/customers/import');

export function ImportPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const query = useImport(id);
  usePageTitle(query.data?.file_name ?? t('crm.import.title'));

  return (
    <>
      {query.data === undefined ? <PageHeader title={t('crm.import.title')} back={{ to: '/customers/import', label: t('crm.import.back_imports') }} /> : null}
      <QueryState
        query={query}
        renderError={(error, retry) => {
          const missing = isApiError(error) && error.status === 404;
          return (
            <Alert
              tone="danger"
              actions={
                missing ? (
                  <Button size="sm" to="/customers/import">
                    {t('crm.import.back_imports')}
                  </Button>
                ) : (
                  <Button size="sm" icon="refresh" onClick={retry}>
                    {t('common.retry')}
                  </Button>
                )
              }
            >
              {missing ? t('crm.import.not_found') : isApiError(error) && error.status === 403 ? t('error.forbidden') : t('crm.import.load_failed')}
            </Alert>
          );
        }}
      >
        {(imp) => <Loaded imp={imp} />}
      </QueryState>
    </>
  );
}

function Loaded({ imp }: { imp: PersonImport }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const toast = useToast();
  const ask = useConfirm();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const discard = useDiscardImport();
  const [downloading, setDownloading] = useState(false);
  const draft = imp.status === 'draft';
  const mayWrite = can('crm.write') && (imp.purpose !== 'departure' || can('bookings.write'));
  // Someone who may only read sees the lines, not the column choices.
  const step: Step = params.get('step') === 'check' || !mayWrite ? 'check' : 'columns';
  const goTo = (next: Step) => setParams(next === 'check' ? { step: 'check' } : {}, { replace: false });

  const abandon = async () => {
    const ok = await ask({ title: t('crm.import.discard_title'), message: t('crm.import.discard_text'), confirmLabel: t('crm.import.discard'), tone: 'danger', confirmIcon: 'delete' });
    if (!ok) return;
    discard.mutate(imp.id, {
      onSuccess: () => {
        toast.success(t('crm.import.discarded'));
        navigate(listOf(imp), { replace: true });
      },
      onError: (error) => toast.error(error),
    });
  };

  const download = async () => {
    setDownloading(true);
    try {
      const { blob, filename } = await downloadAttachment(imp.attachment_id);
      saveBlob(blob, filename ?? imp.file_name);
    } catch (error) {
      toast.error(error);
    } finally {
      setDownloading(false);
    }
  };

  const subtitle = imp.departure ? t('crm.import.departure_for', { code: imp.departure.code, title: tripTitle(imp.departure) }) : t(`crm.import.purpose.${imp.purpose}`);

  return (
    <>
      <PageHeader
        title={<span dir="ltr">{imp.file_name}</span>}
        subtitle={draft || !imp.created_by_name ? subtitle : `${subtitle} · ${t('crm.import.done.imported_by', { name: imp.created_by_name })}`}
        meta={<ImportStatusPill status={imp.status} />}
        back={{ to: listOf(imp), label: t('crm.import.back_imports') }}
        actions={
          draft ? (
            mayWrite ? (
              <Button variant="ghost" icon="delete" loading={discard.isPending} onClick={() => void abandon()}>
                {t('crm.import.discard')}
              </Button>
            ) : null
          ) : (
            <>
              <Button icon="download" loading={downloading} onClick={() => void download()}>
                {t('crm.import.done.download')}
              </Button>
              {imp.departure_id && can('departures.read') ? (
                <Button variant="primary" icon="departure" to={`/departures/${imp.departure_id}`}>
                  {t('crm.import.done.see_departure')}
                </Button>
              ) : (
                <Button variant="primary" icon="users" to="/customers">
                  {t('crm.import.done.see_customers')}
                </Button>
              )}
            </>
          )
        }
      >
        <Stepper
          current={draft ? step : 'result'}
          onStepClick={draft && mayWrite ? (next) => (next === 'columns' || next === 'check' ? goTo(next) : undefined) : undefined}
          steps={[
            { id: 'columns', label: t('crm.import.step.columns') },
            { id: 'check', label: t('crm.import.step.check') },
            { id: 'result', label: t('crm.import.step.result') },
          ]}
        />
      </PageHeader>

      {!draft ? (
        <ImportResult imp={imp} />
      ) : step === 'columns' ? (
        <ImportColumns key={`${imp.sheet_name}|${imp.header_row}`} imp={imp} onDone={() => goTo('check')} />
      ) : (
        <ImportCheck imp={imp} mayWrite={mayWrite} onBack={() => goTo('columns')} />
      )}
    </>
  );
}
