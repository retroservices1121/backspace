// Auth slice. Tracks the auth subject (User.authId), the verified sign-in
// email, and the current sign-in status, mirrored from lib/auth/client.ts
// by useAuthenticate. Components that need wallet data should call
// useWallet() directly — see @src/lib/wallet.
import { createSlice } from '@reduxjs/toolkit';

const NAMESPACE = 'auth';

export enum AuthStatus {
  Unknown,
  SignedIn,
  SignedOut,
}

type AuthState = {
  authId: string;
  email: string;
  status: AuthStatus;
};

const initialState: AuthState = {
  authId: null,
  email: null,
  status: AuthStatus.Unknown,
};

const authSlice = createSlice({
  name: NAMESPACE,
  initialState,
  reducers: {
    setAuthId: (state, { payload }) => { state.authId = payload; },
    setEmail: (state, { payload }) => { state.email = payload; },
    setStatus: (state, { payload }) => { state.status = payload; },
    // exclude auth status from the reset
    clearAuthSlice: (state) => ({ ...initialState, status: state.status }),
  },
  extraReducers: {},
});

export default authSlice.reducer;
export const {
  setAuthId,
  setEmail,
  setStatus,
  clearAuthSlice,
} = authSlice.actions;
