import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { getApi } from '@/api';
import { useAuth } from '@/auth/AuthProvider';

export const membershipKey = (userId: string) => ['membership', userId] as const;

/**
 * Whether this account is Pro, as the server says. `isPro` and `isFree` are BOTH false until it has said (or when it cannot
 * be reached and there is no saved answer): the app locks a feature only when it knows the account is free, and the server
 * refuses what it must either way.
 */
export function useMembership() {
  const { state } = useAuth();
  const userId = state.status === 'ready' ? state.profile.id : null;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: membershipKey(userId ?? 'signed-out'),
    queryFn: () => getApi().membership(),
    enabled: userId !== null,
    staleTime: 60_000,
  });

  /** After a purchase or a restore: the server checks with the store, and every screen hears the answer. */
  const sync = useCallback(async () => {
    const membership = await getApi().syncMembership();
    client.setQueryData(membershipKey(userId ?? 'signed-out'), membership);
    return membership;
  }, [client, userId]);

  return {
    userId,
    membership: query.data ?? null,
    isPro: query.data?.pro === true,
    isFree: query.data?.pro === false,
    refetch: query.refetch,
    sync,
  };
}
