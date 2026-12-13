// One way to put a failure into words: the translated text of a known API code, else the server's own message.
import { useCallback } from 'react';
import { ApiError } from '../api/client';
import { useI18n, type Translate } from '../i18n/I18nProvider';

/**
 * The sentence to show for a failed request or a thrown error.
 * An ApiError whose code has a text under "error.<code>" (the kit's general codes, or a module's own
 * ruleViolation codes declared in its dictionary) is translated; otherwise the server's message is shown as it is.
 */
export function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    const key = `error.${error.code}`;
    const translated = t(key, typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, string | number>) : undefined);
    if (translated !== key) return translated;
    return error.message || t('common.error.unexpected');
  }
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return t('common.error.unexpected');
}

/** errorText bound to the current language: const say = useErrorText(); toast.error(say(error)). */
export function useErrorText(): (error: unknown) => string {
  const { t } = useI18n();
  return useCallback((error: unknown) => errorText(error, t), [t]);
}
