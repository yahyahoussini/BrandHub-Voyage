// /visa/:departureId — the visas of one departure, pilgrim by pilgrim: passport validity, mandatory documents,
// where each request stands, and the batch moves of the whole group. Refusals come back in words, traveller by traveller.
import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { VISA_STATUSES, type VisaStatus } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Button,
  Card,
  Checkbox,
  DateText,
  EmptyState,
  Field,
  Icon,
  IconButton,
  KpiTile,
  Menu,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  StatusPill,
  Table,
  enumKey,
  formatDate,
  isApiError,
  useI18n,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { CaseDrawer } from './CaseDrawer';
import { useAutoVerify, useDepartureVisas, useDocumentsBoard, useSyncDeparture, type AutoHint, type Completeness, type DepartureVisas, type VisaCase } from './data';
import { MOVE_ICON, deadlineTone, passportState, sharedMoves, travellerName, travellerNameAr, useSay } from './lib';
import { MoveDialog } from './MoveDialog';
import { CaseStatus, PassportPill, warningText } from './parts';
import './visa.css';

const PAGE_SIZE = 50;

interface Papers {
  passport: AutoHint | null;
  completeness: Completeness;
  received: number;
}

export function VisaDeparturePage() {
  const { departureId } = useParams();
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const board = useDepartureVisas(departureId);
  usePageTitle(board.data ? `${t('visa.title')} · ${tripTitle(board.data.departure)}` : t('visa.title'));

  return (
    <QueryState
      query={board}
      renderError={(error, retry) => (
        <>
          <PageHeader title={t('visa.title')} back={{ to: '/visa', label: t('visa.back') }} />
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
      {(data) => <Board data={data} />}
    </QueryState>
  );
}

function Board({ data }: { data: DepartureVisas }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const { can, settings } = useAuth();
  const toast = useToast();
  const say = useSay();
  const departure = data.departure;
  const documents = useDocumentsBoard(departure.id);
  const sync = useSyncDeparture(departure.id);
  const autoVerify = useAutoVerify(departure.id);
  const mayWrite = can('visa.write');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<VisaStatus | ''>('');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [move, setMove] = useState<VisaStatus | null>(null);
  const [opened, setOpened] = useState<string | null>(null);

  // The documents board is read beside the visas: the passport hint and the mandatory papers of each traveller.
  const papers = useMemo(() => {
    const map = new Map<string, Papers>();
    if (!documents.data) return map;
    const passportColumn = documents.data.requirements.findIndex((r) => r.document_kind === 'passport');
    for (const row of documents.data.travellers) {
      map.set(row.traveller_id, {
        passport: passportColumn >= 0 ? (row.cells[passportColumn]?.auto ?? null) : null,
        completeness: row.completeness,
        received: row.cells.filter((cell) => cell?.status === 'received').length,
      });
    }
    return map;
  }, [documents.data]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return data.items.filter((c) => {
      if (status !== '' && c.status !== status) return false;
      if (needle === '') return true;
      const haystack = [c.traveller.first_name, c.traveller.last_name, c.traveller.first_name_ar, c.traveller.last_name_ar, c.traveller.booking_ref, c.traveller.passport_no, c.visa_no, c.application_ref, c.traveller.phone];
      return haystack.some((value) => value?.toLowerCase().includes(needle));
    });
  }, [data.items, search, status]);
  const page = visible.slice(offset, offset + PAGE_SIZE);
  const chosen = data.items.filter((c) => selected.has(c.id));
  const targets = sharedMoves(chosen);
  const allVisibleChosen = visible.length > 0 && visible.every((c) => selected.has(c.id));

  const toggle = (id: string, on: boolean) =>
    setSelected((before) => {
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const toggleVisible = (on: boolean) =>
    setSelected((before) => {
      const next = new Set(before);
      for (const c of visible) if (on) next.add(c.id);
      else next.delete(c.id);
      return next;
    });

  const runSync = () =>
    sync.mutate(undefined, {
      onSuccess: (result) => toast.success(t('visa.sync.done', { cases: result.visa_cases_created + result.visa_cases_reopened, checks: result.checks_created })),
      onError: (error) => toast.error(say(error)),
    });
  const runAutoVerify = () =>
    autoVerify.mutate(undefined, {
      onSuccess: (result) =>
        toast.success(result.not_valid.length > 0 ? `${t('visa.auto.done', { count: result.received })} ${t('visa.auto.not_valid', { count: result.not_valid.length })}` : t('visa.auto.done', { count: result.received })),
      onError: (error) => toast.error(say(error)),
    });

  const preparing = data.counts.not_started + data.counts.documents_pending;
  const columns: Column<VisaCase>[] = [
    ...(mayWrite
      ? ([
          {
            key: 'select',
            header: t('common.select'),
            width: '48px',
            hideLabelOnNarrow: true,
            render: (c) => (
              <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <Checkbox checked={selected.has(c.id)} onChange={(on) => toggle(c.id, on)} aria-label={t('visa.select_one', { name: travellerName(c.traveller) })} />
              </span>
            ),
          },
        ] satisfies Column<VisaCase>[])
      : []),
    {
      key: 'traveller',
      header: t('visa.col.traveller'),
      primary: true,
      render: (c) => {
        const nameAr = travellerNameAr(c.traveller);
        return (
          <span className="visa-person">
            <span className="visa-person__name">{travellerName(c.traveller)}</span>
            {nameAr ? (
              <span className="bv-muted" dir="rtl" lang="ar">
                {nameAr}
              </span>
            ) : null}
            <span className="bv-muted">
              <span dir="ltr">{c.traveller.booking_ref}</span>
              {c.kind !== 'umrah' ? ` · ${t(`visa.kind.${c.kind}`)}` : ''}
              {!c.traveller.is_live ? ` · ${t('visa.case.not_travelling')}` : ''}
            </span>
          </span>
        );
      },
    },
    {
      key: 'passport',
      header: t('visa.col.passport'),
      render: (c) => {
        const state = passportState(c, papers.get(c.booking_traveller_id)?.passport, settings.passport_min_validity_months);
        return (
          <span className="visa-cell">
            {c.traveller.passport_no ? <span dir="ltr">{c.traveller.passport_no}</span> : null}
            <PassportPill state={state} expiresOn={c.traveller.passport_expires_on} />
          </span>
        );
      },
    },
    {
      key: 'documents',
      header: t('visa.col.documents'),
      render: (c) => {
        const own = papers.get(c.booking_traveller_id);
        if (!own) return <span className="bv-muted">{documents.isPending ? t('common.loading') : '—'}</span>;
        const { mandatory_done: done, mandatory_total: total, complete } = own.completeness;
        return (
          <span className="visa-cell">
            <StatusPill tone={complete ? 'ok' : 'warn'} icon={complete ? 'file-check' : 'file-pending'}>
              {t('visa.docs.done', { done, total })}
            </StatusPill>
            {own.received > 0 ? <span className="bv-muted">{t('visa.docs.to_verify', { count: own.received })}</span> : null}
          </span>
        );
      },
    },
    { key: 'status', header: t('common.status'), render: (c) => <CaseStatus visaCase={c} /> },
    {
      key: 'warnings',
      header: t('visa.col.warnings'),
      hideOnNarrow: true,
      render: (c) =>
        c.warnings.length === 0 ? (
          <span className="bv-muted">—</span>
        ) : (
          <span className="visa-cell">
            {c.warnings.map((warning) => (
              <span key={warning.code} className="visa-warning-line">
                <Icon name="warning" size={16} /> {warningText(warning.code, c, t, lang)}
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
      render: (c) => <IconButton icon="chevron-end" label={t('visa.open_case', { name: travellerName(c.traveller) })} onClick={() => setOpened(c.id)} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={tripTitle(departure)}
        subtitle={
          <>
            <span dir="ltr">{departure.code}</span> · <DateText value={departure.departs_on} /> → <DateText value={departure.returns_on} />
          </>
        }
        back={{ to: '/visa', label: t('visa.back') }}
        meta={
          departure.visa_deadline ? (
            <StatusPill tone={deadlineTone(departure.days_to_visa_deadline)} icon="calendar-clock">
              {t('visa.deadline', { date: formatDate(departure.visa_deadline, lang) })}
            </StatusPill>
          ) : null
        }
        actions={
          <>
            <Button variant="ghost" icon="departure" to={`/departures/${departure.id}`}>
              {t('visa.departure.open')}
            </Button>
            <Button icon="passport" to={`/visa/${departure.id}/passports`}>
              {t('visa.passports.title')}
            </Button>
            <Button icon="documents" to={`/visa/${departure.id}/papers`}>
              {t('visa.papers.title')}
            </Button>
            {/* Prepared WhatsApp messages for the whole departure (messages module): reading the visas is enough. */}
            <Menu
              label={t('visa.link.whatsapp')}
              iconOnly={false}
              icon="chat"
              variant="secondary"
              items={[
                { id: 'whatsapp_missing', label: t('visa.link.whatsapp_missing'), to: `/messages/whatsapp/departure/${departure.id}?kind=missing_documents` },
                { id: 'whatsapp_ready', label: t('visa.link.whatsapp_ready'), to: `/messages/whatsapp/departure/${departure.id}?kind=visa_ready` },
              ]}
            />
            {mayWrite ? (
              <Menu
                label={t('common.actions')}
                iconOnly={false}
                icon="more-vertical"
                variant="secondary"
                items={[
                  { id: 'sync', label: t('visa.sync.action'), icon: 'refresh', onSelect: runSync, disabled: sync.isPending },
                  { id: 'auto', label: t('visa.auto.action'), icon: 'passport', onSelect: runAutoVerify, disabled: autoVerify.isPending },
                ]}
              />
            ) : null}
          </>
        }
      />

      <div className="bv-stack">
        {data.chain && !data.chain.ok ? (
          <Alert tone="danger" title={t('visa.chain.broken')} actions={can('departures.write') ? <Button size="sm" to={`/departures/${departure.id}`}>{t('visa.departure.open')}</Button> : undefined}>
            <ul className="visa-warnings">
              {data.chain.missing.map((gap) => (
                <li key={gap}>{t(`visa.chain.${gap}`)}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {data.chain?.ok ? (
          <p className="visa-chain-ok">
            <Icon name="shield-check" size={18} /> {t('visa.chain.ok', { company: data.chain.saudi_company?.name ?? '', contract: data.chain.nusuk_contract?.reference ?? '—' })}
          </p>
        ) : null}
        {departure.days_to_visa_deadline !== null && departure.days_to_visa_deadline < 0 && data.not_submitted > 0 ? (
          <Alert tone="danger">{t('visa.deadline_passed', { count: data.not_submitted })}</Alert>
        ) : null}
        {data.travellers_without_case > 0 ? (
          <Alert
            tone="warn"
            actions={
              mayWrite ? (
                <Button size="sm" icon="refresh" loading={sync.isPending} onClick={runSync}>
                  {t('visa.sync.action')}
                </Button>
              ) : undefined
            }
          >
            {t('visa.without_case', { count: data.travellers_without_case })}
          </Alert>
        ) : null}
        {data.warnings
          .filter((warning) => warning.code !== 'visa_deadline_near')
          .map((warning) => (
            <Alert key={warning.code} tone="warn">
              {t(`visa.board_warning.${warning.code}`, { count: warning.count })}
            </Alert>
          ))}

        <div className="visa-kpis">
          <KpiTile label={t('visa.kpi.travellers')} value={data.total} icon="users" />
          <KpiTile label={t('visa.kpi.preparing')} value={preparing} icon="file-pending" tone={preparing > 0 ? 'warn' : 'neutral'} />
          <KpiTile label={t('visa.kpi.ready')} value={data.counts.ready_to_submit} icon="file-check" tone="info" />
          <KpiTile label={t('visa.kpi.submitted')} value={data.counts.submitted} icon="send" tone="info" />
          <KpiTile label={t('visa.kpi.approved')} value={data.counts.approved} icon="verified" tone="ok" />
          <KpiTile label={t('visa.kpi.rejected')} value={data.counts.rejected} icon="block" tone={data.counts.rejected > 0 ? 'danger' : 'neutral'} />
        </div>

        {data.total === 0 ? (
          <EmptyState
            icon="visa"
            title={t('visa.departure.empty')}
            description={t(departure.kind === 'umrah' ? 'visa.departure.empty_umrah' : 'visa.departure.empty_other')}
            action={
              mayWrite ? (
                <Button icon="refresh" loading={sync.isPending} onClick={runSync}>
                  {t('visa.sync.action')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Card
            padding="none"
            title={t('visa.departure.cases')}
            actions={
              <div className="visa-toolbar" role="search" aria-label={t('common.filters')}>
                <Field label={t('common.search')} hideLabel>
                  <SearchInput
                    value={search}
                    onChange={(value) => {
                      setSearch(value);
                      setOffset(0);
                    }}
                    placeholder={t('visa.search_traveller')}
                  />
                </Field>
                <Field label={t('common.status')} hideLabel>
                  <Select<VisaStatus>
                    value={status}
                    onChange={(value) => {
                      setStatus(value);
                      setOffset(0);
                    }}
                    placeholder={t('visa.filter.all_statuses')}
                    options={VISA_STATUSES.map((value) => ({ value, label: `${t(enumKey('visa_status', value))} (${data.counts[value]})` }))}
                    aria-label={t('common.status')}
                  />
                </Field>
              </div>
            }
            footer={<Pagination total={visible.length} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}
          >
            {mayWrite ? (
              <div className="visa-batch" aria-live="polite">
                <Checkbox
                  checked={allVisibleChosen}
                  indeterminate={!allVisibleChosen && visible.some((c) => selected.has(c.id))}
                  onChange={toggleVisible}
                  label={t('visa.select_visible', { count: visible.length })}
                />
                {chosen.length > 0 ? (
                  <>
                    <span className="bv-grow">{t('visa.selected', { count: chosen.length })}</span>
                    {targets.length > 0 ? (
                      <Menu
                        label={t('visa.batch.change', { count: chosen.length })}
                        iconOnly={false}
                        icon="tune"
                        variant="primary"
                        items={targets.map((to) => ({ id: to, label: t(`visa.move.verb.${to}`), icon: MOVE_ICON[to], tone: to === 'cancelled' || to === 'rejected' ? 'danger' : 'default', onSelect: () => setMove(to) }))}
                      />
                    ) : (
                      <span className="bv-muted">{t('visa.batch.no_common_move')}</span>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                      {t('common.clear')}
                    </Button>
                  </>
                ) : null}
              </div>
            ) : null}
            <Table
              caption={t('visa.departure.cases')}
              columns={columns}
              rows={page}
              rowKey={(c) => c.id}
              onRowClick={(c) => setOpened(c.id)}
              empty={<EmptyState compact icon="search" title={t('visa.no_match')} />}
            />
          </Card>
        )}
      </div>

      {move !== null && chosen.length > 0 ? (
        <MoveDialog
          to={move}
          cases={chosen}
          departureId={departure.id}
          onClose={() => setMove(null)}
          onDone={() => setSelected(new Set())}
        />
      ) : null}
      <CaseDrawer caseId={opened} onClose={() => setOpened(null)} />
    </>
  );
}
