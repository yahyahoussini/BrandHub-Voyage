// Step 2 of an import: every line as the program understood it, with what it could not read, the people it already
// knows, and what will be done with each. Nothing is written until the person confirms.
import { useState } from 'react';
import { Alert, Button, Card, DateText, DescriptionList, EmptyState, KpiTile, Money, Pagination, QueryState, Segmented, Select, Skeleton, StatusPill, Table, enumKey, useConfirm, useErrorText, useToast, type Column } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { useTripTitle } from '../../core/tripTitle';
import { personName, personNameAr } from './format';
import { useConfirmImport, usePreview, type Decision, type LineCandidate, type PersonImport, type Preview, type PreviewFilter, type PreviewLine, type Suggestion } from './importData';
import { Figures, ProblemPill, confirmRefusal } from './importParts';
import { Ltr } from './parts';

const PAGE = 50;
const FILTERS: readonly PreviewFilter[] = ['all', 'decide', 'duplicates', 'warnings', 'errors'];

/** What the person chose for a line, with what the program had suggested (to keep the totals right). */
interface Choice {
  value: string;
  suggestion: Suggestion;
}

const CREATE = 'create';
const SKIP = 'skip';
const ofCandidate = (candidate: LineCandidate): string => (candidate.person_id ? `p:${candidate.person_id}` : `l:${candidate.line}`);

/** The choice the program makes by itself for a line; '' when it leaves it to the person. */
function suggested(line: PreviewLine): string {
  if (line.suggestion === 'create') return CREATE;
  if (line.suggestion === 'merge' && line.merge) return line.merge.person_id ? `p:${line.merge.person_id}` : `l:${line.merge.line}`;
  return '';
}

function toDecision(value: string): Decision {
  if (value === CREATE || value === SKIP) return { action: value };
  return value.startsWith('p:') ? { action: 'merge', person_id: value.slice(2) } : { action: 'merge', line: Number(value.slice(2)) };
}

const kindOf = (value: string): 'create' | 'merge' | 'skip' => (value === CREATE ? 'create' : value === SKIP ? 'skip' : 'merge');

function nameOfLine(line: PreviewLine): { latin: string; arabic: string | null } {
  const person = { first_name: line.person.first_name ?? '', last_name: line.person.last_name ?? '', first_name_ar: line.person.first_name_ar, last_name_ar: line.person.last_name_ar };
  const latin = personName(person);
  const typed = line.cells.full_name ?? line.cells.full_name_first ?? [line.cells.first_name, line.cells.last_name].filter(Boolean).join(' ');
  return { latin: latin !== '' ? latin : typed, arabic: personNameAr(person) };
}

