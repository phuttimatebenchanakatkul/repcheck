import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useGoals, useNutritionRange } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { addDays, parseIso, startOfWeek, toIsoDate, weekDays } from '@/logic/dates';
import { percentOf, sumMacrosForDay } from '@/logic/macros';
import { chartScale, heightPercent, weekStats, type WeekDay } from '@/logic/nutritionHistory';
import { localeFor } from '@/logic/units';
import { Card, Screen, Text } from '@/ui/components';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';

const PLOT_HEIGHT = 128;

/** This week's calories day by day against the goal, the average, how many days landed on target, and a day's macros. */
export default function FullStatsScreen() {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const locale = localeFor(language);
  const today = toIsoDate(new Date());
  const days = weekDays(startOfWeek(today));
  const [selected, setSelected] = useState(today);
  const entries = useNutritionRange(days[0], addDays(days[0], 6));
  const goals = useGoals().data;

  const perDay = days.map((day) => {
    const ofDay = entries.data.filter((e) => e.day === day);
    const eaten = sumMacrosForDay(ofDay);
    // sumMacrosForDay already rounds each entry and adds whole numbers, so these are whole.
    return { day, calories: eaten.calories, protein: eaten.protein, fat: eaten.fat, carbs: eaten.carbs, hasData: ofDay.length > 0 };
  });
  const forStats: WeekDay[] = perDay;
  const stats = weekStats(forStats, goals.calories);
  const scale = chartScale(forStats, goals.calories);
  const detail = perDay.find((d) => d.day === selected) ?? perDay[0];
  const name = (day: string, style: 'short' | 'narrow' | 'long') => (parseIso(day) as Date).toLocaleDateString(locale, style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: style });

  const unit = { fontSize: 10.5, fontWeight: '700' as const };
  return (
    <Screen>
      <OfflineBanner />
      <View style={{ marginBottom: 2, paddingHorizontal: 4 }}>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '800', letterSpacing: -0.4 }}>
          {t('page.fullStats.heading')}
        </Text>
        <Text secondary style={{ fontSize: 13, marginTop: 4 }}>
          {t('fullStats.sub')}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {[
          { key: 'average', label: t('fullStats.dailyAvg'), testID: 'stat-average', main: stats.average === null ? '—' : stats.average.toLocaleString(locale), tail: stats.average === null ? '' : ' kcal' },
          { key: 'target', label: t('fullStats.daysOnTarget'), testID: 'stat-target', main: `${stats.onTarget}`, tail: `/${stats.logged} ${t('fullStats.daysLogged')}` },
        ].map((tile) => (
          <View key={tile.key} style={{ flex: 1, backgroundColor: colors.card, borderRadius: 16, paddingVertical: 13, paddingHorizontal: 14 }}>
            <Text secondary style={{ fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' }}>
              {tile.label}
            </Text>
            <Text style={{ fontSize: 20, fontWeight: '800', letterSpacing: -0.4, marginTop: 3 }} testID={tile.testID}>
              {tile.main}
              <Text secondary style={unit}>{tile.tail}</Text>
            </Text>
          </View>
        ))}
      </View>

      <Card style={{ padding: 18, gap: 0 }}>
        <Text secondary style={{ fontSize: 10, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 22 }}>
          {t('fullStats.caloriesThisWeek')}
        </Text>
        <View style={{ height: PLOT_HEIGHT, flexDirection: 'row', alignItems: 'flex-end' }}>
          <View
            pointerEvents="none"
            style={{ position: 'absolute', left: 0, right: 0, bottom: (heightPercent(goals.calories, scale) / 100) * PLOT_HEIGHT, borderTopWidth: 1, borderColor: colors.border, borderStyle: 'dashed' }}>
            <Text secondary testID="goal-line" style={{ position: 'absolute', right: 0, top: -15, fontSize: 9.5, fontWeight: '700', backgroundColor: colors.card, paddingHorizontal: 4 }}>
              {t('fullStats.goalLine', { n: goals.calories.toLocaleString(locale) })}
            </Text>
          </View>
          {perDay.map((d) => (
            <Pressable
              key={d.day}
              accessibilityRole="button"
              accessibilityLabel={`${name(d.day, 'short')} ${Number(d.day.slice(8))}, ${d.calories} kcal`}
              accessibilityState={{ selected: d.day === selected }}
              onPress={() => setSelected(d.day)}
              style={{ flex: 1, height: PLOT_HEIGHT, justifyContent: 'flex-end' }}>
              <View style={{ height: (heightPercent(d.calories, scale) / 100) * PLOT_HEIGHT, borderTopLeftRadius: 4, borderTopRightRadius: 4, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: colors.blue.fill, opacity: d.day === selected ? 0.45 : 1 }} />
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 7 }}>
          {perDay.map((d) => (
            <Pressable key={d.day} accessibilityRole="button" accessibilityLabel={name(d.day, 'long')} onPress={() => setSelected(d.day)} style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: d.day === selected ? colors.text : colors.textSecondary }}>
                {name(d.day, 'narrow')}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={{ marginTop: 6, paddingTop: 15, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Text accessibilityRole="header" style={{ fontSize: 13, fontWeight: '800', letterSpacing: -0.13 }}>
            {name(detail.day, 'long')}
          </Text>
          {detail.hasData ? (
            <>
              <Text style={{ fontSize: 26, lineHeight: 30, fontWeight: '800', letterSpacing: -0.8, marginTop: 4 }} testID="detail-kcal">
                {detail.calories.toLocaleString(locale)} <Text secondary style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0 }}>{t('fullStats.totalCalories')}</Text>
              </Text>
              <View style={{ gap: 11, marginTop: 14 }}>
                {(
                  [
                    ['protein', detail.protein, goals.protein, colors.red.fill],
                    ['fat', detail.fat, goals.fat, colors.amber.fill],
                    ['carbs', detail.carbs, goals.carbs, colors.green.fill],
                  ] as const
                ).map(([key, value, goal, tint]) => (
                  <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text secondary style={{ width: 52, fontSize: 11.5, fontWeight: '700' }}>
                      {t(`common.${key}`)}
                    </Text>
                    <View
                      accessible
                      accessibilityRole="progressbar"
                      accessibilityLabel={t(`common.${key}`)}
                      accessibilityValue={{ min: 0, max: 100, now: Math.max(0, Math.min(100, Math.round(percentOf(value, goal)))) }}
                      style={{ flex: 1, height: 18, borderRadius: 4, backgroundColor: colors.bg, overflow: 'hidden' }}>
                      <View style={{ width: `${Math.max(0, Math.min(100, Math.round(percentOf(value, goal))))}%`, height: '100%', borderRadius: 4, backgroundColor: tint }} />
                    </View>
                    <Text testID={`detail-${key}`} style={{ width: 66, textAlign: 'right', fontSize: 12, fontWeight: '800' }}>
                      {value}
                      <Text secondary style={{ fontSize: 9.5, fontWeight: '700' }}>/{Math.round(goal)}g</Text>
                    </Text>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <Text secondary style={{ fontSize: 12, textAlign: 'center', paddingTop: 14, paddingBottom: 2 }}>
              {t('fullStats.nothingLogged')}
            </Text>
          )}
        </View>
      </Card>
    </Screen>
  );
}
