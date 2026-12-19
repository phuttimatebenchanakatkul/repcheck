import { usePathname, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTranslation, type TranslationKey } from '@/i18n';
import { advanceTour, finishTour, restoreTourPref, useTourArmed, useTourOpen, useTourSpot, useTourStep } from '@/store/tourPref';
import { Button, Card, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

import { TOUR_STEPS } from './steps';

/**
 * The first-run tour. A welcome, then three steps that each send the user to the right tab and ask them to do one real thing there:
 * open the workout log, open the food log, start a recording. The tour waits until they have; Skip moves straight on to the next
 * step (and its page) without waiting; "End tour" leaves altogether.
 */
export function Tour() {
  const open = useTourOpen();
  useEffect(() => {
    void restoreTourPref();
  }, []);
  // Mounted only while open, so every opening starts again at the first step.
  return open ? <OpenTour /> : null;
}

function OpenTour() {
  const step = useTourStep();
  return (
    <>
      <TourDirector />
      {step === 0 ? <WelcomeCard /> : <CoachCard />}
    </>
  );
}

/** Keeps the page in line with the step: opening a step, or Skip, takes the user to that step's tab at once. */
function TourDirector() {
  const router = useRouter();
  const pathname = usePathname();
  const step = useTourStep();
  const armed = useTourArmed();
  const route = TOUR_STEPS[step]?.route ?? null;
  useEffect(() => {
    // While the user is inside the sheet or camera the step opened, leave the page alone.
    if (route && !armed && pathname !== route) router.navigate(route);
  }, [route, armed, pathname, router]);
  return null;
}

function EndTour() {
  const { t } = useTranslation();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('app.tour.end')} hitSlop={space.md} onPress={() => void finishTour()}>
      <Text secondary style={{ fontSize: 14, fontWeight: '700' }}>
        {t('app.tour.end')}
      </Text>
    </Pressable>
  );
}

function StepHead({ index }: { index: number }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const icon = TOUR_STEPS[index].icon;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {icon ? (
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.blue.tint, alignItems: 'center', justifyContent: 'center' }}>
          <Icon inner={icons[icon]} color={colors.blue.fill} size={18} />
        </View>
      ) : null}
      <Text secondary style={{ fontSize: 12.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' }}>
        {t('tour.stepCount', { n: index + 1, total: TOUR_STEPS.length })}
      </Text>
    </View>
  );
}

function WelcomeCard() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => void finishTour()}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: space.lg }}>
        <Card style={{ padding: 26, gap: 14, borderRadius: 28 }}>
          <StepHead index={0} />
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.blue.tint, alignItems: 'center', justifyContent: 'center' }}>
            <Icon inner={icons.flame} color={colors.blue.fill} size={26} />
          </View>
          <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '800', letterSpacing: -0.6 }}>
            {t('tour.welcome.title')}
          </Text>
          <Text secondary style={{ fontSize: 16, lineHeight: 23 }}>
            {t('tour.welcome.body')}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm }}>
            <EndTour />
            <Button title={t('tour.next')} onPress={advanceTour} />
          </View>
        </Card>
      </View>
    </Modal>
  );
}

/** The step card: floats over the page on the half of the screen the highlighted control is NOT on, and never blocks a touch outside itself. */
function CoachCard() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const step = useTourStep();
  const armed = useTourArmed();
  const spot = useTourSpot();
  const key = TOUR_STEPS[step].key;
  // Out of the way while the sheet or camera it opened is up; it comes back for the next step.
  if (armed) return null;
  const spotInLowerHalf = spot ? spot.y + spot.height / 2 > height / 2 : false;
  const placement = spotInLowerHalf ? { top: insets.top + 8 } : { bottom: insets.bottom + 64 };

  return (
    <View testID="tour-card" pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, ...placement }}>
      <Card style={{ padding: 18, gap: 10, borderRadius: 24, borderWidth: 1.5, borderColor: colors.blue.fill }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <StepHead index={step} />
          <EndTour />
        </View>
        <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: '800', letterSpacing: -0.4 }}>
          {t(`tour.${key}.title` as TranslationKey)}
        </Text>
        <Text secondary style={{ fontSize: 15, lineHeight: 21 }}>
          {t(`tour.${key}.body` as TranslationKey)}
        </Text>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
          <Button tone="plain" title={t('tour.skip')} onPress={advanceTour} />
        </View>
      </Card>
    </View>
  );
}
