// /visa/:departureId/papers — the papers of a departure's visas: the e-visas (dropped all at once and matched to their
// traveller by passport number, downloaded in one zip, printed together), the travel insurance of each traveller, and
// the file of the pilgrims for Nusuk. Server: evisa.ts, insurance.ts, nusuk.ts.
import { useRef, useState, type DragEvent } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  DateText,
  Drawer,
  EmptyState,
  Icon,
  IconButton,
  KpiTile,
  PageHeader,
  QueryState,
  StatusPill,
  Table,
  isApiError,
  saveBlob,
  useI18n,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { CaseDrawer } from './CaseDrawer';
import {
  MAX_VISA_FILE_BYTES,
  VISA_FILE_ACCEPT,
  downloadEvisaZip,
  downloadNusukCsv,
  matchEvisa,
  useDepartureInsurances,
  useDepartureVisas,
  useNusukFile,
  useRefreshVisa,
  type DepartureVisas,
  type EvisaMatch,
  type InsuranceLine,
  type NusukLine,
} from './data';
import { travellerName, useSay } from './lib';
import { InsuranceBody, insuranceWarningText } from './Papers';
import './visa.css';

export function VisaPapersPage() {
  const { departureId } = useParams();
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const board = useDepartureVisas(departureId);
  usePageTitle(board.data ? `${t('visa.papers.title')} · ${tripTitle(board.data.departure)}` : t('visa.papers.title'));
  return (
    <QueryState
      query={board}
      renderError={(error, retry) => (
        <>
          <PageHeader title={t('visa.papers.title')} back={{ to: '/visa', label: t('visa.back') }} />
          {isApiError(error) && error.status === 404 ? (
            <EmptyState icon="search" title={t('visa.departure.not_found')} description={t('visa.departure.not_found_hint')} action={<Button to="/visa">{t('visa.back')}</Button>} />
          ) : (
            <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
              {t('visa.departure.load_failed')}
            </Alert>
          )}
        </>
      )}
    >
      {(data) => <Papers data={data} />}
    </QueryState>
  );
}

/** A departure's papers go to Nusuk when it is an Umrah group or one of its cases is for Saudi Arabia. */
export function goesToSaudi(data: DepartureVisas): boolean {
  return data.departure.kind === 'umrah' || data.items.some((c) => c.kind === 'umrah' || c.destination_country === 'SA');
}

function Papers({ data }: { data: DepartureVisas }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const departure = data.departure;
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title={t('visa.papers.title')}
        subtitle={
          <>
            {tripTitle(departure)} · <span dir="ltr">{departure.code}</span> · <DateText value={departure.departs_on} /> → <DateText value={departure.returns_on} />
          </>
        }
        back={{ to: `/visa/${departure.id}`, label: t('visa.papers.back') }}
      />
      <div className="bv-stack bv-stack--lg">
        <Evisas data={data} onOpen={setOpened} />
        <Insurances departureId={departure.id} />
        {goesToSaudi(data) ? <Nusuk departureId={departure.id} /> : null}
      </div>
      <CaseDrawer caseId={opened} onClose={() => setOpened(null)} />
    </>
  );
}

function useSave() {
  const toast = useToast();
  const say = useSay();
  return (run: () => Promise<{ blob: Blob; filename: string | null }>, fallback: string) =>
    run().then(
      ({ blob, filename }) => saveBlob(blob, filename ?? fallback),
      (error) => toast.error(say(error)),
    );
}

// ── E-visas ──
interface Outcome {
  key: number;
  file: string;
  result: EvisaMatch | null;
  error: string | null;
}

const OUTCOME_TONE = { attached: 'ok', already_attached: 'neutral', already_has_evisa: 'warn', not_expected: 'warn', unmatched: 'danger', ambiguous: 'danger' } as const;

