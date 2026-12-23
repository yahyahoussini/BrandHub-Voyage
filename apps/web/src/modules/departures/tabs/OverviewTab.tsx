// Overview: where the group stands (seats, travellers, money for those who follow it), the server's checklist before
// opening for sale, the status moves its state machine allows, and the departure's own fields.
import { useState } from 'react';
import { type DepartureStatus, formatMoney } from '@voyage/shared';
import { Button, Card, DateText, DescriptionList, Icon, KpiTile, Modal, Money, StatusPill, enumKey } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { useTripTitle } from '../../../core/tripTitle';
import type { DepartureDetail } from '../data';
import { DepartureForm } from '../DepartureForm';
import { NEXT_STATUS, STATUS_ICON, STATUS_TONE, seatsTaken } from '../lib';
import { READINESS_TAB } from '../dialogs';
import type { DepartureTab } from '../DeparturePage';

export interface OverviewTabProps {
  departure: DepartureDetail;
  mayWrite: boolean;
  editable: boolean;
  onOpenTab: (tab: DepartureTab) => void;
  onMove: (to: DepartureStatus) => void;
}

/** The main action of the page is the forward move; the others (reopen, cancel) are offered here. */
const FORWARD: Partial<Record<DepartureStatus, DepartureStatus>> = { draft: 'open', open: 'closed', closed: 'departed', departed: 'completed' };

