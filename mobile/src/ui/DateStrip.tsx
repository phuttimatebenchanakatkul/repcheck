import { Pressable, View } from 'react-native';

import { useTranslation } from '@/i18n';
import { addDays, parseIso, startOfWeek, weekDays } from '@/logic/dates';
import { localeFor } from '@/logic/units';

import { Text } from './components';
import { useTheme } from './theme';
import { Icon, icons } from './Icon';

/** The week (Monday first) around the chosen day, a dot under each day that has something logged, and arrows to step a week. */
export function DateStrip({
  selected,
  today,
  loggedDays,
  loggedLabel,
  onSelect,
  variant = 'workouts',
}: {
  selected: string;
  today: string;
  loggedDays: ReadonlySet<string>;
  /** What a screen reader says for a day with something on it (the date is passed in already written out). */
  loggedLabel: (date: string) => string;
  onSelect: (day: string) => void;
  /** The website sizes the two strips differently on a phone: 28px days on the workout log, 32px days (and a gradient on the chosen one) on the food log. */
  variant?: 'workouts' | 'nutrition';
}) {
  const food = variant === 'nutrition';
  const circle = food ? 32 : 28;
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const locale = localeFor(language);
  const days = weekDays(startOfWeek(selected));

  const arrow = (label: string, icon: keyof typeof icons, to: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => onSelect(to)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Icon inner={icons[icon]} color={colors.textSecondary} size={16} />
    </Pressable>
  );

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: food ? 6 : 2 }}>
      {arrow(t('app.nutrition.prevWeek'), 'chevronLeft', addDays(selected, -7))}
      <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'space-between', gap: 4 }}>
        {days.map((day) => {
          const date = parseIso(day) as Date;
          const isSelected = day === selected;
          const logged = loggedDays.has(day);
          const long = date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
          return (
            <Pressable
              key={day}
              accessibilityRole="button"
              accessibilityLabel={logged ? loggedLabel(long) : long}
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelect(day)}
              style={{ flex: 1, alignItems: 'center', gap: 6, paddingVertical: 4 }}>
              <Text secondary style={{ fontSize: 10, fontWeight: '600', letterSpacing: 0.2 }}>
                {date.toLocaleDateString(locale, { weekday: 'narrow' })}
              </Text>
              <View
                style={{
                  width: circle,
                  height: circle,
                  borderRadius: circle / 2,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isSelected ? colors.blue.fill : colors.bg,
                  borderWidth: 2,
                  borderColor: day === today && !isSelected ? colors.blue.fill : 'transparent',
                  ...(isSelected && food ? { shadowColor: '#2f66e8', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.35, shadowRadius: 12 } : null),
                }}>
                <Text style={{ fontSize: food ? 13 : 12, fontWeight: '700', color: isSelected ? '#ffffff' : colors.text }}>{date.getDate()}</Text>
              </View>
              <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: logged ? colors.green.fill : 'transparent' }} />
            </Pressable>
          );
        })}
      </View>
      {arrow(t('app.nutrition.nextWeek'), 'chevronRight', addDays(selected, 7))}
    </View>
  );
}
