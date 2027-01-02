import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Easing, Pressable, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { useCoachingProfile, useGoals, useNutritionDay, useStreak } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { toIsoDate } from '@/logic/dates';
import { sumMacrosForDay } from '@/logic/macros';
import { localeFor } from '@/logic/units';
import { Button, Card, Screen, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { TopBar } from '@/ui/TopBar';
import { useTheme } from '@/ui/theme';
import { gradients } from '@/ui/tokens';

import { useAnalysisHistory } from '../analyze/queries';
import { InactivityBanner } from '../coaching/InactivityBanner';
import { useCheckinStatus } from '../coaching/useCheckin';
import { useMembership } from '../membership/useMembership';
import { DeletionBanner } from '../settings/DeletionBanner';

type Mode = 'consumed' | 'remaining';

/** Monday of the week containing `now`, then the seven ISO days from it (the website's Monday-first strip). */
function weekFromMonday(now: Date): string[] {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => toIsoDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
}

/** One bar's fill. It grows or shrinks to its new width (the website's `transition: width 0.4s ease`) instead of jumping there. */
function MacroBarFill({ testID, fill, color }: { testID: string; fill: number; color: string }) {
  const [width] = useState(() => new Animated.Value(fill));

  useEffect(() => {
    // Width is a layout property, so the native driver cannot run this one.
    const animation = Animated.timing(width, { toValue: fill, duration: 400, easing: Easing.bezier(0.25, 0.1, 0.25, 1), useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [width, fill]);

  return <Animated.View testID={testID} style={{ width: width.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }), height: '100%', backgroundColor: color }} />;
}

/**
 * Home, as the website's was: the greeting and account circle, the "Analyze a workout" hero (date, streak chip, this week's form scores,
 * the upload button), the last analysis, the check-in banner, and today's calories and macros with the Consumed/Remaining switch.
 */
export default function HomeScreen() {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const { state } = useAuth();
  const name = state.status === 'ready' ? state.profile.name : '';
  const locale = localeFor(language);

  const now = new Date();
  const today = toIsoDate(now);
  const streak = useStreak(now);
  const entries = useNutritionDay(today);
  const goals = useGoals();
  const coaching = useCoachingProfile();
  const checkin = useCheckinStatus(today);
  const { isFree } = useMembership();
  const history = useAnalysisHistory().data ?? [];
  const [mode, setMode] = useState<Mode>('remaining');

  const totals = sumMacrosForDay(entries.data);
  const eatenKcal = Math.round(totals.calories);
  const goalKcal = Math.round(goals.data.calories);
  const consumedMode = mode === 'consumed';

  // Each day's score is that day's newest analysis (the list is newest first).
  const scoreByDay = new Map<string, number | null>();
  for (const entry of history) {
    const ms = new Date(entry.created_at).getTime();
    if (!Number.isFinite(ms)) continue;
    const day = toIsoDate(new Date(ms));
    if (!scoreByDay.has(day)) scoreByDay.set(day, entry.overall_score);
  }
  const latest = history[0];
  const week = weekFromMonday(now);
  const letters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  const rows = [
    { key: 'calories', label: t('common.calories'), value: eatenKcal, goal: goalKcal, unit: '', color: colors.blue.fill },
    { key: 'protein', label: t('common.protein'), value: Math.round(totals.protein), goal: Math.round(goals.data.protein), unit: 'g', color: colors.red.fill },
    { key: 'fat', label: t('common.fat'), value: Math.round(totals.fat), goal: Math.round(goals.data.fat), unit: 'g', color: colors.amber.fill },
    { key: 'carbs', label: t('common.carbs'), value: Math.round(totals.carbs), goal: Math.round(goals.data.carbs), unit: 'g', color: colors.green.fill },
  ];
  const bigValue = consumedMode ? eatenKcal : Math.max(0, goalKcal - eatenKcal);
  const dateLabel = now.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <Screen>
      <TopBar title={t('home.greeting', { name })} />
      <OfflineBanner />
      <DeletionBanner />
      {/* No coaching profile yet (a new account, or one that never finished the questions): offer the targets. */}
      {!coaching.isLoading && !coaching.isError && coaching.data === null ? (
        <Card>
          <Text variant="rowTitle">{t('coaching.setup.lead')}</Text>
          <Text variant="body" secondary>
            {t('coaching.setup.body')}
          </Text>
          <Button title={t('coaching.setup.button')} onPress={() => router.push('/coaching-wizard')} />
        </Card>
      ) : null}
      <InactivityBanner />

      {/* The hero */}
      <Card style={{ borderRadius: 22, padding: 18, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text secondary style={{ fontSize: 11.5, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase', flexShrink: 1 }} numberOfLines={1}>
            {dateLabel}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => router.push('/streaks')}>
            {streak.data.current > 0 ? (
              <LinearGradient {...gradients.streak} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 }}>
                <Icon inner={icons.flame} solid color="#ffffff" size={14} />
                <Text testID="streak-count" style={{ fontSize: 12.5, fontWeight: '800', color: '#ffffff' }}>
                  {t('home.streakCount', { n: streak.data.current })}
                </Text>
              </LinearGradient>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.sidebarActive }}>
                <Icon inner={icons.flame} solid color={colors.textSecondary} size={14} />
                <Text testID="streak-count" secondary style={{ fontSize: 12.5, fontWeight: '800' }}>
                  {t('home.streakCount', { n: 0 })}
                </Text>
              </View>
            )}
          </Pressable>
        </View>

        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ fontSize: 23, fontWeight: '800', letterSpacing: -0.69 }}>
            {t('home.hero.analyzeTitle')}
          </Text>
          <Text secondary style={{ fontSize: 13.5, lineHeight: 16 }}>
            {t('home.hero.analyzeSub')}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {week.map((day, i) => {
            const isToday = day === today;
            const score = scoreByDay.get(day);
            return (
              <View key={day} style={{ alignItems: 'center', gap: 6 }}>
                <Text secondary style={{ fontSize: 10, fontWeight: '700' }}>
                  {letters[i]}
                </Text>
                <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.border, borderWidth: 2, borderColor: isToday ? colors.blue.fill : 'transparent' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: score === undefined || score === null ? colors.textSecondary : colors.text }}>
                    {score === undefined || score === null ? '—' : String(score)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>

        <Button title={t('home.hero.uploadCta')} onPress={() => router.navigate('/analyze')} height={43} labelSize={14} />
      </Card>

      {latest ? (
        <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text secondary style={{ fontSize: 11.5, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase' }}>
              {t('home.lastAnalysis.label')}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '800' }}>
              {latest.exercise_label}
            </Text>
            {latest.reps ? (
              <Text secondary style={{ fontSize: 12.5 }}>
                {t('home.lastAnalysis.reps', { n: latest.reps })}
              </Text>
            ) : null}
          </View>
          <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/analysis', params: { id: String(latest.id) } })} hitSlop={8}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.link }}>{t('home.lastAnalysis.details')}</Text>
          </Pressable>
        </Card>
      ) : null}

      {checkin.daysRemaining === 0 && !isFree ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/checkin')}>
          <LinearGradient {...gradients.amber} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 16 }}>
            <Icon inner='<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>' color="#ffffff" size={18} />
            <Text style={{ flex: 1, fontSize: 14, fontWeight: '800', color: '#ffffff' }}>{t('home.checkinReady')}</Text>
            <Icon inner={icons.arrowRight} color="#ffffff" size={16} stroke={2.5} />
          </LinearGradient>
        </Pressable>
      ) : null}

      <Text accessibilityRole="header" style={{ fontSize: 15, fontWeight: '800', marginTop: 4, marginLeft: 4 }}>
        {t('home.today')}
      </Text>

      {/* Calories & macros */}
      <Card style={{ gap: 12, padding: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 15, fontWeight: '800' }}>{t('home.macros.title')}</Text>
          <Pressable accessibilityRole="link" onPress={() => router.push('/full-stats')} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.bg, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ fontSize: 11.5, fontWeight: '800' }}>{t('home.macros.fullStats')}</Text>
            <Icon inner={icons.chevronRight} color={colors.text} size={12} stroke={2.5} />
          </Pressable>
        </View>

        <View style={{ gap: 2 }}>
          <Text secondary style={{ fontSize: 13, fontWeight: '700' }}>
            {consumedMode ? t('home.macros.todaysIntake') : t('home.macros.remainingToday')}
          </Text>
          <Text testID={consumedMode ? 'home-consumed' : 'home-remaining'} style={{ fontSize: 30, fontWeight: '800', letterSpacing: -0.9 }}>
            {bigValue.toLocaleString(locale)}
            <Text secondary style={{ fontSize: 14, fontWeight: '700', letterSpacing: 0 }}> {consumedMode ? 'kcal' : t('home.food.kcalLeft')}</Text>
          </Text>
          <Text secondary style={{ fontSize: 11.5 }}>
            {t('home.food.ofGoal', { n: goalKcal.toLocaleString(locale) })}
          </Text>
        </View>

        <View style={{ gap: 11 }}>
          {rows.map((r) => {
            const consumedPct = r.goal > 0 ? Math.max(0, Math.min(100, (r.value / r.goal) * 100)) : r.value > 0 ? 100 : 0;
            const fill = consumedMode ? consumedPct : Math.max(0, 100 - consumedPct);
            const valueText = consumedMode ? `${r.value}${r.unit}` : t('home.macros.left', { n: `${Math.max(0, Math.round(r.goal - r.value))}${r.unit}` });
            return (
              <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text secondary style={{ width: 52, fontSize: 11.5, fontWeight: '700' }} numberOfLines={1}>
                  {r.label}
                </Text>
                <View style={{ flex: 1, height: 18, borderRadius: 4, backgroundColor: colors.bg, overflow: 'hidden' }}>
                  <MacroBarFill testID={`home-bar-${r.key}`} fill={fill} color={r.color} />
                </View>
                <Text style={{ width: 66, textAlign: 'right', fontSize: 12, fontWeight: '800' }} numberOfLines={1}>
                  {valueText}
                </Text>
              </View>
            );
          })}
          <View style={{ flexDirection: 'row' }}>
            <View style={{ width: 62 }} />
            <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'space-between' }}>
              {['0%', '50%', '100%'].map((tick) => (
                <Text key={tick} secondary style={{ fontSize: 10, fontWeight: '600' }}>
                  {tick}
                </Text>
              ))}
            </View>
            <View style={{ width: 76 }} />
          </View>
        </View>

        <View style={{ flexDirection: 'row', backgroundColor: colors.bg, borderRadius: 999, padding: 3, gap: 3 }}>
          {(['consumed', 'remaining'] as const).map((m) => (
            <Pressable
              key={m}
              accessibilityRole="button"
              accessibilityState={{ selected: mode === m }}
              onPress={() => setMode(m)}
              style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: mode === m ? colors.card : 'transparent' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: mode === m ? colors.text : colors.textSecondary }}>{t(`coaching.week.${m}`)}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
    </Screen>
  );
}
