// The requests of the two pages open to anyone: they only ever call the server's /public addresses, which need no
// session and answer nothing beyond what the page shows.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { Locale } from '@voyage/shared';
import { api } from '../../../core/api';

const PUBLIC = 'quality-public';

export type FormState = 'open' | 'used' | 'expired';

/** GET /public/feedback/:token: what the traveller is shown before answering. */
export interface FeedbackForm {
  state: FormState;
  expires_at: string;
  agency: { trade_name: string; default_locale: Locale };
  trip_label: string | null;
  first_name: string | null;
}

export function useFeedbackForm(token: string) {
  return useQuery({
    queryKey: [PUBLIC, 'feedback', token],
    queryFn: ({ signal }) => api.get<FeedbackForm>(`/public/feedback/${encodeURIComponent(token)}`, { signal }),
    enabled: token !== '',
    // The page is filled in slowly: nothing may reload it under the traveller's fingers.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

/** POST /public/feedback/:token. */
export interface FeedbackAnswer {
  rating_overall: number;
  rating_hotel: number | null;
  rating_transport: number | null;
  rating_guide: number | null;
  rating_organisation: number | null;
  comment: string | null;
  would_recommend: boolean | null;
  consent_publish: boolean;
  display_name: string | null;
}

export interface FeedbackSent {
  ok: true;
  state: 'used';
  review_status: 'pending' | null;
}

export function useSendFeedback(token: string) {
  return useMutation({
    mutationFn: (answer: FeedbackAnswer) => api.post<FeedbackSent>(`/public/feedback/${encodeURIComponent(token)}`, answer),
  });
}

/** One published review: only what the traveller chose to show. */
export interface PublicReview {
  id: string;
  display_name: string;
  rating: number;
  body: string;
  trip_label: string | null;
  agency_reply: string | null;
  /** 'YYYY-MM' of the answer: the exact day is never public. */
  month: string;
}

export interface PublicReviews {
  agency: { slug: string; trade_name: string };
  average: number | null;
  count: number;
  items: PublicReview[];
  total: number;
}

export const PUBLIC_REVIEWS_PAGE = 10;

export function usePublicReviews(slug: string, offset: number) {
  return useQuery({
    queryKey: [PUBLIC, 'reviews', slug, offset],
    queryFn: async ({ signal }): Promise<PublicReviews> => {
      const answer = await api.get<Omit<PublicReviews, 'average'> & { average: number | string | null }>(`/public/agencies/${encodeURIComponent(slug)}/reviews`, {
        query: { limit: PUBLIC_REVIEWS_PAGE, offset },
        signal,
      });
      // The database answers an average as text ("4.50").
      return { ...answer, average: answer.average === null ? null : Number(answer.average) };
    },
    enabled: slug !== '',
    placeholderData: keepPreviousData,
  });
}
