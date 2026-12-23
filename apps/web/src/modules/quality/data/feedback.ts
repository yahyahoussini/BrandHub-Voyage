// What travellers said after the trip: their answers, a departure's summary, and the reviews they agreed to publish.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ListResult } from '../../../core/api';
import { QUALITY, qualityChanged } from './common';

export interface Feedback {
  id: string;
  booking_id: string | null;
  departure_id: string | null;
  person_id: string | null;
  rating_overall: number;
  rating_hotel: number | null;
  rating_transport: number | null;
  rating_guide: number | null;
  rating_organisation: number | null;
  comment: string | null;
  would_recommend: boolean | null;
  consent_publish: boolean;
  display_name: string | null;
  submitted_at: string;
  booking_ref: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  first_name: string | null;
  last_name: string | null;
  review_id: string | null;
  review_status: ReviewStatus | null;
}

/** '' for "any"; `would_recommend` 'true' / 'false'. */
export interface FeedbackFilters {
  q: string;
  rating_max: '' | '1' | '2' | '3' | '4';
  would_recommend: '' | 'true' | 'false';
  from: string;
  to: string;
  departure_id: string;
  limit: number;
  offset: number;
}

export function useFeedback(filters: FeedbackFilters, enabled = true) {
  return useQuery({
    queryKey: [QUALITY, 'feedback', filters],
    queryFn: ({ signal }) => api.get<ListResult<Feedback>>('/feedback', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export interface FeedbackSummary {
  departure_id: string;
  departure_code: string;
  departure_title: string;
  departure_title_ar?: string | null;
  count: number;
  averages: { overall: number | null; hotel: number | null; transport: number | null; guide: number | null; organisation: number | null };
  rating_distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  recommend_answers: number;
  recommend_yes: number;
  recommend_rate_bp: number | null;
  invitations: number;
  responses: number;
  response_rate_bp: number | null;
}

const toNumber = (value: number | string | null): number | null => (value === null ? null : Number(value));

export function useFeedbackSummary(departureId: string) {
  return useQuery({
    queryKey: [QUALITY, 'feedback-summary', departureId],
    queryFn: async ({ signal }): Promise<FeedbackSummary> => {
      const summary = await api.get<FeedbackSummary>(`/departures/${departureId}/feedback-summary`, { signal });
      const averages = summary.averages;
      return {
        ...summary,
        averages: {
          overall: toNumber(averages.overall),
          hotel: toNumber(averages.hotel),
          transport: toNumber(averages.transport),
          guide: toNumber(averages.guide),
          organisation: toNumber(averages.organisation),
        },
      };
    },
    enabled: departureId !== '',
  });
}

export const REVIEW_STATUSES = ['pending', 'published', 'hidden'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface Review {
  id: string;
  feedback_id: string;
  display_name: string;
  body: string;
  rating: number;
  trip_label: string | null;
  status: ReviewStatus;
  published_at: string | null;
  moderated_by: string | null;
  moderated_by_name: string | null;
  agency_reply: string | null;
  created_at: string;
  updated_at: string;
  rating_overall: number;
  comment: string | null;
  would_recommend: boolean | null;
  consent_publish: boolean;
  submitted_at: string;
  booking_id: string | null;
  departure_id: string | null;
  booking_ref: string | null;
  departure_code: string | null;
}

export interface ReviewFilters {
  q: string;
  status: ReviewStatus | '';
  limit: number;
  offset: number;
}

export function useReviews(filters: ReviewFilters) {
  return useQuery({
    queryKey: [QUALITY, 'reviews', filters],
    queryFn: ({ signal }) => api.get<ListResult<Review>>('/reviews', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

/**
 * One review, for the drawer. Opened from the list, its line is shown at once while the server's answer comes;
 * opened from a link (a to-do line, an answer's drawer), only the id is known.
 */
export function useReview(id: string | null, known?: Review | null) {
  return useQuery({
    queryKey: [QUALITY, 'review', id],
    queryFn: ({ signal }) => api.get<Review>(`/reviews/${id}`, { signal }),
    enabled: id !== null,
    placeholderData: known && known.id === id ? known : undefined,
  });
}

export function useModerateReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to }: { id: string; to: 'publish' | 'hide' }) => api.post<Review>(`/reviews/${id}/${to}`, {}),
    onSuccess: () => qualityChanged(queryClient),
  });
}

export function useReplyToReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reply }: { id: string; reply: string | null }) => api.post<Review>(`/reviews/${id}/reply`, { agency_reply: reply }),
    onSuccess: () => qualityChanged(queryClient),
  });
}
