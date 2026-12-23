// /quality/supplier-reviews — how hotels, carriers, guides and the other suppliers performed, in the agency's own
// ratings: a ranking (best average first) by kind of supplier, each supplier's ratings, and a new rating.
// The server searches, counts and cuts the pages: the figures above the list speak of every supplier the filters
// keep. The supplier opened is kept in the address (?supplier_id=…).
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SUPPLIER_KINDS, type SupplierKind } from '@voyage/shared';
import { Button, Card, DateText, Drawer, EmptyState, Field, KpiTile, PageHeader, Pagination, QueryState, SearchInput, Select, StatusPill, Table, enumKey, formatNumber, useDebounced, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useTripTitle } from '../../../core/tripTitle';
import type { SupplierChoice } from '../data/common';
import { useSupplierRanking, useSupplierReviews, type RankedSupplier, type SupplierReview } from '../data/supplier-reviews';
import { Rating } from '../parts/rating';
import { RateForm } from './supplier-reviews/RateForm';
import '../quality.css';

const PAGE_SIZE = 25;
const REVIEWS_PAGE = 10;

export function SupplierReviewsPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const openId = params.get('supplier_id');
  const [kind, setKind] = useState<SupplierKind | ''>('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [rating, setRating] = useState<SupplierChoice | 'pick' | null>(null);
  const search = useDebounced(q, 300).trim();
  const ranking = useSupplierRanking({ kind, q: search, limit: PAGE_SIZE, offset });
  // An average under this mark is flagged; the server says where the mark is.
  const watchBelow = ranking.data?.summary.watch_below ?? 3;
  const filtered = kind !== '' || search !== '';
  const mayRate = can('quality.write');
  usePageTitle(t('quality.suppliers.title'));

  const open = (supplierId: string | null) => {
    const next = new URLSearchParams(params);
    if (supplierId === null) next.delete('supplier_id');
    else next.set('supplier_id', supplierId);
    setParams(next, { replace: true });
  };

  const columns: Column<RankedSupplier>[] = [
    { key: 'rank', header: t('quality.suppliers.rank'), numeric: true, render: (_item, index) => formatNumber((ranking.data?.offset ?? 0) + index + 1, lang) },
    {
      key: 'name',
      header: t('quality.supplier'),
      primary: true,
      render: (item) => (
        <>
          {item.name}
          <span className="quality-sub">
            {[t(enumKey('supplier_kind', item.kind)), item.city, item.is_active ? null : t('common.archived')].filter(Boolean).join(' · ')}
          </span>
        </>
      ),
    },
    {
      key: 'average',
      header: t('quality.average'),
      render: (item) => (
        <span className="bv-row">
          <Rating value={item.average} />
          {item.average < watchBelow ? (
            <StatusPill tone="danger" icon="thumbs-down">
              {t('quality.suppliers.to_watch')}
            </StatusPill>
          ) : null}
        </span>
      ),
    },
    { key: 'count', header: t('quality.suppliers.ratings'), numeric: true, render: (item) => formatNumber(item.count, lang) },
    { key: 'last_review_at', header: t('quality.suppliers.last_review'), hideOnNarrow: true, render: (item) => <DateText value={item.last_review_at} /> },
  ];

  return (
    <>
      <PageHeader
        title={t('quality.suppliers.title')}
        subtitle={t('quality.suppliers.subtitle')}
        actions={
          mayRate && can('catalogue.read') ? (
            <Button variant="primary" icon="star" onClick={() => setRating('pick')}>
              {t('quality.suppliers.rate')}
            </Button>
          ) : undefined
        }
      />
      <div className="bv-stack">
        <Card>
          <div className="quality-filters">
            <div className="quality-filters__wide">
              <SearchInput
                value={q}
                onChange={(next) => {
                  setQ(next);
                  setOffset(0);
                }}
                placeholder={t('quality.suppliers.search')}
                aria-label={t('quality.suppliers.search')}
              />
            </div>
            <Field label={t('quality.suppliers.kind')}>
              <Select<SupplierKind>
                value={kind}
                placeholder={t('quality.suppliers.all_kinds')}
                onChange={(next) => {
                  setKind(next);
                  setOffset(0);
                }}
                options={SUPPLIER_KINDS.map((value) => ({ value, label: t(enumKey('supplier_kind', value)) }))}
              />
            </Field>
          </div>
        </Card>
        <QueryState
          query={ranking}
          isEmpty={(list) => list.total === 0 && !filtered}
          empty={<EmptyState icon="star" title={t('quality.suppliers.empty_title')} description={t('quality.suppliers.empty_text')} />}
        >
          {(list) => (
            <>
              <div className="quality-tiles">
                <KpiTile
                  label={t('quality.suppliers.rated_count')}
                  value={formatNumber(list.summary.suppliers, lang)}
                  hint={t('quality.reviews_count', { count: list.summary.reviews })}
                  icon="supplier"
                  tone="supplier"
                />
                <KpiTile label={t('quality.average')} value={<Rating value={list.summary.average} />} icon="star" />
                <KpiTile
                  label={t('quality.suppliers.below_mark', { mark: formatNumber(list.summary.watch_below, lang) })}
                  value={formatNumber(list.summary.to_watch, lang)}
                  hint={t('quality.suppliers.below_mark_hint', { mark: formatNumber(list.summary.watch_below, lang) })}
                  icon="thumbs-down"
                  tone={list.summary.to_watch > 0 ? 'danger' : 'ok'}
                />
              </div>
              <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}>
                <Table
                  caption={t('quality.suppliers.ranking')}
                  columns={columns}
                  rows={list.items}
                  rowKey={(item) => item.supplier_id}
                  loading={ranking.isFetching}
                  empty={t('quality.no_match')}
                  onRowClick={(item) => open(item.supplier_id)}
                />
              </Card>
            </>
          )}
        </QueryState>
      </div>

      <SupplierDrawer id={openId} onClose={() => open(null)} onRate={mayRate ? (supplier) => setRating(supplier) : undefined} />
      {rating !== null ? <RateForm supplier={rating === 'pick' ? null : rating} onClose={() => setRating(null)} onSaved={(id) => open(id)} /> : null}
    </>
  );
}

