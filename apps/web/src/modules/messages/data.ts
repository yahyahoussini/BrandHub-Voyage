// The messages module's requests, typed from what apps/server/src/modules/messages answers.
// The agency's own wording is edited in the settings module (/settings/messages).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Locale, WhatsappMessageKind } from '@voyage/shared';
import { api, newIdempotencyKey } from '../../core/api';

const KEY = 'messages';

export interface Recipient {
  person_id: string;
  name: string;
  /** As the agency keeps it, with its "+". */
  number: string;
  /** What goes after wa.me/. */
  digits: string;
  /** false: the traveller has no usable number, the message goes to the customer of the file. */
  own: boolean;
}

export type NotApplicable = 'nothing_missing' | 'no_balance' | 'no_departure' | 'visa_not_ready';

export interface LastOpened {
  at: string;
  user_name: string | null;
  count: number;
}

export interface Prepared {
  person_id: string;
  name: string;
  booking_id: string;
  booking_ref: string;
  traveller_id: string | null;
  departure_id: string | null;
  trip_label: string | null;
  departs_on: string | null;
  recipient: Recipient | null;
  body: string;
  /** Names of the values the wording needs and the system does not have. */
  missing: string[];
  applies: boolean;
  reason: NotApplicable | null;
  last_opened: LastOpened | null;
}

export interface FileChoice {
  booking_id: string;
  booking_ref: string;
  trip_label: string | null;
  departs_on: string | null;
}

export interface PersonMessage {
  kind: WhatsappMessageKind;
  locale: Locale;
  person: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null };
  text: string;
  /** null: the person is on no open file this kind of message could be about. */
  message: Prepared | null;
  choices: FileChoice[];
}

export interface DepartureMessages {
  kind: WhatsappMessageKind;
  locale: Locale;
  departure: { id: string; code: string; title: string; title_ar: string | null; departs_on: string; returns_on: string; meeting_point: string | null };
  text: string;
  rows: Prepared[];
  counts: { total: number; concerned: number; without_number: number; opened: number };
}

export interface Meeting {
  meeting_date?: string;
  meeting_time?: string;
  meeting_place?: string;
}

export interface MessageQuery extends Meeting {
  kind: WhatsappMessageKind;
  /** Left out: the server takes the person's language, else the agency's. */
  locale?: Locale;
  booking_id?: string;
}

/** Only what is filled goes in the address: the server refuses an empty day. */
function clean(query: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) if (typeof value === 'string' && value.trim() !== '') out[key] = value.trim();
  return out;
}

export function usePersonMessage(personId: string | undefined, query: MessageQuery) {
  const params = clean({ ...query, person_id: personId });
  return useQuery({
    queryKey: [KEY, 'person', params],
    queryFn: ({ signal }) => api.get<PersonMessage>('/whatsapp-messages/prepare', { query: params, signal }),
    enabled: personId !== undefined,
    placeholderData: keepPreviousData,
  });
}

export function useDepartureMessages(departureId: string | undefined, query: MessageQuery) {
  const params = clean(query);
  return useQuery({
    queryKey: [KEY, 'departure', departureId, params],
    queryFn: ({ signal }) => api.get<DepartureMessages>(`/whatsapp-messages/departure/${departureId}`, { query: params, signal }),
    enabled: departureId !== undefined,
    placeholderData: keepPreviousData,
  });
}

export interface HistoryRow {
  id: string;
  kind: string;
  locale: Locale | null;
  to_address: string;
  body: string;
  status: string;
  created_at: string;
  user_name: string | null;
  booking_id: string | null;
  booking_ref: string | null;
  departure_id: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
}

export function usePersonMessages(personId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, 'history', personId],
    queryFn: ({ signal }) => api.get<{ rows: HistoryRow[]; total: number }>('/whatsapp-messages', { query: { person_id: personId, limit: 50 }, signal }),
    enabled: enabled && personId !== undefined,
  });
}

export interface OpenedInput {
  kind: WhatsappMessageKind;
  locale: Locale;
  person_id: string;
  booking_id: string;
  to: string;
  body: string;
}

/** Records that the agent opened WhatsApp with this text. Each press is its own opening: a new key every time. */
export function useRecordOpened() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: OpenedInput) => api.post<HistoryRow>('/whatsapp-messages', input, { idempotencyKey: newIdempotencyKey() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
