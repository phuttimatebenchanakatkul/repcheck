import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { useEffect } from 'react';

import { AuthProvider, useAuth } from '@/auth/AuthProvider';
import { DataProvider } from '@/data/DataProvider';
import { useTranslation } from '@/i18n';
import { restoreLanguage } from '@/i18n/storage';
import { CACHE_MAX_AGE_MS, persister, queryClient } from '@/store';
import { RemindersScheduler } from '@/features/settings/RemindersScheduler';
import { SettingsApplier } from '@/features/settings/SettingsApplier';
import { MembershipSync } from '@/features/membership/MembershipSync';
import { SyncManager } from '@/store/SyncManager';
import { interFonts } from '@/ui/fonts';
import { useTheme } from '@/ui/theme';

void SplashScreen.preventAutoHideAsync();

/**
 * The gate. Which group of screens exists depends on who is signed in, and expo-router's Stack.Protected removes the
 * others entirely: a signed-out person cannot be sent to a tab by a stale link or a back swipe, and a signed-in one
 * cannot land on the sign-in screen.
 */
function Gate() {
  const { state } = useAuth();
  const status = state.status;
  const { t } = useTranslation();
  const { colors } = useTheme();
  // The website's face, Inter. If it cannot load the app carries on in the system face rather than never opening.
  const [fontsLoaded, fontError] = useFonts(interFonts);
  const fontsSettled = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (status !== 'loading' && fontsSettled) void SplashScreen.hideAsync();
  }, [status, fontsSettled]);

  if (status === 'loading' || !fontsSettled) return null; // the splash screen is still up

  const needsSetup = status === 'setting-up' || status === 'needs-name' || status === 'error';
  return (
    <>
    {status === 'ready' ? <SettingsApplier /> : null}
    {status === 'ready' ? <RemindersScheduler /> : null}
    {status === 'ready' ? <MembershipSync /> : null}
    <Stack screenOptions={{ headerShown: false, headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false, headerStyle: { backgroundColor: colors.bg }, headerTitleStyle: { fontFamily: 'Inter_800ExtraBold', fontSize: 17, color: colors.text }, headerTintColor: colors.link }}>
      <Stack.Screen name="legal/[page]" />
      <Stack.Protected guard={status === 'signed-out'}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={status === 'signed-out' || status === 'recovering'}>
        <Stack.Screen name="reset-password" />
      </Stack.Protected>
      <Stack.Protected guard={needsSetup}>
        <Stack.Screen name="setup" />
      </Stack.Protected>
      <Stack.Protected guard={status === 'ready'}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="streaks" options={{ headerShown: true, title: t('streaks.calendarTitle') }} />
        <Stack.Screen name="weight" options={{ headerShown: true, title: t('app.weight.title') }} />
        <Stack.Screen name="logging-history" options={{ headerShown: true, title: t('weight.loggingHistoryTitle') }} />
        <Stack.Screen name="full-stats" options={{ headerShown: true, title: t('home.macros.fullStats') }} />
        {/* Full screen with its own back button over the clip, as on the website. */}
        <Stack.Screen name="analysis" options={{ headerShown: false, title: t('app.analyze.resultTitle') }} />
        <Stack.Screen name="coaching-wizard" options={{ headerShown: true, title: t('coaching.title') }} />
        <Stack.Screen name="settings" options={{ headerShown: true, title: t('nav.settings') }} />
        <Stack.Screen name="pro" options={{ headerShown: true, title: t('app.pro.title') }} />
        <Stack.Screen name="hyrox" options={{ headerShown: true, title: t('nav.hyrox') }} />
        <Stack.Screen name="challenges" options={{ headerShown: true, title: t('page.challenges.heading') }} />
        <Stack.Screen name="friends" options={{ headerShown: true, title: t('nav.friends') }} />
        <Stack.Screen name="checkin" options={{ headerShown: true, title: t('coaching.checkin.title') }} />
        <Stack.Screen name="workout-chat" options={{ headerShown: true, title: t('workoutChat.title') }} />
        <Stack.Screen name="analysis-chat" options={{ headerShown: true, title: t('analyzeChat.headerTitle') }} />
        <Stack.Screen name="analysis-history" options={{ headerShown: true, title: t('page.analyzeHistory.heading') }} />
      </Stack.Protected>
    </Stack>
    </>
  );
}

export default function RootLayout() {
  const { scheme, colors } = useTheme();

  useEffect(() => {
    void restoreLanguage();
  }, []);

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, background: colors.bg, card: colors.card, text: colors.text, border: colors.border, primary: colors.link },
  };

  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: CACHE_MAX_AGE_MS }}>
      <AuthProvider>
        <SyncManager />
        <DataProvider>
          <ThemeProvider value={navigationTheme}>
            <Gate />
          </ThemeProvider>
        </DataProvider>
      </AuthProvider>
    </PersistQueryClientProvider>
  );
}

