// The colour family of each status. A pill always carries its word too: colour is never the only sign.
import type { BookingStatus, LeadStatus } from '@voyage/shared';
import type { Tone } from '@voyage/ui';

export const LEAD_STATUS_TONE: Record<LeadStatus, Tone> = { new: 'info', contacted: 'neutral', quoted: 'warn', won: 'ok', lost: 'danger' };

export const BOOKING_STATUS_TONE: Record<BookingStatus, Tone> = { quote: 'neutral', option: 'warn', confirmed: 'ok', cancelled: 'danger', completed: 'info' };
