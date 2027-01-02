import { useEffect } from 'react';
import { AppState } from 'react-native';

import { forget, identify, storeSaysPro } from './store';
import { useMembership } from './useMembership';

/**
 * Present while someone is signed in: tells the store who is buying, and asks the server again when the app comes back to
 * the front (a subscription may have renewed, ended or been bought on another device since).
 */
export function MembershipSync() {
  const { userId, isFree, refetch, sync } = useMembership();

  useEffect(() => {
    if (!userId) return;
    void identify(userId).catch(() => undefined); // the membership screen tries again, and says if it cannot
    return () => void forget();
  }, [userId]);

  // The server says free but the store says paid: have the server check again.
  useEffect(() => {
    if (!userId || !isFree) return;
    void storeSaysPro(userId)
      .then((paid) => (paid ? sync() : null))
      .catch(() => undefined);
  }, [userId, isFree, sync]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => subscription.remove();
  }, [refetch]);

  return null;
}
