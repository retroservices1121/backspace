// Google Sign-In (@react-native-google-signin/google-signin, original API).
//
// Public env (inlined at build time):
//   EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID   web client ID; tokens get this `aud`
//   EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID   iOS client ID
//   EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME  reversed iOS client ID; app.config.ts
//                                      registers it via the config plugin
// The Google button is hidden unless these are set for the platform.

import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';
import { Platform } from 'react-native';

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const iosUrlScheme = process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME;

export const googleConfigured = Platform.OS === 'ios'
  ? Boolean(webClientId && iosClientId && iosUrlScheme)
  : Platform.OS === 'android' ? Boolean(webClientId) : false;

let configured = false;
function ensureConfigured() {
  if (configured) return;
  GoogleSignin.configure({ webClientId, iosClientId, scopes: ['email', 'profile'] });
  configured = true;
}

/** Google ID token, or null when the person cancelled. */
export async function signInWithGoogleNative(): Promise<string | null> {
  if (!googleConfigured) throw new Error('Google sign-in is not available in this build.');
  ensureConfigured();
  try {
    if (Platform.OS === 'android') await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) return null;
    if (!response.data.idToken) throw new Error('Google did not return a sign-in token.');
    return response.data.idToken;
  } catch (error) {
    if (isErrorWithCode(error) && (error.code === statusCodes.SIGN_IN_CANCELLED || error.code === statusCodes.IN_PROGRESS)) return null;
    throw error;
  }
}

/** Clears Google's cached account so the next sign-in can pick a different one. */
export async function signOutGoogle(): Promise<void> {
  if (!googleConfigured || !configured) return;
  await GoogleSignin.signOut().catch(() => undefined);
}
