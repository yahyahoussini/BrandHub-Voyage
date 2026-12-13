// A list's search, filters and page live in the address, so "back" from a record returns to the same list
// and a filtered list can be bookmarked or sent to a colleague.
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export const PAGE_SIZES = [25, 50, 100] as const;
const DEFAULT_LIMIT = 25;

export interface ListUrl<K extends string> {
  /** Each filter's text; '' when absent. */
  values: Record<K, string>;
  limit: number;
  offset: number;
  /** Changes filters and goes back to the first page. `''` or `null` removes one. */
  set: (patch: Partial<Record<K, string | null>>) => void;
  setOffset: (offset: number) => void;
  setLimit: (limit: number) => void;
  /** Removes every filter of the list. */
  reset: () => void;
  /** How many of the given filters are set. */
  count: (keys: readonly K[]) => number;
}

/** `keys`: the filters of the list, as a constant declared outside the component (its identity must not change between renders). */
export function useListUrl<K extends string>(keys: readonly K[]): ListUrl<K> {
  const [params, setParams] = useSearchParams();

  const values = useMemo(() => {
    const out = {} as Record<K, string>;
    for (const key of keys) out[key] = params.get(key) ?? '';
    return out;
  }, [params, keys]);

  const asked = Number(params.get('limit'));
  const limit = (PAGE_SIZES as readonly number[]).includes(asked) ? asked : DEFAULT_LIMIT;
  const rawOffset = Number(params.get('offset'));
  const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;

  const change = useCallback(
    (apply: (next: URLSearchParams) => void) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          apply(next);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const set = useCallback(
    (patch: Partial<Record<K, string | null>>) =>
      change((next) => {
        for (const [key, value] of Object.entries(patch) as Array<[K, string | null | undefined]>) {
          if (value === null || value === undefined || value === '') next.delete(key);
          else next.set(key, value);
        }
        next.delete('offset');
      }),
    [change],
  );

  const setOffset = useCallback((value: number) => change((next) => (value > 0 ? next.set('offset', String(value)) : next.delete('offset'))), [change]);

  const setLimit = useCallback(
    (value: number) =>
      change((next) => {
        if (value === DEFAULT_LIMIT) next.delete('limit');
        else next.set('limit', String(value));
        next.delete('offset');
      }),
    [change],
  );

  const reset = useCallback(
    () =>
      change((next) => {
        for (const key of keys) next.delete(key);
        next.delete('offset');
      }),
    [change, keys],
  );

  const count = useCallback((which: readonly K[]) => which.filter((key) => values[key] !== '').length, [values]);

  return { values, limit, offset, set, setOffset, setLimit, reset, count };
}
