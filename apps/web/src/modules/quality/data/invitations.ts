// Feedback invitations: the one-time links the agency hands to travellers after a trip. A link exists in clear only
// in the answer that creates it: the list never shows it again.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ListResult } from '../../../core/api';
import { QUALITY, qualityChanged } from './common';

export const SENT_VIA = ['whatsapp', 'sms', 'email', 'printed', 'other'] as const;
export type SentVia = (typeof SENT_VIA)[number];
export const INVITATION_STATES = ['sent', 'used', 'expired'] as const;
export type InvitationState = (typeof INVITATION_STATES)[number];

export interface Invitation {
  id: string;
  booking_id: string;
  booking_traveller_id: string | null;
  person_id: string | null;
  sent_via: SentVia | null;
  sent_at: string | null;
  expires_at: string;
  used_at: string | null;
  created_at: string;
  state: InvitationState;
  booking_ref: string;
  departure_id?: string | null;
  departure_code?: string | null;
  trip_label: string | null;
  first_name: string | null;
  last_name: string | null;
}

/** '' for "any". */
export interface InvitationFilters {
  q: string;
  state: '' | InvitationState;
  departure_id: string;
  limit: number;
  offset: number;
}

export function useInvitations(filters: InvitationFilters) {
  return useQuery({
    queryKey: [QUALITY, 'invitations', filters],
    queryFn: ({ signal }) => api.get<ListResult<Invitation>>('/feedback-invitations', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** An invitation as the request that creates it answers: with its link, and the message prepared for the agent to send by hand. */
export interface IssuedInvitation extends Invitation {
  token: string;
  /** '/avis/<token>': the screen puts the application's own address in front. */
  link_path: string;
  /** `body` keeps `{link}` where the address goes. */
  message: { channel: 'whatsapp' | 'sms' | 'email' | 'other'; to_address: string; body: string };
}

/** The same Idempotency-Key sent twice: the invitation exists, its link is not answered a second time. */
export interface Replayed {
  ok: true;
}

export function isReplay(answer: IssuedInvitation | DepartureInvitations | Replayed): answer is Replayed {
  return !('token' in answer) && !('items' in answer);
}

export interface InviteTraveller {
  booking_id: string;
  booking_traveller_id: string | null;
  sent_via: SentVia | null;
}

export function useInviteTraveller() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: InviteTraveller & { key: string }) => api.post<IssuedInvitation | Replayed>('/feedback-invitations', body, { idempotencyKey: key }),
    onSuccess: () => qualityChanged(queryClient),
  });
}

export type SkipReason = 'no_traveller' | 'already_answered' | 'already_invited';

export interface DepartureInvitations {
  departure_id: string;
  items: IssuedInvitation[];
  total: number;
  skipped: { booking_id: string; booking_ref: string; reason: SkipReason }[];
}

export function useInviteDeparture() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ departureId, key, ...body }: { departureId: string; sent_via: SentVia | null; force: boolean; key: string }) =>
      api.post<DepartureInvitations | Replayed>(`/departures/${departureId}/feedback-invitations`, body, { idempotencyKey: key }),
    onSuccess: () => qualityChanged(queryClient),
  });
}
