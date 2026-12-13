// Failures in words. The kit turns a refusal code into the sentence declared under "error.<code>" and fills its
// {placeholders} from the error's details; days arrive as 'YYYY-MM-DD' and are written the way the language writes dates.
import { useCallback } from 'react';
import { ApiError, errorText, formatDate, useI18n } from '@voyage/ui';

const DAY_DETAILS = ['starts_on', 'ends_on'] as const;

export function useSay(): (error: unknown) => string {
  const { t, lang } = useI18n();
  return useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && typeof error.details === 'object' && error.details !== null) {
        const shown: Record<string, unknown> = { ...(error.details as Record<string, unknown>) };
        for (const key of DAY_DETAILS) {
          const value = shown[key];
          if (typeof value === 'string') shown[key] = formatDate(value, lang);
        }
        return errorText(new ApiError(error.status, error.code, error.message, shown), t);
      }
      return errorText(error, t);
    },
    [t, lang],
  );
}

/** The field a 409 names ({ details: { field } }), when it names one. */
export function conflictField(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const field = (error.details as { field?: unknown } | null | undefined)?.field;
  return typeof field === 'string' ? field : null;
}