function Evisas({ data, onOpen }: { data: DepartureVisas; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const save = useSave();
  const refresh = useRefreshVisa();
  const input = useRef<HTMLInputElement>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [over, setOver] = useState(false);
  const mayWrite = can('visa.write');
  const live = data.items.filter((c) => c.status !== 'cancelled');
  const expected = live.filter((c) => c.status === 'submitted' || c.status === 'approved');
  const kept = live.filter((c) => c.evisa !== null);
  const missing = expected.filter((c) => c.evisa === null);

  // One file after the other: the server matches each against the cases as they stand after the one before.
  const send = async (files: File[]) => {
    if (files.length === 0 || progress !== null) return;
    const lines: Outcome[] = [];
    setProgress({ done: 0, total: files.length });
    for (const [index, file] of files.entries()) {
      const key = Date.now() + index;
      if (file.size > MAX_VISA_FILE_BYTES) lines.push({ key, file: file.name, result: null, error: t('visa.file.too_large') });
      else {
        try {
          lines.push({ key, file: file.name, result: await matchEvisa(data.departure.id, file), error: null });
        } catch (error) {
          lines.push({ key, file: file.name, result: null, error: say(error) });
        }
      }
      setProgress({ done: index + 1, total: files.length });
    }
    setProgress(null);
    setOutcomes((before) => [...lines, ...before]);
    await refresh();
    const attached = lines.filter((line) => line.result?.status === 'attached').length;
    const back = lines.length - attached - lines.filter((line) => line.result?.status === 'already_attached').length;
    if (back > 0) toast.info(t('visa.evisa.bulk_back', { count: back }));
    else toast.success(t('visa.evisa.bulk_done', { count: attached }));
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (mayWrite) void send(Array.from(event.dataTransfer.files));
  };

  return (
    <Card
      title={t('visa.evisa.bulk_title')}
      actions={
        <div className="bv-row">
          <Button icon="print" variant="secondary" to={`/print/visas?departure=${data.departure.id}`} disabled={kept.length === 0}>
            {t('visa.evisa.print_all')}
          </Button>
          <Button icon="download" variant="secondary" disabled={kept.length === 0} onClick={() => void save(() => downloadEvisaZip(data.departure.id), 'e-visas.zip')}>
            {t('visa.evisa.zip')}
          </Button>
        </div>
      }
    >
      <div className="bv-stack">
        <p>
          {t('visa.evisa.kept', { kept: kept.length, expected: expected.length })}
          {missing.length > 0 ? <span className="bv-muted"> · {t('visa.evisa.missing', { count: missing.length })}</span> : null}
        </p>
        {mayWrite ? (
          <div
            className={over ? 'visa-drop visa-drop--over' : 'visa-drop'}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
          >
            <Icon name="upload" size={24} />
            <p>{t('visa.evisa.drop_hint')}</p>
            <input
              ref={input}
              type="file"
              hidden
              multiple
              accept={VISA_FILE_ACCEPT}
              aria-label={t('visa.evisa.choose_files')}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = '';
                void send(files);
              }}
            />
            <Button icon="attach" loading={progress !== null} onClick={() => input.current?.click()}>
              {t('visa.evisa.choose_files')}
            </Button>
            {progress ? (
              <p role="status" className="bv-muted">
                {t('visa.evisa.progress', { done: progress.done, total: progress.total })}
              </p>
            ) : null}
          </div>
        ) : null}
        {outcomes.length > 0 ? (
          <ul className="visa-outcomes" aria-label={t('visa.evisa.results')}>
            {outcomes.map((line) => (
              <li key={line.key} className="visa-outcomes__item">
                <span className="bv-grow bv-stack bv-stack--sm">
                  <span dir="auto" className="visa-file__name">
                    {line.file}
                  </span>
                  <span className="bv-muted">{outcomeText(line, t)}</span>
                  {line.result?.status === 'ambiguous' ? (
                    <span className="bv-row">
                      {line.result.candidates.map((candidate) => (
                        <Button key={candidate.visa_case_id} size="sm" variant="ghost" onClick={() => onOpen(candidate.visa_case_id)}>
                          {candidate.traveller}
                        </Button>
                      ))}
                    </span>
                  ) : null}
                </span>
                <StatusPill tone={line.result ? OUTCOME_TONE[line.result.status] : 'danger'} icon={line.result?.status === 'attached' ? 'check' : 'warning'}>
                  {t(line.result ? `visa.evisa.status.${line.result.status}` : 'visa.evisa.status.failed')}
                </StatusPill>
                {line.result?.case ? <IconButton icon="chevron-end" label={t('visa.open_case', { name: travellerName(line.result.case.traveller) })} onClick={() => onOpen(line.result?.case?.id ?? '')} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {missing.length > 0 && missing.length <= 20 ? (
          <details>
            <summary>{t('visa.evisa.missing_list', { count: missing.length })}</summary>
            <ul className="visa-missing">
              {missing.map((c) => (
                <li key={c.id}>
                  <button type="button" className="visa-link" onClick={() => onOpen(c.id)}>
                    {travellerName(c.traveller)}
                  </button>{' '}
                  <span className="bv-muted" dir="ltr">
                    {c.traveller.passport_no ?? '—'}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Card>
  );
}

function outcomeText(line: Outcome, t: (key: string, vars?: Record<string, string | number>) => string): string {
  if (line.error) return line.error;
  const result = line.result as EvisaMatch;
  const name = result.case ? travellerName(result.case.traveller) : '';
  const by = result.matched_by ? t(`visa.evisa.by.${result.matched_by}`) : '';
  if (result.status === 'not_expected' && result.reason === 'not_travelling') return t('visa.evisa.why.not_travelling', { name });
  return t(`visa.evisa.why.${result.status}`, { name, by, count: result.candidates.length });
}

// ── Insurance ──
function Insurances({ departureId }: { departureId: string }) {
  const { t, lang } = useI18n();
  const list = useDepartureInsurances(departureId);
  const [opened, setOpened] = useState<string | null>(null);
  const columns: Column<InsuranceLine>[] = [
    {
      key: 'traveller',
      header: t('visa.col.traveller'),
      primary: true,
      render: (line) => (
        <span className="visa-person">
          <span className="visa-person__name">{travellerName(line)}</span>
          <span className="bv-muted" dir="ltr">
            {line.booking_ref}
          </span>
        </span>
      ),
    },
    {
      key: 'insurer',
      header: t('visa.insurance.insurer'),
      render: (line) =>
        line.insurance ? (
          <span className="visa-cell">
            <span>{line.insurance.insurer}</span>
            <span className="bv-muted" dir="ltr">
              {line.insurance.policy_no}
            </span>
          </span>
        ) : (
          <StatusPill tone={line.schengen ? 'danger' : 'neutral'} icon="warning">
            {t('visa.insurance.none_short')}
          </StatusPill>
        ),
    },
    {
      key: 'dates',
      header: t('visa.insurance.cover_dates'),
      hideOnNarrow: true,
      render: (line) =>
        line.insurance ? (
          <>
            <DateText value={line.insurance.starts_on} /> → <DateText value={line.insurance.ends_on} />
          </>
        ) : (
          <span className="bv-muted">—</span>
        ),
    },
    {
      key: 'warnings',
      header: t('visa.col.warnings'),
      render: (line) =>
        line.warnings.length === 0 ? (
          line.insurance ? (
            <StatusPill tone="ok" icon="check">
              {t('visa.insurance.ok')}
            </StatusPill>
          ) : (
            <span className="bv-muted">—</span>
          )
        ) : (
          <span className="visa-cell">
            {line.warnings.map((code) => (
              <span key={code} className="visa-warning-line">
                <Icon name="warning" size={16} /> {insuranceWarningText(code, line, t, lang)}
              </span>
            ))}
          </span>
        ),
    },
    {
      key: 'open',
      header: t('common.actions'),
      hideLabelOnNarrow: true,
      align: 'end',
      render: (line) => <IconButton icon="chevron-end" label={t('visa.insurance.open', { name: travellerName(line) })} onClick={() => setOpened(line.traveller_id)} />,
    },
  ];
  return (
    <Card title={t('visa.insurance.board_title')} padding="none">
      <QueryState query={list}>
        {(loaded) => {
          const line = loaded.items.find((item) => item.traveller_id === opened) ?? null;
          return (
            <>
              <div className="visa-kpis visa-kpis--pad">
                <KpiTile label={t('visa.kpi.travellers')} value={loaded.totals.travellers} icon="users" />
                <KpiTile label={t('visa.insurance.kpi_insured')} value={loaded.totals.insured} icon="shield-check" tone="ok" />
                <KpiTile label={t('visa.insurance.kpi_without')} value={loaded.totals.without} icon="shield-alert" tone={loaded.totals.without > 0 ? 'warn' : 'neutral'} />
                <KpiTile label={t('visa.insurance.kpi_warnings')} value={loaded.totals.with_warnings} icon="warning" tone={loaded.totals.with_warnings > 0 ? 'warn' : 'neutral'} />
              </div>
              <Table
                caption={t('visa.insurance.board_title')}
                columns={columns}
                rows={loaded.items}
                rowKey={(item) => item.traveller_id}
                onRowClick={(item) => setOpened(item.traveller_id)}
                empty={<EmptyState compact icon="users" title={t('visa.insurance.no_travellers')} />}
              />
              <Drawer open={line !== null} onClose={() => setOpened(null)} title={line ? travellerName(line) : t('visa.insurance.title')} description={t('visa.insurance.title')}>
                {line ? <InsuranceBody key={line.insurance?.updated_at ?? 'none'} line={line} live /> : null}
              </Drawer>
            </>
          );
        }}
      </QueryState>
    </Card>
  );
}

// ── Nusuk ──
function Nusuk({ departureId }: { departureId: string }) {
  const { t } = useI18n();
  const save = useSave();
  const file = useNusukFile(departureId, true);
  const columns: Column<NusukLine>[] = [
    { key: 'n', header: t('visa.nusuk.col.n'), width: '56px', render: (line) => line.n },
    {
      key: 'name',
      header: t('visa.nusuk.col.name'),
      primary: true,
      render: (line) => (
        <span className="visa-person">
          <span className="visa-person__name" dir="ltr">
            {line.surname} {line.given_names}
          </span>
          {!line.names_from_passport ? <span className="bv-muted">{t('visa.nusuk.name_not_from_passport')}</span> : null}
        </span>
      ),
    },
    { key: 'group', header: t('visa.nusuk.col.group'), hideOnNarrow: true, render: (line) => line.group ?? '—' },
    {
      key: 'missing',
      header: t('visa.nusuk.col.missing'),
      render: (line) =>
        line.missing.length === 0 ? (
          <StatusPill tone="ok" icon="check">
            {t('visa.nusuk.complete')}
          </StatusPill>
        ) : (
          <span className="visa-cell">{line.missing.map((field) => t(`visa.nusuk.field.${field}`)).join(', ')}</span>
        ),
    },
  ];
  return (
    <Card
      title={t('visa.nusuk.title')}
      padding="none"
      actions={
        <Button icon="download" variant="secondary" onClick={() => void save(() => downloadNusukCsv(departureId), 'nusuk.csv')}>
          {t('visa.nusuk.download')}
        </Button>
      }
    >
      <QueryState query={file}>
        {(loaded) => {
          const incomplete = loaded.items.filter((line) => line.missing.length > 0);
          return (
            <div className="bv-stack visa-nusuk">
              <p className="visa-nusuk__intro">
                {t('visa.nusuk.hint')} {t('visa.nusuk.counts', { complete: loaded.totals.complete, total: loaded.totals.travellers })}
              </p>
              {incomplete.length > 0 ? (
                <Table
                  caption={t('visa.nusuk.incomplete')}
                  columns={columns}
                  rows={incomplete}
                  rowKey={(line) => line.traveller_id}
                  empty={null}
                />
              ) : loaded.items.length > 0 ? (
                <p className="visa-nusuk__intro">
                  <Icon name="check" size={18} /> {t('visa.nusuk.all_complete')}
                </p>
              ) : (
                <EmptyState compact icon="users" title={t('visa.insurance.no_travellers')} />
              )}
            </div>
          );
        }}
      </QueryState>
    </Card>
  );
}
