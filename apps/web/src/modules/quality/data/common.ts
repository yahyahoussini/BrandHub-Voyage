// What every request of the module shares: the query-key root, what a write makes stale, and the records other
// modules own that the quality forms pick from (suppliers, departures, files and their travellers, users).
import type { QueryClient } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, DepartureStatus, SupplierKind } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';

/** Every query key of the module starts with this (the module id). */
export const QUALITY = 'quality';

/** Something changed in quality: its lists, and the dashboard and to-do list that count incidents and low ratings. */
export function qualityChanged(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [QUALITY] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  ]);
}

export interface SupplierChoice {
  id: string;
  name: string;
  kind?: SupplierKind;
  city?: string | null;
  is_active?: boolean;
}

export function loadSuppliers(q: string, signal: AbortSignal): Promise<SupplierChoice[]> {
  return api.get<ListResult<SupplierChoice>>('/suppliers', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

export interface DepartureChoice {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  status: DepartureStatus;
  departs_on: string;
  returns_on: string | null;
}

export function loadDepartures(q: string, signal: AbortSignal): Promise<DepartureChoice[]> {
  return api.get<ListResult<DepartureChoice>>('/departures', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

/** The departure behind an id kept in the address, so a filter can show its code. */
export function useDepartureName(id: string) {
  return useQuery({
    queryKey: [QUALITY, 'departure', id],
    queryFn: ({ signal }) => api.get<DepartureChoice>(`/departures/${id}`, { signal }),
    enabled: id !== '',
    staleTime: 60_000,
  });
}

export interface BookingChoice {
  id: string;
  ref: string;
  kind: BookingKind;
  status: BookingStatus;
  customer_name: string | null;
  departure_code: string | null;
}

export function loadBookings(q: string, signal: AbortSignal): Promise<BookingChoice[]> {
  return api.get<ListResult<BookingChoice>>('/bookings', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

/** A traveller of a file, as GET /bookings/:id lists them. */
export interface BookingTraveller {
  id: string;
  status: string;
  is_lead: boolean;
  person: { id: string; first_name: string | null; last_name: string | null };
}

/** The travellers of a file, for the "traveller concerned" of an incident. */
export function useBookingTravellers(bookingId: string | null) {
  return useQuery({
    queryKey: [QUALITY, 'booking-travellers', bookingId],
    queryFn: ({ signal }) => api.get<{ id: string; travellers: BookingTraveller[] }>(`/bookings/${bookingId}`, { signal }).then((booking) => booking.travellers),
    enabled: bookingId !== null,
    staleTime: 30_000,
  });
}

export interface UserChoice {
  id: string;
  full_name: string;
  is_active: boolean;
}

/** Every active user, by name: whom an incident may be handed to. */
export function useUserDirectory() {
  return useQuery({
    queryKey: [QUALITY, 'users'],
    queryFn: ({ signal }) => api.get<ListResult<UserChoice>>('/users/directory', { signal }).then((list) => list.items),
    staleTime: 5 * 60_000,
  });
}