function SupplierDrawer({ id, onClose, onRate }: { id: string | null; onClose: () => void; onRate?: (supplier: SupplierChoice) => void }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const [offset, setOffset] = useState(0);
  const [shownFor, setShownFor] = useState(id);
  if (shownFor !== id) {
    setShownFor(id);
    setOffset(0);
  }
  const reviews = useSupplierReviews(id, { limit: REVIEWS_PAGE, offset });

  const columns: Column<SupplierReview>[] = [
    { key: 'at', header: t('common.date'), render: (review) => <DateText value={review.at} /> },
    { key: 'rating', header: t('quality.rating'), render: (review) => <Rating value={review.rating} /> },
    {
      key: 'comment',
      header: t('common.comment'),
      primary: true,
      render: (review) => (
        <>
          {review.comment ?? <span className="bv-muted">—</span>}
          <span className="quality-sub">
            {[review.user_name, review.departure_code ? `${review.departure_code}${review.departure_title ? ` · ${tripTitle(review)}` : ''}` : null].filter(Boolean).join(' · ')}
          </span>
        </>
      ),
    },
  ];

  return (
    <Drawer open={id !== null} onClose={onClose} title={reviews.data?.supplier.name ?? t('quality.supplier')} size="lg">
      {id !== null ? (
        <QueryState query={reviews}>
          {(loaded) => (
            <div className="bv-stack bv-stack--lg">
              <div className="quality-tiles">
                <KpiTile label={t('quality.average')} value={<Rating value={loaded.average} />} icon="star" />
                <KpiTile label={t('quality.suppliers.ratings')} value={formatNumber(loaded.count, lang)} hint={t(enumKey('supplier_kind', loaded.supplier.kind))} icon="supplier" tone="supplier" />
              </div>
              <Card padding="none" footer={loaded.total > REVIEWS_PAGE ? <Pagination total={loaded.total} limit={REVIEWS_PAGE} offset={offset} onChange={setOffset} /> : undefined}>
                <Table
                  caption={t('quality.suppliers.history')}
                  columns={columns}
                  rows={loaded.items}
                  rowKey={(review) => review.id}
                  dense
                  loading={reviews.isFetching}
                  empty={t('quality.suppliers.no_review')}
                />
              </Card>
              {onRate ? (
                <div className="bv-row bv-row--end">
                  <Button variant="primary" icon="star" onClick={() => onRate({ id: loaded.supplier.id, name: loaded.supplier.name })}>
                    {t('quality.suppliers.rate_this')}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </QueryState>
      ) : null}
    </Drawer>
  );
}
