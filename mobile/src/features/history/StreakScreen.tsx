import { useState } from 'react';
import { View } from 'react-native';

import { STREAK_WINDOW_DAYS } from '@/data/access';
import { useStreak } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { addDays, parseIso, toIsoDate } from '@/logic/dates';
import { calendarSummary, monthDays, monthOf, type Month } from '@/logic/history';
import { localeFor } from '@/logic/units';
import { Card, Screen, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';

import { MonthCalendar, MonthNav } from './MonthCalendar';

/** The streak: current and longest, and a calendar of the days that counted. Reached from the streak tile on Home. */
export default function StreakScreen() {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const now = new Date();
  const today = toIsoDate(now);
  const streak = useStreak(now);
  const [month, setMonth] = useState<Month>(monthOf(now));
  const active = streak.data.active;
  const summary = calendarSummary(monthDays(month), today, (day) => active.has(day));
  const locale = localeFor(language);
  // The days the app reads reach back this far: a month before it would look empty for lack of data, not lack of activity.
  const earliest = monthOf(parseIso(addDays(today, -STREAK_WINDOW_DAYS)) as Date);

  return (
    <Screen>
      <OfflineBanner />
      <Card style={{ padding: 20, borderRadius: 20 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 16, borderRadius: 12, backgroundColor: colors.bg }}>
            <Icon inner={icons.flame} solid color={colors.text} size={20} />
            <Text style={{ fontSize: 22, fontWeight: '700' }} testID="streak-current">
              {streak.data.current}
            </Text>
            <Text secondary style={{ fontSize: 11 }}>
              {t('streaks.current')}
            </Text>
          </View>
          <View style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 16, borderRadius: 12, backgroundColor: colors.bg }}>
            <Icon inner={icons.trophy} color={colors.text} size={20} />
            <Text style={{ fontSize: 22, fontWeight: '700' }} testID="streak-longest">
              {streak.data.longest}
            </Text>
            <Text secondary style={{ fontSize: 11, textAlign: 'center' }}>
              {t('streaks.longest')}
            </Text>
          </View>
        </View>
      </Card>

      <Text accessibilityRole="header" style={{ fontSize: 15, fontWeight: '700', marginLeft: 4, marginTop: 8 }}>
        {t('streaks.calendarTitle')}
      </Text>
      <MonthNav month={month} latest={monthOf(now)} earliest={earliest} onChange={setMonth} />
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.amber.fill }} />
          <Text secondary style={{ fontSize: 12 }} testID="streak-summary-active">
            {summary.active} {t('streaks.legend.active')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.border }} />
          <Text secondary style={{ fontSize: 12 }} testID="streak-summary-none">
            {summary.inactive} {t('streaks.legend.none')}
          </Text>
        </View>
      </View>
      {summary.active === 0 && summary.inactive > 0 ? (
        <Text secondary style={{ textAlign: 'center', fontSize: 13 }}>
          {t('streaks.emptyMonth')}
        </Text>
      ) : null}
      <MonthCalendar
        month={month}
        today={today}
        has={(day) => active.has(day)}
        activeColor={colors.amber.fill}
        describe={(day, on) => `${(parseIso(day) as Date).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, ${on ? t('streaks.legend.active') : t('streaks.legend.none')}`}
      />
    </Screen>
  );
}
