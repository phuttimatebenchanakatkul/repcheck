import { useSegments } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { View } from 'react-native';

import { QuickActions } from '@/features/quick/QuickActions';
import { Tour } from '@/features/tour/Tour';
import { useTourOpen } from '@/store/tourPref';

import { useTranslation } from '@/i18n';
import { useTheme } from '@/ui/theme';

/** The five tabs, as the system's own tab bar (a real UITabBar on iOS). Labels follow the language. */
export default function TabsLayout() {
  const { t } = useTranslation();
  const { scheme, colors } = useTheme();
  // The coach's message box sits right above the tab bar, where the floating "+" would cover its send button.
  const onCoach = (useSegments() as string[]).includes('coach');
  // While the tour is pointing at one button, the floating "+" would be a second thing to tap.
  const touring = useTourOpen();

  return (
    <View style={{ flex: 1 }}>
    {/* The bar is told which theme the app is in, so it is never a dark bar under a light screen. The selected tab is black on light and white on dark. */}
    <NativeTabs
      backgroundColor={colors.card}
      tintColor={colors.text}
      labelStyle={{ color: colors.textSecondary, selected: { color: colors.text } }}
      unstable_nativeProps={{ colorScheme: scheme }}
    >
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>{t('nav.home')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="workouts">
        <NativeTabs.Trigger.Label>{t('nav.workouts')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="dumbbell.fill" md="fitness_center" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="analyze">
        <NativeTabs.Trigger.Label>{t('nav.analyze')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="video.fill" md="videocam" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="nutrition">
        <NativeTabs.Trigger.Label>{t('nav.nutrition')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="fork.knife" md="restaurant" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="coach">
        <NativeTabs.Trigger.Label>{t('nav.coach')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="bubble.left.fill" md="chat" />
      </NativeTabs.Trigger>
    </NativeTabs>
    {onCoach || touring ? null : <QuickActions />}
    <Tour />
    </View>
  );
}
