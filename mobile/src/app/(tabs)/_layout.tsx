import { useSegments } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { View } from 'react-native';

import { QuickActions } from '@/features/quick/QuickActions';
import { Tour } from '@/features/tour/Tour';
import { useRacing } from '@/store/racing';
import { useTourOpen } from '@/store/tourPref';

import { useTranslation } from '@/i18n';
import { TabBar } from '@/ui/TabBar';
import { useTheme } from '@/ui/theme';

/** The six tabs, under the app's own bar (ui/TabBar). Labels follow the language. */
export default function TabsLayout() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const segments = useSegments() as string[];
  // The coach's message box sits right above the tab bar, where the floating "+" would cover its send button.
  const onCoach = segments.includes('coach');
  // The same for the buttons of a race on the clock.
  const racing = useRacing() && segments.includes('hyrox');
  // While the tour is pointing at one button, the floating "+" would be a second thing to tap.
  const touring = useTourOpen();

  return (
    <View style={{ flex: 1 }}>
      <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}>
        <Tabs.Screen name="index" options={{ title: t('nav.home') }} />
        <Tabs.Screen name="workouts" options={{ title: t('nav.workouts') }} />
        <Tabs.Screen name="analyze" options={{ title: t('nav.analyze') }} />
        <Tabs.Screen name="nutrition" options={{ title: t('nav.nutrition') }} />
        <Tabs.Screen name="hyrox" options={{ title: t('nav.hyrox') }} />
        <Tabs.Screen name="coach" options={{ title: t('nav.coach') }} />
      </Tabs>
      {onCoach || racing || touring ? null : <QuickActions />}
      <Tour />
    </View>
  );
}
