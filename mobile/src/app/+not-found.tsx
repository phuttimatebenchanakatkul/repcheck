import { Redirect } from 'expo-router';

import { useAuth } from '@/auth/AuthProvider';

/**
 * An address that matches no screen the current person may see. The signed-out redirect to the sign-in group lands on
 * "/(auth)" on the web build, which names no screen; send people to the real one instead of a dead "Unmatched Route" page.
 */
export default function NotFound() {
  const { state } = useAuth();
  return <Redirect href={state.status === 'signed-out' ? '/sign-in' : '/'} />;
}
