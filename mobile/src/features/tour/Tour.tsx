import { useEffect, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';

import { useTranslation, type TranslationKey } from '@/i18n';
import { finishTour, restoreTourPref, useTourOpen } from '@/store/tourPref';
import { Button, Card, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

type Step = { key: string; icon: keyof typeof icons | null };

/** The website's first-run tour: a welcome, then the three things used most. Skip leaves at any point; the last step says Done. */
const STEPS: readonly Step[] = [
  { key: 'welcome', icon: null },
  { key: 'workouts', icon: 'dumbbell' },
  { key: 'nutrition', icon: 'wheat' },
  { key: 'analyze', icon: 'video' },
];

export function Tour() {
  const open = useTourOpen();
  useEffect(() => {
    void restoreTourPref();
  }, []);
  // Mounted only while open, so every opening starts again at the first step.
  return open ? <TourCard /> : null;
}

function TourCard() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [index, setIndex] = useState(0);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;
  const title = t(`tour.${step.key}.title` as TranslationKey);
  const body = t(`tour.${step.key}.body` as TranslationKey);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => void finishTour()}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: space.lg }}>
        <Card style={{ padding: 26, gap: 14, borderRadius: 28 }}>
          <Text secondary style={{ fontSize: 12.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' }}>
            {t('tour.stepCount', { n: index + 1, total: STEPS.length })}
          </Text>
          {step.icon ? (
            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.blue.tint, alignItems: 'center', justifyContent: 'center' }}>
              <Icon inner={icons[step.icon]} color={colors.blue.fill} size={26} />
            </View>
          ) : null}
          <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '800', letterSpacing: -0.6 }}>
            {title}
          </Text>
          <Text secondary style={{ fontSize: 16, lineHeight: 23 }}>
            {body}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('tour.skip')} hitSlop={space.md} onPress={() => void finishTour()}>
              <Text secondary style={{ fontSize: 15, fontWeight: '700' }}>
                {t('tour.skip')}
              </Text>
            </Pressable>
            <Button title={last ? t('tour.finish') : t('tour.next')} onPress={() => (last ? void finishTour() : setIndex(index + 1))} />
          </View>
        </Card>
      </View>
    </Modal>
  );
}
