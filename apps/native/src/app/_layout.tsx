import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { appearanceMode, colors } from '@/constants/theme';
import { AuthGateProvider, useAuthGate } from '@/auth/auth-gate';
import { AuthProvider } from '@/auth/auth-provider';
import { GateWalletProvider } from '@/features/markets/gate-wallet';
import { ApiSessionBridge } from '@/lib/api/session-bridge';

const baseTheme = appearanceMode === 'light' ? DefaultTheme : DarkTheme;
const theme = { ...baseTheme, colors: { ...baseTheme.colors, primary: colors.brand2, background: colors.canvas, card: colors.canvas, text: colors.ink, border: colors.line, notification: colors.pink } };

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 2, refetchOnReconnect: true } } }));
  return <AuthProvider><ApiSessionBridge /><GateWalletProvider><QueryClientProvider client={queryClient}><AuthGateProvider><ThemeProvider value={theme}><RootStack /><StatusBar style={appearanceMode === 'light' ? 'dark' : 'light'} /></ThemeProvider></AuthGateProvider></QueryClientProvider></GateWalletProvider></AuthProvider>;
}

/**
 * One gate for every route. `index` is always reachable and listed first, so whenever a guard denies a
 * screen (cold start, deep link, back, or a guard flipping to false) Expo Router falls back to it, and
 * it either redirects to the right place or shows the loading/retry state. When a guard turns false,
 * Expo Router also drops that screen's history, so back cannot return to the tabs after sign-out or
 * skip past onboarding.
 */
function RootStack() {
  const { status } = useAuthGate();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas }, animation: 'slide_from_right' }}>
    <Stack.Screen name="index" options={{ animation: 'fade' }} />
    <Stack.Protected guard={status === 'signed-out'}>
      <Stack.Screen name="sign-in" options={{ animation: 'fade', gestureEnabled: false }} />
    </Stack.Protected>
    <Stack.Protected guard={status === 'needs-onboarding'}>
      <Stack.Screen name="onboarding" options={{ animation: 'fade', gestureEnabled: false }} />
    </Stack.Protected>
    <Stack.Protected guard={status === 'ready'}>
      <Stack.Screen name="messages/new" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="messages/[id]" />
      <Stack.Screen name="(tabs)" options={{ animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen name="post/[uuid]" />
      <Stack.Screen name="compose" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="bookmarks" />
      <Stack.Screen name="u/[username]" />
      <Stack.Screen name="market/[id]" />
      <Stack.Screen name="market/funding" />
      <Stack.Screen name="communities/create" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="community/[uuid]/index" />
      <Stack.Screen name="community/[uuid]/members" />
      <Stack.Screen name="community/[uuid]/settings" />
      <Stack.Screen name="community/[uuid]/channel/[channelUuid]" />
      <Stack.Screen name="user/[username]/index" />
      <Stack.Screen name="user/[username]/followers" />
      <Stack.Screen name="user/[username]/following" />
      <Stack.Screen name="search" options={{ animation: 'fade_from_bottom' }} />
      <Stack.Screen name="settings/profile" />
      <Stack.Screen name="settings/index" />
      <Stack.Screen name="settings/appearance" />
      <Stack.Screen name="settings/security" />
      <Stack.Screen name="settings/wallet" />
      <Stack.Screen name="settings/account" />
      <Stack.Screen name="settings/notifications" />
    </Stack.Protected>
  </Stack>;
}
