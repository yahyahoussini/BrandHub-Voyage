// "À régler": what each beneficiary's next statement would take — earned commissions not yet on a statement, less the
// deductions still to take back — one line per beneficiary, direction and currency. The server adds them up over every
// commission that waits, so the list and its totals are whole however many there are. Drawing up a statement and
// paying it happen from here, in one go.
import { useState } from 'react';
import { Button, Card, EmptyState, Field, KpiTile, Money, Pagination, QueryState, SearchInput, StatusPill, Table, newIdempotencyKey, useDebounced, useI18n, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useCreateSettlement, useDue, type DueLine, type Settlement } from './data';
import { PayDialog } from './dialogs';
import { DIRECTION_ICON, useSay } from './lib';

const PAGE_SIZE = 50;

/** One line of the list: a beneficiary, a direction and a currency. */
const lineKey = (line: DueLine) => `${line.earner_kind}:${line.earner_id}:${line.direction}:${line.currency}`;

export function DueTab() {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const search = useDebounced(q, 300).trim();
  const due = useDue({ q: search, limit: PAGE_SIZE, offset });
  const create = useCreateSettlement();
  const mayManage = can('commissions.manage');
  const [drafting, setDrafting] = useState<string | null>(null);
  const [paying, setPaying] = useState<Settlement | null>(null);
  // One key per beneficiary line: a repeated press replays the same statement instead of drawing up a second one.
  const [keys] = useState(() => new Map<string, string>());

  const drawUp = (line: DueLine) => {
    const key = lineKey(line);
    const idempotencyKey = keys.get(key) ?? newIdempotencyKey();
    keys.set(key, idempotencyKey);
    setDrafting(key);
    const earner = line.earner_kind === 'partner' ? { partner_id: line.earner_id } : line.earner_kind === 'user' ? { user_id: line.earner_id } : { supplier_id: line.earner_id };
    // The server puts on the statement what this line added up: the beneficiary's commissions in this currency.
    create.mutate(
      { input: { direction: line.direction, ...earner, currency: line.currency }, idempotencyKey },
      {
        onSuccess: (settlement) => {
          keys.delete(key);
          toast.success(t('commissions.due.drawn_up', { number: settlement.number }));
          setPaying(settlement);
        },
        onError: (error) => toast.error(say(error)),
        onSettled: () => setDrafting(null),
      },
    );
  };

  const columns: Column<DueLine>[] = [
    {
      key: 'name',
      header: t('commissions.col.beneficiary'),
      primary: true,
      render: (group) => (
        <span className="commissions-name">
          <span className="commissions-name__main">{group.earner_name ?? '—'}</span>
          <span className="bv-muted">{t(`commissions.earner.${group.earner_kind}`)}</span>
        </span>
      ),
    },
    {
      key: 'direction',
      header: t('commissions.col.direction'),
      render: (group) => (
        <StatusPill tone={group.direction === 'payable' ? 'supplier' : 'info'} icon={DIRECTION_ICON[group.direction]}>
          {t(`commissions.direction.${group.direction}`)}
        </StatusPill>
      ),
    },
    { key: 'files', header: t('commissions.col.files'), numeric: true, render: (group) => <span className="bv-num">{group.files}</span> },
    { key: 'earned', header: t('commissions.col.earned'), numeric: true, render: (group) => <Money minor={group.earned_minor} currency={group.currency} /> },
    {
      key: 'deductions',
      header: t('commissions.col.deductions'),
      numeric: true,
      hideOnNarrow: true,
      render: (group) => (group.deductions_minor > 0 ? <Money minor={-group.deductions_minor} currency={group.currency} tone="danger" /> : <span className="bv-muted">—</span>),
    },
    { key: 'due', header: t('commissions.col.due'), numeric: true, render: (group) => <Money minor={group.due_minor} currency={group.currency} strong tone={group.due_minor < 0 ? 'danger' : 'default'} /> },
    ...(mayManage
      ? ([
          {
            key: 'action',
            header: t('common.actions'),
            hideLabelOnNarrow: true,
            align: 'end',
            render: (group) =>
              group.entries === 0 ? (
                <span className="bv-muted">{t('commissions.due.only_deductions')}</span>
              ) : group.due_minor < 0 ? (
                <span className="bv-muted">{t('commissions.due.negative')}</span>
              ) : (
                <Button size="sm" icon="receipt" loading={drafting === lineKey(group)} disabled={drafting !== null && drafting !== lineKey(group)} onClick={() => drawUp(group)}>
                  {t(group.direction === 'payable' ? 'commissions.due.draw_up_payable' : 'commissions.due.draw_up_receivable')}
                </Button>
              ),
          },
        ] satisfies Column<DueLine>[])
      : []),
  ];

  return (
    <QueryState
      query={due}
      isEmpty={(list) => list.total === 0 && search === ''}
      empty={<EmptyState icon="commission" title={t('commissions.due.empty')} description={t('commissions.due.empty_hint')} />}
    >
      {(list) => (
        <div className="bv-stack">
          {list.totals.length > 0 ? (
            <div className="commissions-kpis">
              {list.totals.map((line) => (
                <KpiTile
                  key={`${line.direction}:${line.currency}`}
                  label={t(line.direction === 'payable' ? 'commissions.due.total_payable' : 'commissions.due.total_receivable')}
                  value={<Money minor={line.due_minor} currency={line.currency} />}
                  hint={t('commissions.due.beneficiaries', { count: line.beneficiaries })}
                  icon={line.direction === 'payable' ? 'wallet' : 'savings'}
                  tone={line.direction === 'payable' ? 'supplier' : 'ok'}
                />
              ))}
            </div>
          ) : null}
          <div className="commissions-filters" role="search" aria-label={t('common.filters')}>
            <Field label={t('common.search')} hideLabel>
              <SearchInput
                value={q}
                onChange={(next) => {
                  setQ(next);
                  setOffset(0);
                }}
                placeholder={t('commissions.due.search')}
              />
            </Field>
          </div>
          <Card
            padding="none"
            title={t('commissions.due.title')}
            subtitle={t('commissions.due.subtitle')}
            footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}
          >
            <Table caption={t('commissions.due.title')} columns={columns} rows={list.items} rowKey={lineKey} loading={due.isFetching} empty={t('commissions.no_match')} />
          </Card>
          {paying !== null ? <PayDialog settlement={paying} onClose={() => setPaying(null)} /> : null}
        </div>
      )}
    </QueryState>
  );
}
