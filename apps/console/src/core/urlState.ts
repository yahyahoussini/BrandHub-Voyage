// Filters of a list live in the address: a filtered list can be linked to (the overview's tiles do), survives a
// reload and comes back with the browser's Back button.
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export interface UrlState {
  /** The value of a filter; '' when it is not set. */
  get: (name: string) => string;
  /** Changes filters ('' or null removes one). Going to another page of results is `offset`; any other change starts again from the first page. */
  set: (patch: Record<string, string | null>) => void;
  /** Replaces everything in the address by these values (none: every filter is removed). */
  reset: (next?: Record<string, string>) => void;
  offset: number;
}

export function useUrlState(): UrlState {
  const [params, setParams] = useSearchParams();

  const set = useCallback(
    (patch: Record<string, string | null>) => {
      setParams(
        (before) => {
          const next = new URLSearchParams(before);
          if (!('offset' in patch)) next.delete('offset');
          for (const [name, value] of Object.entries(patch)) {
            if (value === null || value === '' || (name === 'offset' && value === '0')) next.delete(name);
            else next.set(name, value);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const reset = useCallback((next: Record<string, string> = {}) => setParams(new URLSearchParams(next), { replace: true }), [setParams]);

  return useMemo(() => {
    const offset = Number(params.get('offset'));
    return {
      get: (name: string) => params.get(name) ?? '',
      set,
      reset,
      offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
    };
  }, [params, set, reset]);
}

/** The value when it is one of the list, else ''. For a filter read from the address, which anybody can type. */
export function oneOf<T extends string>(list: readonly T[], value: string): T | '' {
  return (list as readonly string[]).includes(value) ? (value as T) : '';
}
