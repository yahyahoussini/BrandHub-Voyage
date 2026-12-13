// After a write, anything on screen may be out of date: an agency's status changes its lists, the numbers of the
// first page, its periods and the journal. The back office is small and used by a few people, so every list is
// simply asked again (the ones on screen now, the others when they are next shown).
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';

export function useChanged(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    // The session's own queries (the authenticator key being linked) are not lists: they are left alone.
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
  }, [queryClient]);
}
