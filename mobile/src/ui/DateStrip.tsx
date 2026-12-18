import { Pressable, View } from 'react-native';

import { useTranslation } from '@/i18n';
import { addDays, parseIso, startOfWeek, weekDays } from '@/logic/dates';
import { localeFor } from '@/logic/units';

import { Text } from './components';
import { useTheme } from './theme';
import { Icon, icons } from './Icon';
import { space } from './tokens';

/** The week (Monday first) around the chosen day, a dot under each day that has something logged, and arrows to step a week. */
export function DateStrip({
  selected,
  today,
  loggedDays,
  loggedLabel,
  onSelect,
}: {
  selected: string;
  today: string;
  loggedDays: ReadonlySet<string>;
  /** What a screen reader says for a day with something on it (the date is passed in already written out). */
  loggedLabel: (date: string) => string;
  onSelect: (day: string) => void;
}) {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const locale = localeFor(language);
  const days = weekDays(startOfWeek(selected));

  const arrow = (label: string, icon: keyof typeof icons, to: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => onSelect(to)} hitSlop={space.sm} style={{ width: 36, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Icon inner={icons[icon]} color={colors.textSecondary} size={16} />
    </Pressable>
  );

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {arrow(t('app.nutrition.prevWeek'), 'chevronLeft', addDays(selected, -7))}
      <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'space-between' }}>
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
              style={{ flex: 1, minHeight: 60, alignItems: 'center', gap: 6, paddingVertical: 4 }}>
              <Text secondary style={{ fontSize: 11, fontWeight: '600', letterSpacing: 0.22 }}>
                {date.toLocaleDateString(locale, { weekday: 'narrow' })}
              </Text>
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isSelected ? colors.blue.fill : colors.bg,
                  borderWidth: 2,
                  borderColor: day === today && !isSelected ? colors.blue.fill : 'transparent',
                }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: isSelected ? '#ffffff' : colors.text }}>{date.getDate()}</Text>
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