export function ImportCheck({ imp, mayWrite, onBack }: { imp: PersonImport; mayWrite: boolean; onBack: () => void }) {
  const { t, has } = useI18n();
  const tripTitle = useTripTitle();
  const toast = useToast();
  const say = useErrorText();
  const ask = useConfirm();
  const [filter, setFilter] = useState<PreviewFilter>('all');
  const [offset, setOffset] = useState(0);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [refusal, setRefusal] = useState<string[]>([]);
  const preview = usePreview(imp.id, { filter, limit: PAGE, offset }, true);
  const confirm = useConfirmImport(imp.id);
  const departure = imp.departure;
  const closed = departure !== null && !departure.sellable;

  const made = Object.values(choices);
  const decided = made.filter((choice) => choice.suggestion === 'decide').length;
  const moved = (kind: 'create' | 'merge') =>
    made.filter((choice) => kindOf(choice.value) === kind && choice.suggestion !== kind).length - made.filter((choice) => choice.suggestion === kind && kindOf(choice.value) !== kind).length;

  const choose = (line: PreviewLine, value: string) => {
    setRefusal([]);
    setChoices((current) => {
      const next = { ...current };
      if (value === '' || value === suggested(line)) delete next[line.line];
      else next[line.line] = { value, suggestion: line.suggestion };
      return next;
    });
  };

  const showFilter = (next: PreviewFilter) => {
    setFilter(next);
    setOffset(0);
  };

  const submit = async (data: Preview) => {
    const create = data.counts.create + moved('create');
    const merge = data.counts.merge + moved('merge');
    const ok = await ask({ title: t('crm.import.confirm_title'), message: t('crm.import.confirm_text', { create, merge }), confirmLabel: t('crm.import.confirm'), confirmIcon: 'upload' });
    if (!ok) return;
    setRefusal([]);
    confirm.mutate(Object.fromEntries(Object.entries(choices).map(([line, choice]) => [line, toDecision(choice.value)])), {
      onSuccess: () => toast.success(t('crm.import.done.title')),
      onError: (error) => {
        setRefusal(confirmRefusal(error, t, has, say));
        if ((error as { code?: string } | null)?.code === 'decisions_missing') showFilter('decide');
      },
    });
  };

  const columns: Column<PreviewLine>[] = [
    { key: 'line', header: t('crm.import.col.line'), numeric: true, width: '4.5rem' },
    {
      key: 'person',
      header: t('crm.import.col.person'),
      primary: true,
      render: (line) => {
        const name = nameOfLine(line);
        const passport = line.passport?.number ?? line.passport_number;
        return (
          <span className="crm-names">
            <span className="crm-names__latin">{name.latin !== '' ? name.latin : name.arabic ? null : t('crm.import.unnamed')}</span>
            {name.arabic ? (
              <span className="crm-names__arabic" lang="ar" dir="rtl">
                {name.arabic}
              </span>
            ) : null}
            <span className="bv-muted crm-import-facts">
              {line.person.birth_date ? <DateText value={line.person.birth_date} format="short" /> : null}
              {line.person.cin ? (
                <span>
                  {t('crm.import.field.cin')} <Ltr>{line.person.cin}</Ltr>
                </span>
              ) : null}
              {passport ? (
                <span>
                  {t('crm.import.field.passport_number')} <Ltr>{passport}</Ltr>
                </span>
              ) : null}
              {line.person.phone ? <Ltr>{line.person.phone}</Ltr> : null}
              {line.family ? <span>{t('crm.import.family', { key: line.family })}</span> : null}
            </span>
          </span>
        );
      },
    },
    {
      key: 'remarks',
      header: t('crm.import.col.remarks'),
      render: (line) => {
        const fields = line.merge?.differs.map((field) => (has(`crm.import.field.${field}`) ? t(`crm.import.field.${field}`) : field)).join(', ');
        const nothing = line.errors.length === 0 && line.warnings.length === 0 && !line.merge && !line.booked;
        if (nothing) return '—';
        return (
          <span className="crm-import-remarks">
            {line.errors.map((problem, index) => (
              <ProblemPill key={`e${index}`} problem={problem} tone="danger" />
            ))}
            {line.warnings
              .filter((problem) => problem.code !== 'already_booked')
              .map((problem, index) => (
                <ProblemPill key={`w${index}`} problem={problem} tone="warn" />
              ))}
            {line.booked ? <StatusPill tone="info">{t('crm.import.booked', { ref: line.booked.ref })}</StatusPill> : null}
            {line.merge && line.merge.fills.length > 0 ? <span className="bv-muted">{t('crm.import.merge.fills', { count: line.merge.fills.length })}</span> : null}
            {line.merge?.adds_passport ? <span className="bv-muted">{t('crm.import.merge.adds_passport')}</span> : null}
            {fields ? <span className="crm-import-differs">{t('crm.import.merge.differs', { fields })}</span> : null}
          </span>
        );
      },
    },
    ...(departure
      ? [
          {
            key: 'seat',
            header: t('crm.import.col.seat'),
            render: (line: PreviewLine) =>
              line.seat ? (
                <span className="bv-stack bv-stack--sm">
                  <span>
                    {t(enumKey('pax_type', line.seat.pax_type))}
                    {' · '}
                    {line.seat.occupancy > 0 ? t(enumKey('occupancy', String(line.seat.occupancy))) : t('crm.import.seat.no_bed')}
                  </span>
                  <Money minor={line.seat.price_minor} currency={departure.currency} />
                </span>
              ) : (
                '—'
              ),
          } satisfies Column<PreviewLine>,
        ]
      : []),
    {
      key: 'decision',
      header: t('crm.import.col.decision'),
      width: '17rem',
      hideLabelOnNarrow: true,
      render: (line) => {
        if (line.errors.length > 0) return <StatusPill tone="danger">{t('crm.import.decision.left_out')}</StatusPill>;
        // A CIN belongs to one person: when it is already someone's, a second record cannot be created with it.
        const sameCin = line.candidates.some((candidate) => candidate.reasons.includes('cin'));
        const options = [
          ...line.candidates.map((candidate) => ({
            value: ofCandidate(candidate),
            label: candidate.person_id
              ? t('crm.import.decision.merge', { name: candidate.person ? personName({ first_name: candidate.person.first_name ?? '', last_name: candidate.person.last_name ?? '' }) : '' })
              : t('crm.import.decision.merge_line', { line: candidate.line ?? 0 }),
          })),
          ...(sameCin ? [] : [{ value: CREATE, label: t('crm.import.decision.create') }]),
          { value: SKIP, label: t('crm.import.decision.skip') },
        ];
        const value = choices[line.line]?.value ?? suggested(line);
        return (
          <span className="bv-stack bv-stack--sm">
            <Select
              aria-label={t('crm.import.decision.of_line', { line: line.line })}
              size="sm"
              value={value}
              onChange={(next) => choose(line, next)}
              placeholder={line.suggestion === 'decide' ? t('crm.import.decision.choose') : undefined}
              invalid={value === ''}
              disabled={confirm.isPending || !mayWrite}
              options={options}
            />
            {line.candidates.length > 0 ? (
              <span className="crm-import-reasons">
                {[...new Set(line.candidates.flatMap((candidate) => candidate.reasons))].map((reason) => (
                  <StatusPill key={reason} tone="warn" icon="warning">
                    {t(`crm.duplicate.reason.${reason}`)}
                  </StatusPill>
                ))}
              </span>
            ) : null}
          </span>
        );
      },
    },
  ];

  return (
    <QueryState query={preview}>
      {(data) => {
        // Confirmed meanwhile: the import is being read again and the page moves on to the result.
        if (data.status !== 'draft') return <Skeleton lines={4} />;
        const waiting = Math.max(0, data.counts.decide - decided);
        const importable = data.counts.create + data.counts.merge + data.counts.decide;
        const short = data.departure && data.departure.seats_left !== null && data.departure.seats_needed > data.departure.seats_left;
        return (
          <div className="bv-stack">
            <Figures>
              <KpiTile label={t('crm.import.count.lines')} value={data.counts.lines} icon="list" hint={data.counts.empty > 0 ? t('crm.import.count.empty_lines', { count: data.counts.empty }) : undefined} />
              <KpiTile label={t('crm.import.count.create')} value={data.counts.create + moved('create')} icon="user-add" tone="ok" />
              <KpiTile label={t('crm.import.count.merge')} value={data.counts.merge + moved('merge')} icon="user-check" tone="info" />
              <KpiTile label={t('crm.import.count.decide')} value={waiting} icon="help" tone={waiting > 0 ? 'warn' : 'neutral'} />
              <KpiTile label={t('crm.import.count.errors')} value={data.counts.errors} icon="error" tone={data.counts.errors > 0 ? 'danger' : 'neutral'} />
            </Figures>

            {data.departure && departure ? (
              <Card title={t('crm.import.departure_for', { code: departure.code, title: tripTitle(departure) })}>
                <DescriptionList
                  columns={2}
                  items={[
                    { label: t('crm.import.departure.seats_needed'), value: data.departure.seats_needed },
                    { label: t('crm.import.departure.seats_left'), value: data.departure.seats_left ?? t('crm.import.departure.no_limit') },
                    { label: t('crm.import.departure.files'), value: data.departure.files },
                    { label: t('crm.import.departure.total'), value: <Money minor={data.departure.total_minor} currency={data.departure.currency} strong /> },
                  ]}
                />
              </Card>
            ) : null}

            {closed ? <Alert tone="danger">{t('crm.import.not_open')}</Alert> : null}
            {short && data.departure ? <Alert tone="warn">{t('crm.import.departure.short', { left: data.departure.seats_left ?? 0, needed: data.departure.seats_needed })}</Alert> : null}
            {data.mapping_problems.includes('name_missing') ? (
              <Alert
                tone="danger"
                actions={
                  mayWrite ? (
                    <Button size="sm" onClick={onBack}>
                      {t('crm.import.review_columns')}
                    </Button>
                  ) : undefined
                }
              >
                {t('crm.import.problem.name_missing')}
              </Alert>
            ) : null}
            {waiting > 0 ? (
              <Alert
                tone="warn"
                actions={
                  filter === 'decide' ? undefined : (
                    <Button size="sm" onClick={() => showFilter('decide')}>
                      {t('crm.import.show_decide')}
                    </Button>
                  )
                }
              >
                {t('crm.import.decide_missing', { count: waiting })}
              </Alert>
            ) : null}
            {data.counts.errors > 0 ? <Alert tone="info">{t('crm.import.errors_left_out', { count: data.counts.errors })}</Alert> : null}
            {importable === 0 ? <Alert tone="danger">{t('crm.import.nothing')}</Alert> : null}
            {refusal.length > 0 ? (
              <Alert tone="danger" onDismiss={() => setRefusal([])}>
                {refusal.map((sentence, index) => (
                  <span key={index} className="crm-import-sentence">
                    {sentence}
                  </span>
                ))}
              </Alert>
            ) : null}

            <Card
              padding="none"
              actions={
                <Segmented<PreviewFilter>
                  aria-label={t('crm.import.filter.label')}
                  size="sm"
                  value={filter}
                  onChange={showFilter}
                  options={FILTERS.map((value) => {
                    const count = value === 'all' ? data.counts.lines : data.counts[value];
                    return { value, label: `${t(`crm.import.filter.${value}`)} (${count})` };
                  })}
                />
              }
              title={t('crm.import.lines_caption')}
              footer={<Pagination total={data.total} limit={PAGE} offset={offset} onChange={setOffset} />}
            >
              <Table
                caption={t('crm.import.lines_caption')}
                columns={columns}
                rows={data.items}
                rowKey={(line) => line.line}
                loading={preview.isFetching}
                empty={<EmptyState compact icon="search" title={t('crm.import.no_lines')} />}
              />
            </Card>

            {mayWrite ? (
              <div className="crm-import-actions">
                <Button icon="arrow-start" onClick={onBack} disabled={confirm.isPending}>
                  {t('crm.import.review_columns')}
                </Button>
                <Button
                  variant="primary"
                  icon="upload"
                  loading={confirm.isPending}
                  disabled={waiting > 0 || importable === 0 || closed || data.mapping_problems.length > 0}
                  onClick={() => void submit(data)}
                >
                  {t('crm.import.confirm')}
                </Button>
              </div>
            ) : null}
          </div>
        );
      }}
    </QueryState>
  );
}
