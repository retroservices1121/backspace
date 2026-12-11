import { ApiError, claimAccount, getSelf } from '@backspace/api-client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/auth/session';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { resolveOnboardingProfile } from '@/lib/onboarding-core';

export function loadMe() {
  return resolveOnboardingProfile(() => getSelf(apiClient), () => claimAccount(apiClient));
}

/**
 * The signed-in user's Backspace profile from GET /user/self, after checking for a legacy account.
 * `data === null` means signed in, but no Backspace user row exists yet (needs onboarding). A row missing
 * the avatar, username, display name, date of birth or onboarded flag also needs onboarding (see `isOnboardingComplete`).
 */
export function useMe() {
  const session = useSession();
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: loadMe,
    enabled: session.ready && Boolean(session.user),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status > 0 && error.status < 500) && count < 2,
  });
}
