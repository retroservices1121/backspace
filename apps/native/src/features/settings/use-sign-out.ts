import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { useAuthGate } from '@/auth/auth-gate';

/**
 * Sign out of this device: the gate revokes the server session (POST /auth/logout), clears the stored
 * tokens and the query cache. Asks for confirmation first, as on the profile screen.
 */
export function useSignOut() {
  const gate = useAuthGate();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signOut = useCallback(async () => {
    setSigningOut(true); setError(null);
    try {
      await gate.signOut();
      router.replace('/sign-in');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign out.');
    } finally { setSigningOut(false); }
  }, [gate]);

  const confirmSignOut = useCallback(() => {
    Alert.alert('Sign out?', 'You will need to sign in again to use Backspace.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => { void signOut(); } },
    ]);
  }, [signOut]);

  return { signingOut, error, confirmSignOut };
}
