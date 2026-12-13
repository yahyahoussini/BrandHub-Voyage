// The server's price preview of a departure sale, as the agent builds it: each traveller's price, the extras,
// the deposit rule and the payment plan the server proposes, and everything it warns about, in words.
import { Alert, Card, DateText, Money, Skeleton, Spinner, StatusPill, enumKey, formatDate, useI18n } from '@voyage/ui';
import { ErrorNote } from '../parts';
import { personName } from '../lib';
import type { PricePreview } from '../types';
import type { TravellerDraft } from './model';

export interface PreviewPanelProps {
  /** null while the form cannot ask yet (no departure, tier or traveller). */
  ready: boolean;
  preview: PricePreview | undefined;
  loading: boolean;
  updating: boolean;
  error: unknown;
  travellers: ReadonlyArray<TravellerDraft>;
  discountMinor: number;
}

export function PreviewPanel({ ready, preview, loading, updating, error, travellers, discountMinor }: PreviewPanelProps) {
  const { t, lang } = useI18n();

  return (
    <Card
      title={t('bookings.new.preview_title')}
      actions={updating && preview ? <Spinner size={16} label={t('bookings.new.preview_updating')} /> : undefined}
      className="bookings-preview"
      aria-live="polite"
    >
      {!ready ? (
        <p className="bv-muted">{t('bookings.new.preview_wait')}</p>
      ) : error ? (
        <ErrorNote error={error} />
      ) : loading || !preview ? (
        <Skeleton lines={5} />
      ) : (
        <PreviewBody preview={preview} travellers={travellers} discountMinor={discountMinor} lang={lang} />
      )}
    </Card>
  );
}

function PreviewBody({ preview, travellers, discountMinor, lang }: { preview: PricePreview; travellers: ReadonlyArray<TravellerDraft>; discountMinor: number; lang: ReturnType<typeof useI18n>['lang'] }) {
  const { t } = useI18n();
  const currency = preview.departure.currency;
  const { seats } = preview;

  return (
    <div className="bv-stack">
      {!preview.sellable && <Alert tone="danger">{t('bookings.new.warn_not_sellable', { status: t(enumKey('departure_status', preview.departure.status)) })}</Alert>}
      {preview.not_sold && <Alert tone="danger">{t('bookings.new.warn_not_sold')}</Alert>}
      {!seats.enough && <Alert tone="warn">{t('bookings.new.warn_seats', { needed: seats.needed, left: seats.left ?? 0 })}</Alert>}

      <p className="bookings-preview__seats bv-muted">
        {seats.capacity === null || seats.left === null
          ? t('bookings.new.seats_line_open', { needed: seats.needed })
          : t('bookings.new.seats_line', { left: seats.left, capacity: seats.capacity, needed: seats.needed })}
      </p>

      <ul className="bookings-preview__rows">
        {preview.travellers.map((row) => {
          const who = travellers[row.index];
          return (
            <li key={row.index} className="bookings-preview__row">
              <span className="bookings-preview__what">
                <span className="bookings-preview__name">{who ? personName(who.person, lang) : t('bookings.new.preview_traveller_n', { n: row.index + 1 })}</span>
                <span className="bv-muted">{[row.tier_name, t(enumKey('pax_type', row.pax_type)), row.occupancy > 0 ? t(enumKey('occupancy', row.occupancy)) : null].filter(Boolean).join(' · ')}</span>
              </span>
              {row.not_sold || row.price_minor === null ? (
                <StatusPill tone="danger" icon="warning">
                  {t('bookings.new.preview_not_sold')}
                </StatusPill>
              ) : (
                <Money minor={row.price_minor} currency={currency} />
              )}
            </li>
          );
        })}
        {preview.extras.map((extra) => (
          <li key={extra.departure_extra_id} className="bookings-preview__row">
            <span className="bookings-preview__what">
              <span className="bookings-preview__name">{extra.name}</span>
              <span className="bv-muted" dir="ltr">
                {extra.quantity} ×
              </span>
            </span>
            <Money minor={extra.total_minor} currency={currency} />
          </li>
        ))}
      </ul>

      <dl className="bookings-totals">
        <div className="bookings-totals__row">
          <dt>{t('bookings.new.travellers_total')}</dt>
          <dd>
            <Money minor={preview.travellers_total_minor} currency={currency} />
          </dd>
        </div>
        {preview.extras_total_minor !== 0 && (
          <div className="bookings-totals__row">
            <dt>{t('bookings.new.extras_total')}</dt>
            <dd>
              <Money minor={preview.extras_total_minor} currency={currency} />
            </dd>
          </div>
        )}
        <div className="bookings-totals__row bookings-totals__row--strong">
          <dt>{t('common.total')}</dt>
          <dd>
            <Money minor={preview.total_minor} currency={currency} strong />
          </dd>
        </div>
        {discountMinor > 0 && (
          <>
            <div className="bookings-totals__row">
              <dt>{t('bookings.field.discount')}</dt>
              <dd>
                <Money minor={-discountMinor} currency={currency} />
              </dd>
            </div>
            <div className="bookings-totals__row bookings-totals__row--strong">
              <dt>{t('bookings.new.total_after_discount')}</dt>
              <dd>
                <Money minor={preview.total_minor - discountMinor} currency={currency} strong />
              </dd>
            </div>
          </>
        )}
        <div className="bookings-totals__row">
          <dt>{t('bookings.new.deposit', { percent: preview.deposit_percent })}</dt>
          <dd>
            <Money minor={preview.deposit_minor} currency={currency} />
          </dd>
        </div>
        <div className="bookings-totals__row">
          <dt>{preview.balance_due_on ? t('bookings.new.balance_due', { date: formatDate(preview.balance_due_on, lang, 'date') }) : t('bookings.new.balance_plain')}</dt>
          <dd>
            <Money minor={preview.balance_minor} currency={currency} />
          </dd>
        </div>
      </dl>

      {preview.payment_plan.length > 0 && (
        <div className="bv-stack bv-stack--sm">
          <h3 className="bookings-subtitle">{t('bookings.new.plan_title')}</h3>
          <table className="bookings-plan">
            <thead>
              <tr>
                <th scope="col">{t('bookings.new.plan_label')}</th>
                <th scope="col">{t('bookings.new.plan_due')}</th>
                <th scope="col" className="bookings-plan__amount">
                  {t('common.amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {preview.payment_plan.map((line) => (
                <tr key={line.seq}>
                  <td>{line.label}</td>
                  <td>
                    <DateText value={line.due_on} />
                  </td>
                  <td className="bookings-plan__amount">
                    <Money minor={line.amount_minor} currency={currency} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {discountMinor > 0 && <p className="bv-muted">{t('bookings.new.plan_before_discount')}</p>}
        </div>
      )}
    </div>
  );
}
