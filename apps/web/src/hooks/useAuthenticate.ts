// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Author(s): See Git History
//
// Syncs Backspace's own session (lib/auth/client.ts) into redux. Same
// redux-side surface as before — sets authId/email/status — so downstream
// code that reads from authSlice does not need to change.
//
// `authId` is the auth subject (AuthPrincipal id), which is exactly what
// User.authId holds: 'bs_<uuid>' for new accounts, or the identifier an
// older account already had.

import { useEffect } from 'react';
import { initSession, useSession } from '@src/lib/auth/client';
import { removeLegacyAuthCookie } from '@src/lib/cookies';
import { announcePresence, disconnectPresence } from '@src/lib/presence';
import { APP } from '@src/pages';
import { AuthStatus, clearAuthSlice, setAuthId, setEmail, setStatus } from '@src/store/authSlice';
import { RootState, useAppDispatch, useAppSelector } from '@src/store/store';
import { autoLogin, logout } from '@src/store/userSlice';
import { useRouter } from 'next/router';
import { isPublicMarketRoute, marketsOnboarding } from '@src/lib/markets/entry';

export default function useAuthentication() {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const authState = useAppSelector((state: RootState) => state.auth.status);
  const userState = useAppSelector((state: RootState) => state.user.state);
  const fetchAttempted = useAppSelector((state: RootState) => state.user.fetchAttempted);
  const bootstrapping = useAppSelector((state: RootState) => state.user.bootstrapping);

  const session = useSession();
  const principalId = session.principal?.id ?? null;
  const principalEmail = session.principal?.email ?? null;

  useEffect(() => { initSession(); removeLegacyAuthCookie(); }, []);

  // Handle redux sync as the session evolves
  useEffect(() => {
    if (!session.ready) {
      dispatch(setStatus(AuthStatus.Unknown));
      return;
    }
    if (principalId) {
      dispatch(setStatus(AuthStatus.SignedIn));
      dispatch(setAuthId(principalId));
      void announcePresence(principalId);
      // The access token is already in memory (the session restored or
      // signed in before principal was set), so /user/self is authenticated.
      dispatch(autoLogin(principalId));
    } else {
      dispatch(setStatus(AuthStatus.SignedOut));
      dispatch(clearAuthSlice());
      dispatch(logout('signed out'));
      disconnectPresence();
    }
  }, [session.ready, principalId]);

  useEffect(() => {
    if (principalEmail) dispatch(setEmail(principalEmail));
  }, [principalEmail, dispatch]);

  // Routing on auth state changes. Sends users without a finished
  // onboarding row to /auth/onboarding — covers two cases:
  //   1. User has a User row but UserState.onboarded is false (legacy).
  //   2. Brand-new sign-in with no User row at all (first-time signup).
  // Gate on fetchAttempted so we do not flicker-redirect during the
  // initial /user/self request.
  useEffect(() => {
    if (!router.isReady) return;
    if (authState === AuthStatus.SignedOut) {
      if (isPublicMarketRoute(router.pathname) || router.pathname.startsWith('/auth/')) return;
      router.push(APP.AUTH.LOGIN);
      return;
    }
    if (authState !== AuthStatus.SignedIn) return;
    if (isPublicMarketRoute(router.pathname)) return;
    if (!fetchAttempted || bootstrapping) return;
    if (userState?.onboarded === true) return;
    if (router.pathname.includes('logout')) {
      console.log('User manually logging out, skipping redirect to onboarding');
      return;
    }
    if (router.pathname === APP.AUTH.ONBOARDING) return;
    router.push(marketsOnboarding(router.pathname, router.query.next));
  }, [authState, userState?.onboarded, fetchAttempted, bootstrapping, router.isReady, router.pathname, router.query.next]);

  return authState;
}

