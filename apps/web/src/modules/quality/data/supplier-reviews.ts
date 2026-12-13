// How suppliers performed, in the agency's own ratings: a ranking, each supplier's ratings, a new rating.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupplierKind } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { QUALITY, qualityChanged } from './common';

export interface RankedSupplier {
  supplier_id: string;
  name: string;
  kind: SupplierKind;
  city: string | null;
  country: string | null;
  is_active: boolean;
  average: number;
  count: number;
  last_review_at: string;
}

/** Averages come from a numeric column: read as numbers whatever the driver gives. */
const toNumber = (value: number | string | null): number | null => (value === null ? null : Number(value));

export function useSupplierRanking(kind: SupplierKind | '') {
  return useQuery({
    queryKey: [QUALITY, 'supplier-ranking', kind],
    queryFn: ({ signal }): Promise<ListResult<RankedSupplier>> =>
      api
        .get<ListResult<RankedSupplier>>('/supplier-reviews/ranking', { query: { kind: kind === '' ? undefined : kind }, signal })
        .then((list) => ({ ...list, items: list.items.map((item) => ({ ...item, average: toNumber(item.average) ?? 0 })) })),
    placeholderData: keepPreviousData,
  });
}

export interface SupplierReview {
  id: string;
  supplier_id: string;
  departure_id: string | null;
  departure_code: string | null;
  departure_title: string | null;
  rating: number;
  comment: string | null;
  user_id: string | null;
  user_name: string | null;
  at: string;
}

export interface SupplierReviews {
  supplier: { id: string; name: string; kind: SupplierKind };
  average: number | null;
  count: number;
  items: SupplierReview[];
  total: number;
}

export function useSupplierReviews(supplierId: string | null, page: { limit: number; offset: number }) {
  return useQuery({
    queryKey: [QUALITY, 'supplier-reviews', supplierId, page],
    queryFn: ({ signal }): Promise<SupplierReviews> =>
      api.get<SupplierReviews>(`/suppliers/${supplierId}/reviews`, { query: { ...page }, signal }).then((answer) => ({ ...answer, average: toNumber(answer.average) })),
    enabled: supplierId !== null,
    placeholderData: keepPreviousData,
  });
}

export interface SupplierReviewInput {
  supplier_id: string;
  rating: number;
  departure_id?: string;
  comment?: string;
}

export function useRateSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: SupplierReviewInput; idempotencyKey: string }) => api.post<SupplierReview>('/supplier-reviews', input, { idempotencyKey }),
    onSuccess: () => qualityChanged(queryClient),
  });
}