export function OverviewTab({ departure, mayWrite, editable, onOpenTab, onMove }: OverviewTabProps) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can, branches } = useAuth();
  const [editing, setEditing] = useState(false);
  const { summary, readiness } = departure;
  const seesMoney = can(['payments.read', 'finance.read', 'departures.costs']);
  const branch = branches.find((candidate) => candidate.id === departure.branch_id);
  const sideMoves = NEXT_STATUS[departure.status].filter((to) => to !== FORWARD[departure.status]);
  const left = summary.seats_left;

  return (
    <div className="bv-stack bv-stack--lg">
      <div className="departures-kpis">
        <KpiTile
          icon="users"
          label={t('departures.kpi.seats')}
          value={
            summary.capacity === null ? (
              <span className="bv-num">{seatsTaken(summary)}</span>
            ) : (
              <span className="bv-num" dir="ltr">
                {seatsTaken(summary)} / {summary.capacity}
              </span>
            )
          }
          hint={summary.capacity === null ? t('departures.seats.no_capacity') : left === 0 ? t('departures.seats.full') : t('departures.seats.left', { count: left ?? 0 })}
          tone={summary.capacity !== null && left === 0 ? 'danger' : summary.capacity !== null && (left ?? 0) <= 5 ? 'warn' : 'info'}
        />
        <KpiTile
          icon="booking-confirmed"
          label={t('departures.kpi.travellers')}
          value={<span className="bv-num">{summary.pax_confirmed}</span>}
          hint={[t('departures.pax.option', { count: summary.pax_option }), t('departures.pax.quote', { count: summary.pax_quote })].join(' · ')}
          tone="ok"
        />
        {seesMoney ? (
          <>
            <KpiTile icon="invoice" label={t('departures.col.sold')} value={<Money minor={summary.sold_minor} currency={departure.currency} decimals={false} />} hint={t('departures.kpi.files', { count: summary.bookings_confirmed })} />
            <KpiTile icon="cash" label={t('departures.col.collected')} value={<Money minor={summary.paid_minor} currency={departure.currency} decimals={false} />} tone="ok" />
            <KpiTile
              icon="balance"
              label={t('departures.col.balance')}
              value={<Money minor={summary.balance_minor} currency={departure.currency} decimals={false} />}
              tone={summary.balance_minor > 0 ? 'warn' : 'neutral'}
              hint={summary.to_refund_minor > 0 ? t('departures.kpi.to_refund', { amount: formatMoney(summary.to_refund_minor, departure.currency, { decimals: false }) }) : undefined}
            />
          </>
        ) : null}
      </div>

      <div className="departures-overview">
        <div className="bv-stack bv-stack--lg">
          <Card
            title={t('departures.readiness.title')}
            subtitle={readiness.complete ? t('departures.readiness.complete') : readiness.can_open ? t('departures.readiness.can_open') : t('departures.readiness.cannot_open')}
          >
            <ul className="departures-checklist">
              {readiness.items.map((item) => {
                const state = item.ok ? 'ok' : item.blocking ? 'blocking' : 'advice';
                const tab = READINESS_TAB[item.code];
                return (
                  <li key={item.code} className={`departures-checklist__item departures-checklist__item--${state}`}>
                    <span className="departures-checklist__mark">
                      <Icon name={item.ok ? 'check' : item.blocking ? 'block' : 'warning'} size={16} />
                    </span>
                    <span className="departures-checklist__text">
                      <span>{t(`departures.readiness.${item.code}.${item.ok ? 'ok' : 'missing'}`)}</span>
                      <span className="departures-checklist__state">{t(`departures.readiness.state.${state}`)}</span>
                    </span>
                    {!item.ok && editable && tab ? (
                      tab === 'overview' ? (
                        <Button size="sm" onClick={() => setEditing(true)}>
                          {t('departures.readiness.fix')}
                        </Button>
                      ) : (
                        <Button size="sm" onClick={() => onOpenTab(tab)}>
                          {t('departures.readiness.fix')}
                        </Button>
                      )
                    ) : (
                      <span />
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card
            title={t('departures.facts.title')}
            actions={
              editable ? (
                <Button size="sm" icon="edit" onClick={() => setEditing(true)}>
                  {t('common.edit')}
                </Button>
              ) : null
            }
          >
            <DescriptionList
              columns={2}
              items={[
                { label: t('departures.field.code'), value: <span dir="ltr">{departure.code}</span> },
                { label: t('common.type'), value: t(enumKey('departure_kind', departure.kind)) },
                { label: t('departures.field.title_ar'), value: departure.title_ar ? <span dir="rtl" lang="ar">{departure.title_ar}</span> : null, hidden: !departure.title_ar },
                { label: t('departures.field.season_label'), value: departure.season_label },
                { label: t('departures.field.destination_label'), value: [departure.destination_label, departure.destination_country].filter(Boolean).join(' · ') },
                { label: t('common.branch'), value: branch?.name, hidden: branches.length < 2 && !branch },
                { label: t('departures.field.departs_on'), value: <DateText value={departure.departs_on} format="long" /> },
                { label: t('departures.field.returns_on'), value: <DateText value={departure.returns_on} format="long" /> },
                { label: t('departures.field.capacity'), value: departure.capacity === null ? t('departures.seats.no_capacity') : t('departures.facts.seats', { count: departure.capacity }) },
                { label: t('departures.field.min_pax'), value: departure.min_pax === null ? null : t('departures.facts.travellers', { count: departure.min_pax }) },
                { label: t('departures.field.documents_deadline'), value: departure.documents_deadline ? <DateText value={departure.documents_deadline} /> : null },
                { label: t('departures.field.visa_deadline'), value: departure.visa_deadline ? <DateText value={departure.visa_deadline} /> : null },
                { label: t('departures.field.saudi_company'), value: departure.saudi_company?.name, hidden: departure.kind !== 'umrah' },
                {
                  label: t('departures.field.nusuk_contract'),
                  value: departure.nusuk_contract ? [departure.nusuk_contract.reference, departure.nusuk_contract.season_label].filter(Boolean).join(' · ') || t('departures.facts.contract_chosen') : null,
                  hidden: departure.kind !== 'umrah',
                },
                { label: t('departures.field.meeting_point'), value: departure.meeting_point, wide: true, hidden: !departure.meeting_point },
              ]}
            />
          </Card>

          {departure.description || departure.inclusions || departure.exclusions || departure.notes ? (
            <Card title={t('departures.form.section.texts')}>
              <DescriptionList
                columns={1}
                items={[
                  { label: t('common.description'), value: <p className="departures-text">{departure.description}</p>, hidden: !departure.description },
                  { label: t('departures.field.inclusions'), value: <p className="departures-text">{departure.inclusions}</p>, hidden: !departure.inclusions },
                  { label: t('departures.field.exclusions'), value: <p className="departures-text">{departure.exclusions}</p>, hidden: !departure.exclusions },
                  { label: t('departures.field.notes'), value: <p className="departures-text">{departure.notes}</p>, hidden: !departure.notes },
                ]}
              />
            </Card>
          ) : null}
        </div>

        <div className="bv-stack bv-stack--lg">
          <Card title={t('departures.status_card.title')}>
            <div className="bv-stack">
              <div className="departures-head-meta">
                <StatusPill tone={STATUS_TONE[departure.status]} icon={STATUS_ICON[departure.status]}>
                  {t(enumKey('departure_status', departure.status))}
                </StatusPill>
              </div>
              <p className="departures-text">{t(`departures.status_card.${departure.status}`)}</p>
              {departure.status === 'cancelled' && departure.cancelled_at ? (
                <p className="bv-muted">
                  {t('departures.status_card.cancelled_on')} <DateText value={departure.cancelled_at} />
                </p>
              ) : null}
              {mayWrite && sideMoves.length > 0 ? (
                <div className="departures-status-actions">
                  {sideMoves.map((to) => (
                    <Button key={to} variant={to === 'cancelled' ? 'danger' : 'secondary'} icon={to === 'cancelled' ? 'block' : to === 'open' ? 'unlock' : STATUS_ICON[to]} onClick={() => onMove(to)}>
                      {t(`departures.status_action.${departure.status === 'closed' && to === 'open' ? 'reopen' : to}`)}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          </Card>

          <Card title={t('departures.sale.title')}>
            <DescriptionList
              columns={1}
              layout="inline"
              items={[
                { label: t('common.currency'), value: departure.currency },
                { label: t('departures.field.deposit_percent'), value: <span dir="ltr">{departure.deposit_percent} %</span> },
                { label: t('departures.field.balance_due_days_before'), value: t('departures.sale.days_before', { count: departure.balance_due_days_before }) },
              ]}
            />
            <h3 className="bv-sr-only">{t('departures.field.cancellation_policy')}</h3>
            {departure.cancellation_policy.length === 0 ? (
              <p className="bv-muted">{t('departures.sale.no_policy')}</p>
            ) : (
              <ul className="departures-policy" aria-label={t('departures.field.cancellation_policy')}>
                {departure.cancellation_policy.map((step) => (
                  <li key={step.days_before}>{t('departures.sale.policy_step', { count: step.days_before, percent: step.percent })}</li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {editing ? (
        <Modal open onClose={() => setEditing(false)} size="xl" title={t('departures.form.edit_title')} description={`${departure.code} · ${tripTitle(departure)}`}>
          <DepartureForm initial={departure} layout="dialog" onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
        </Modal>
      ) : null}
    </div>
  );
}
