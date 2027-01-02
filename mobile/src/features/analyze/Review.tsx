import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import type { PickedVideo } from '@/api/analyze';
import { UpgradeLink } from '@/features/membership/ProLock';
import { useTranslation } from '@/i18n';
import { Card, ErrorText, Text } from '@/ui/components';
import { ExerciseIcon } from '@/ui/pictures';
import { useTheme } from '@/ui/theme';
import { gradients, radius } from '@/ui/tokens';

import { Player } from './ClipPlayer';

/**
 * The website's review view: the set playing on a loop with "Retake" over it, the exercise, and the go button, all on one card.
 * A file the phone can't play shows its name in the black box instead; it can still be sent.
 */
export function Review({ video, exercise, error, upgrade, onRetake, onPick, onClear, onSubmit }: { video: PickedVideo; exercise: string | null; error: string | null; upgrade?: boolean; onRetake: () => void; onPick: () => void; onClear: () => void; onSubmit: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const [failed, setFailed] = useState<string | null>(null);
  const broke = useCallback(() => setFailed(video.uri), [video]);
  // Leaves room for the exercise and the button under it, as the website does.
  const stage = Math.round(Math.max(height - 440, 220));

  return (
    <Card style={{ gap: 14 }}>
      <View testID="video-ready" style={{ height: stage, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000000', justifyContent: 'center' }}>
        {failed === video.uri ? (
          <Text numberOfLines={1} style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', textAlign: 'center', paddingHorizontal: 16 }}>
            {video.name ?? video.uri.split('/').pop()}
          </Text>
        ) : (
          <Player key={video.uri} url={video.uri} label={t('app.analyze.clip')} onError={broke} controls={false} style={{ width: '100%', height: stage }} />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('analyze.retake')}
          onPress={onRetake}
          style={({ pressed }) => ({ position: 'absolute', top: 10, left: 10, minHeight: 44, paddingHorizontal: 16, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)', opacity: pressed ? 0.7 : 1 })}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#ffffff' }}>{t('analyze.retake')}</Text>
        </Pressable>
      </View>

      {exercise ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: colors.sidebarActive, borderWidth: 1, borderColor: colors.border }}>
          <ExerciseIcon name={exercise} size={28} radius={8} tile="transparent" />
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, fontWeight: '600' }}>
            {exercise}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`${exercise}, ${t('analyze.changeExercise')}`} onPress={onPick} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 2 }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: colors.ink.blue }}>{t('analyze.changeExercise')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t('analyze.clearExercise')} onPress={onClear} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Text secondary style={{ fontSize: 18 }}>
              ×
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('analyze.chooseExercise')}
          onPress={onPick}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 16, backgroundColor: colors.blue.tint, opacity: pressed ? 0.7 : 1 })}>
          <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.blue.fill, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 17, lineHeight: 20, color: '#ffffff' }}>+</Text>
          </View>
          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.ink.blue }}>{t('analyze.chooseExercise')}</Text>
        </Pressable>
      )}

      <ErrorText>{error}</ErrorText>
      {upgrade ? <UpgradeLink /> : null}

      <Pressable accessibilityRole="button" accessibilityLabel={t('analyze.submit')} accessibilityState={{ disabled: !exercise }} disabled={!exercise} onPress={onSubmit} style={({ pressed }) => ({ opacity: !exercise ? 0.5 : pressed ? 0.85 : 1 })}>
        <LinearGradient {...gradients.cta} style={{ paddingVertical: 14, borderRadius: radius.pill, alignItems: 'center' }}>
          <Text style={{ fontSize: 14, fontWeight: '700', color: '#ffffff' }}>{t('analyze.submit')}</Text>
        </LinearGradient>
      </Pressable>
    </Card>
  );
}
