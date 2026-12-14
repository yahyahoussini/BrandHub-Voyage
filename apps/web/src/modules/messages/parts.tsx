// Pieces the two message screens share: which messages a user may prepare, the control that opens WhatsApp, the
// fields of a meeting and the small texts drawn around a prepared message.
import type { ReactNode } from 'react';
import { WHATSAPP_BODY_MAX, WHATSAPP_KIND_PERMISSIONS, WHATSAPP_MESSAGE_KINDS, whatsappLink, type Locale, type WhatsappMessageKind } from '@voyage/shared';
import { Button, DateInput, Field, Icon, Input, cx, enumKey, formatDate, useErrorText, useToast, type Lang } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useRecordOpened, type LastOpened, type Meeting, type Prepared, type Recipient } from './data';

/** The messages this user may prepare: the same rule as the server (WHATSAPP_KIND_PERMISSIONS). */
export function useAllowedKinds(): WhatsappMessageKind[] {
  const { can } = useAuth();
  return WHATSAPP_MESSAGE_KINDS.filter((kind) => can(WHATSAPP_KIND_PERMISSIONS[kind]));
}

export function isKind(value: string | null): value is WhatsappMessageKind {
  return value !== null && (WHATSAPP_MESSAGE_KINDS as readonly string[]).includes(value);
}

export function isLocale(value: string | null): value is Locale {
  return value === 'fr' || value === 'ar' || value === 'en';
}

/** Phone numbers, file references and codes read left to right in every language. */
export function Ltr({ children }: { children: ReactNode }) {
  if (children === null || children === undefined || children === '') return <>—</>;
  return (
    <span dir="ltr" className="messages-ltr">
      {children}
    </span>
  );
}

/** The text of a message, drawn in its own language's direction whatever the screen's. */
export function MessageText({ body, locale, clamp }: { body: string; locale: Locale; clamp?: boolean }) {
  return (
    <p className={cx('messages-text', clamp && 'messages-text--clamp')} dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
      {body}
    </p>
  );
}

export function lastOpenedText(last: LastOpened, t: (key: string, vars?: Record<string, string | number>) => string, lang: Lang): string {
  const date = formatDate(last.at, lang, 'datetime');
  const line = last.user_name ? t('messages.last_opened', { date, user: last.user_name }) : t('messages.last_opened_nouser', { date });
  return last.count > 1 ? `${line} · ${t('messages.opened_times', { count: last.count })}` : line;
}

/** Why a text cannot be opened as it is, or null. */
export function bodyProblem(body: string, t: (key: string, vars?: Record<string, string | number>) => string): string | null {
  if (body.trim() === '') return t('messages.text.empty');
  if (body.trim().length > WHATSAPP_BODY_MAX) return t('messages.text.too_long', { max: WHATSAPP_BODY_MAX });
  return null;
}

export interface OpenWhatsappProps {
  kind: WhatsappMessageKind;
  locale: Locale;
  /** Who the message is about. */
  subject: Pick<Prepared, 'person_id' | 'booking_id' | 'name'>;
  recipient: Recipient | null;
  body: string;
  /** Already opened at least once: the control says "again". */
  again?: boolean;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary';
  /** Names the person in the control's accessible name: needed in a list, where every row has the same words. */
  named?: boolean;
}

/**
 * Opens WhatsApp with the text ready, for the agent to press Send there. It is a real link, so the browser opens it
 * without asking; the same press records the opening. Nothing is sent from here.
 */
export function OpenWhatsapp({ kind, locale, subject, recipient, body, again = false, size = 'md', variant = 'primary', named = false }: OpenWhatsappProps) {
  const { t } = useI18n();
  const toast = useToast();
  const textOf = useErrorText();
  const record = useRecordOpened();
  const text = body.trim();
  const label = again ? t('messages.open_again') : t('messages.open');
  const usable = recipient !== null && text !== '' && text.length <= WHATSAPP_BODY_MAX;

  if (!usable) {
    return (
      <Button variant={variant} size={size} icon="chat" disabled aria-label={named ? t('messages.open_for', { name: subject.name }) : undefined}>
        {label}
      </Button>
    );
  }

  return (
    <a
      className={cx('bv-btn', `bv-btn--${variant}`, `bv-btn--${size}`)}
      href={whatsappLink(recipient.digits, text)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={named ? t('messages.open_for', { name: subject.name }) : undefined}
      onClick={() => {
        record.mutate(
          { kind, locale, person_id: subject.person_id, booking_id: subject.booking_id, to: recipient.digits, body: text },
          {
            onSuccess: () => toast.success(t('messages.opened_toast', { name: subject.name })),
            onError: (error) => toast.warning(t('messages.record_failed', { reason: textOf(error) })),
          },
        );
      }}
    >
      <Icon name="chat" size={size === 'sm' ? 16 : 18} />
      <span className="bv-btn__label">{label}</span>
    </a>
  );
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What the server accepts as a meeting time; anything else is kept out of the request until it is complete. */
export function cleanMeeting(meeting: Meeting): Meeting {
  return {
    meeting_date: meeting.meeting_date || undefined,
    meeting_time: meeting.meeting_time && TIME.test(meeting.meeting_time) ? meeting.meeting_time : undefined,
    meeting_place: meeting.meeting_place?.trim() || undefined,
  };
}

/** Day, time and place of the preparation meeting: typed here, the system does not keep them yet. */
export function MeetingFields({ value, onChange }: { value: Meeting; onChange: (next: Meeting) => void }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('messages.field.meeting_date')}>
        <DateInput value={value.meeting_date ?? ''} onChange={(meeting_date) => onChange({ ...value, meeting_date })} />
      </Field>
      <Field label={t('messages.field.meeting_time')}>
        <Input type="time" value={value.meeting_time ?? ''} onValueChange={(meeting_time) => onChange({ ...value, meeting_time })} />
      </Field>
      <Field label={t('messages.field.meeting_place')} hint={t('messages.field.meeting_place_hint')}>
        <Input value={value.meeting_place ?? ''} onValueChange={(meeting_place) => onChange({ ...value, meeting_place })} maxLength={200} />
      </Field>
    </>
  );
}

/** The names of the values the system does not have, in the reader's language. */
export function missingNames(missing: string[], t: (key: string) => string): string {
  return missing.map((name) => t(enumKey('whatsapp_value', name))).join(', ');
}
