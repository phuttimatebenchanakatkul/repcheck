import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useStreak } from '@/data/hooks';
import { SafetySheet, type SafetyTarget } from '@/features/social/SafetySheet';
import { useSocialChanged } from '@/features/social/queries';
import { useTranslation } from '@/i18n';
import { DEFAULT_SCOPE, isPodium, othersOnBoard, repGap, type LeaderboardScope } from '@/logic/challenges';
import { localeFor } from '@/logic/units';
import { Button, Card, ErrorText, Screen, Text } from '@/ui/components';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';
import { Icon, icons } from '@/ui/Icon';
import { gradients, radius, space } from '@/ui/tokens';

import { ExerciseIcon } from './ExerciseIcon';
import { RecordSheet } from './RecordSheet';
import { useChallengeChanged, useLeaderboard, useTodaysChallenge } from './queries';

function Row({ rank, label, reps, meta, strong, me, onMore, moreLabel }: { rank: number; label: string; reps: number; meta: string; strong: boolean; me?: boolean; onMore?: () => void; moreLabel?: string }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <View
      testID={me ? 'my-standing' : `rank-${rank}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: me ? colors.blue.tint : undefined }}
    >
      <Text secondary={!me} style={{ minWidth: 44, fontSize: strong ? 20 : 16, fontWeight: '800' }}>
        #{rank}
      </Text>
      <View style={{ flex: 1 }}>
        <Text variant="rowTitle" numberOfLines={1}>
          {label}
        </Text>
        <Text variant="caption" secondary>
          {reps} {t('challenges.reps')}
        </Text>
      </View>
      <Text variant="label" secondary>
        {meta}
      </Text>
      {onMore ? (
        <Pressable accessibilityRole="button" accessibilityLabel={moreLabel} hitSlop={space.sm} onPress={onMore} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text variant="title" secondary>
            ⋮
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The daily challenge: today's exercise and a way to record an attempt, and the leaderboard (friends or everybody) with report / block on every other name. */
export default function ChallengesScreen() {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const now = new Date();
  const [scope, setScope] = useState<LeaderboardScope>(DEFAULT_SCOPE);
  const [recording, setRecording] = useState(false);
  const [safety, setSafety] = useState<SafetyTarget | null>(null);
  const today = useTodaysChallenge();
  const board = useLeaderboard(scope);
  const streak = useStreak(now);
  const challengeChanged = useChallengeChanged();
  const socialChanged = useSocialChanged();

  const exercise = today.data?.exercise;
  const attempted = !!today.data?.attempted;
  const others = board.data ? othersOnBoard(board.data) : [];
  const mine = board.data?.mine ?? null;

  return (
    <Screen>
      <OfflineBanner />
      <Card style={{ padding: 14, gap: 18, borderRadius: 20 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text secondary style={{ fontSize: 11.5, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase', flexShrink: 1 }}>
            {now.toLocaleDateString(localeFor(language), { weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
          <LinearGradient {...gradients.amber} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}>
            <Icon inner={icons.flame} solid color="#ffffff" size={14} />
            <Text testID="streak" style={{ fontSize: 13, fontWeight: '800', color: '#ffffff' }}>
              {t('home.streakCount', { n: streak.data.current })}
            </Text>
          </LinearGradient>
        </View>
        {today.isError ? (
          <>
            <ErrorText>{t('safety.genericError')}</ErrorText>
            <Button tone="plain" title={t('app.nutrition.retry')} onPress={() => void today.refetch()} />
          </>
        ) : exercise ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <ExerciseIcon exercise={exercise} />
              <Text style={{ flex: 1, fontSize: 19, fontWeight: '800', letterSpacing: -0.19 }} testID="exercise">
                {t(`challenges.${exercise}`)}
              </Text>
            </View>
            <Button height={44} labelSize={13} title={t(attempted ? 'challenges.alreadyAttemptedToday' : 'challenges.recordAttempt')} disabled={attempted} onPress={() => setRecording(true)} />
          </>
        ) : (
          <Text variant="body" secondary>
            {t('common.loading')}
          </Text>
        )}
      </Card>

      <Text style={{ fontSize: 15, fontWeight: '800', marginLeft: 4 }} accessibilityRole="header">
        {t('challenges.leaderboard')}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('challenges.leaderboard')} style={{ flexDirection: 'row', gap: 8, marginTop: -4 }}>
        {(['friends', 'global'] as const).map((value) => {
          const selected = scope === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => setScope(value)}
              style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: selected ? colors.blue.fill : colors.border, backgroundColor: selected ? colors.blue.fill : colors.bg }}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: selected ? '#ffffff' : colors.text }}>{t(`challenges.${value}`)}</Text>
            </Pressable>
          );
        })}
      </View>

      <Card style={{ padding: 18, gap: 8 }}>
        {board.isPending ? (
          <Text variant="body" secondary>
            {t('common.loading')}
          </Text>
        ) : board.isError ? (
          <>
            <ErrorText>{t('safety.genericError')}</ErrorText>
            <Button tone="plain" title={t('app.nutrition.retry')} onPress={() => void board.refetch()} />
          </>
        ) : (
          <>
            {mine ? <Row me strong rank={mine.rank} label={t('challenges.youLabel')} reps={mine.totalReps} meta={t('challenges.of', { n: board.data.total })} /> : null}
            {others.map((row) => (
              <Row
                key={row.userId}
                rank={row.rank}
                label={row.name}
                reps={row.totalReps}
                strong={isPodium(row.rank)}
                meta={gapText(repGap(row.totalReps, mine ? mine.totalReps : null), t('challenges.tied'))}
                moreLabel={`${t('safety.moreActions')}: ${row.name}`}
                onMore={() => setSafety({ id: row.userId, name: row.name })}
              />
            ))}
            {!mine && others.length === 0 ? (
              <View style={{ alignItems: 'center', gap: 4, paddingTop: 22, paddingBottom: 18 }}>
                <View accessibilityElementsHidden importantForAccessibility="no" style={{ alignItems: 'center', marginBottom: 14 }}>
                  <Text style={{ fontSize: 44, lineHeight: 50 }}>👻</Text>
                  <View style={{ marginTop: -8, minWidth: 58, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.textSecondary, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                    <Text secondary style={{ fontSize: 12, fontWeight: '800' }}>1</Text>
                  </View>
                </View>
                <Text style={{ fontSize: 15, fontWeight: '700' }}>{t('challenges.emptyTitle')}</Text>
                <Text secondary style={{ fontSize: 13 }}>
                  {t('challenges.emptySub')}
                </Text>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 4, paddingTop: 12 }}>
              <Text secondary testID="board-foot" style={{ fontSize: 11.5 }}>
                {board.data.total > board.data.rows.length ? t('challenges.showingTop', { n: board.data.rows.length, total: board.data.total }) : t('challenges.thatsEveryone')}
              </Text>
              {board.data.total > board.data.rows.length ? null : (
                <Pressable accessibilityRole="button" onPress={() => router.push('/friends')} hitSlop={12}>
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.blue.fill }}>{t('challenges.inviteFriends')}</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </Card>

      {exercise ? (
        <RecordSheet
          visible={recording}
          exercise={exercise}
          title={t('challenges.recordTitleFor', { exercise: t(`challenges.${exercise}`) })}
          onClose={() => setRecording(false)}
          onCounted={() => void challengeChanged()}
          onLimit={() => void challengeChanged()}
        />
      ) : null}
      <SafetySheet
        target={safety}
        onClose={() => setSafety(null)}
        onChanged={() => {
          void socialChanged();
          void challengeChanged();
        }}
      />
    </Screen>
  );
}

function gapText(gap: number | null, tied: string): string {
  if (gap === null) return '';
  if (gap === 0) return tied;
  return gap > 0 ? `+${gap}` : `${gap}`;
}
