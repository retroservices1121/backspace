import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cacheSession, isCacheSession } from '@/lib/api/cache-session';
import { communityKeys, queryKeys } from '@/lib/api/query-keys';

export function useAdminWrite(uuid: string) {
  const client = useQueryClient();
  const session = cacheSession();
  const checkSession = () => {
    if (!isCacheSession(session)) throw new Error('Session changed.');
  };
  return useMutation({
    mutationFn: async (write: (check: () => void) => Promise<unknown>) => {
      checkSession();
      await write(checkSession);
      checkSession();
    },
    // Images may already be saved when a later operation fails.
    onSettled: async () => {
      if (!isCacheSession(session)) return;
      await Promise.all([communityKeys.mine, communityKeys.trending, communityKeys.preview(uuid), queryKeys.me]
        .map(queryKey => client.invalidateQueries({ queryKey })));
    },
  });
}
