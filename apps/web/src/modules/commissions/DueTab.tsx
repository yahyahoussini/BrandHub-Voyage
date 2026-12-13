// "À régler": what each beneficiary's next statement would take — earned commissions not yet on a statement, less the
// deductions still to take back — one line per beneficiary, direction and currency. Drawing up a statement and paying it
// happen from here, in one go.
import { useMemo, useState } from 'react';
import { Alert, Button, Card, EmptyState, KpiTile, Money, QueryState, StatusPill, Table, newIdempotencyKey, useI18n, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { SETTLEABLE_LIMIT, useCreateSettlement, useSettleable, type Direction, type Entry, type Settlement } from './data';
import { PayDialog } from './dialogs';
import { DIRECTION_ICON, earnerKey, useSay } from './lib';

interface Beneficiary {
  key: string;
  kind: 'partner' | 'user' | 'supplier';
  id: string;
  name: string;
  direction: Direction;
  currency: string;
  files: number;
  earned_minor: number;
  deductions_minor: number;
  due_minor: number;
  /** The commissions to put on the statement (deductions are added by the server itself). */
  entry_ids: string[];
}

function byBeneficiary(entries: Entry[]): Beneficiary[] {
  const groups = new Map<string, Beneficiary & { bookings: Set<string> }>();
  for (const entry of entries) {
    const earner = earnerKey(entry);
    const key = `${earner.kind}:${earner.id}:${entry.direction}:${entry.currency}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, ...earner, name: entry.earner_name ?? '—', direction: entry.direction, currency: entry.currency, files: 0, earned_minor: 0, deductions_minor: 0, due_minor: 0, entry_ids: [], bookings: new Set() };
      groups.set(key, group);
    }
    group.bookings.add(entry.booking_id);
    if (entry.is_deduction) group.deductions_minor += entry.amount_minor;
    else {
      group.earned_minor += entry.amount_minor;
      group.entry_ids.push(entry.id);
    }
  }
  return [...groups.values()]
    .map(({ bookings, ...group }) => ({ ...group, files: bookings.size, due_minor: group.earned_minor - group.deductions_minor }))
    .sort((a, b) => (a.direction === b.direction ? b.due_minor - a.due_minor : a.direction === 'payable' ? -1 : 1));
}

export function DueTab() {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const settleable = useSettleable();
  const create = useCreateSettlement();
  const mayManage = can('commissions.manage');
  const [drafting, setDrafting] = useState<string | null>(null);
  const [paying, setPaying] = useState<Settlement | null>(null);
  // One key per beneficiary line: a repeated press replays the same statement instead of drawing up a second one.
  const [keys] = useState(() => new Map<string, string>());
  const groups = useMemo(() => byBeneficiary(settleable.data?.items ?? []), [settleable.data]);

  const totals = useMemo(() => {
    const sums = new Map<string, { direction: Direction; currency: string; due_minor: number }>();
    for (const group of groups) {
      if (group.due_minor <= 0) continue;
      const key = `${group.direction}:${group.currency}`;
      const line = sums.get(key) ?? { direction: group.direction, currency: group.currency, due_minor: 0 };
      line.due_minor += group.due_minor;
      sums.set(key, line);
    }
    return [...sums.values()];
  }, [groups]);

  const drawUp = (group: Beneficiary) => {
    const idempotencyKey = keys.get(group.key) ?? newIdempotencyKey();
    keys.set(group.key, idempotencyKey);
    setDrafting(group.key);
    const earner = group.kind === 'partner' ? { partner_id: group.id } : group.kind === 'user' ? { user_id: group.id } : { supplier_id: group.id };
    create.mutate(
      { input: { direction: group.direction, ...earner, entry_ids: group.entry_ids }, idempotencyKey },
      {
        onSuccess: (settlement) => {
          keys.delete(group.key);
          toast.success(t('commissions.due.drawn_up', { number: settlement.number }));
          setPaying(settlement);
        },
        onError: (error) => toast.error(say(error)),
        onSettled: () => setDrafting(null),
      },
    );
  };

  const columns: Column<Beneficiary>[] = [
    {
      key: 'name',
      header: t('commissions.col.beneficiary'),
      primary: true,
      render: (group) => (
        <span className="commissions-name">
          <span className="commissions-name__main">{group.name}</span>
          <span className="bv-muted">{t(`commissions.earner.${group.kind}`)}</span>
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
              group.entry_ids.length === 0 ? (
                <span className="bv-muted">{t('commissions.due.only_deductions')}</span>
              ) : group.due_minor < 0 ? (
                <span className="bv-muted">{t('commissions.due.negative')}</span>
              ) : (
                <Button size="sm" icon="receipt" loading={drafting === group.key} disabled={drafting !== null && drafting !== group.key} onClick={() => drawUp(group)}>
                  {t(group.direction === 'payable' ? 'commissions.due.draw_up_payable' : 'commissions.due.draw_up_receivable')}
                </Button>
              ),
          },
        ] satisfies Column<Beneficiary>[])
      : []),
  ];

  return (
    <QueryState
      query={settleable}
      isEmpty={(list) => list.total === 0}
      empty={<EmptyState icon="commission" title={t('commissions.due.empty')} description={t('commissions.due.empty_hint')} />}
    >
      {(list) => (
        <div className="bv-stack">
          {totals.length > 0 ? (
            <div className="commissions-kpis">
              {totals.map((line) => (
                <KpiTile
                  key={`${line.direction}:${line.currency}`}
                  label={t(line.direction === 'payable' ? 'commissions.due.total_payable' : 'commissions.due.total_receivable')}
                  value={<Money minor={line.due_minor} currency={line.currency} />}
                  icon={line.direction === 'payable' ? 'wallet' : 'savings'}
                  tone={line.direction === 'payable' ? 'supplier' : 'ok'}
                />
              ))}
            </div>
          ) : null}
          {list.total > list.items.length ? <Alert tone="warn">{t('commissions.due.truncated', { count: SETTLEABLE_LIMIT, total: list.total })}</Alert> : null}
          <Card padding="none" title={t('commissions.due.title')} subtitle={t('commissions.due.subtitle')}>
            <Table caption={t('commissions.due.title')} columns={columns} rows={groups} rowKey={(group) => group.key} loading={settleable.isFetching} />
          </Card>
          {paying !== null ? <PayDialog settlement={paying} onClose={() => setPaying(null)} /> : null}
        </div>
      )}
    </QueryState>
  );
}
