import { Pressable, View } from 'react-native';

import { useTranslation } from '@/i18n';
import { parseIso, weekdayIndex } from '@/logic/dates';
import type { SplitPlan } from '@/logic/types';
import { localeFor } from '@/logic/units';
import { WEEKDAY_KEYS, setsRepsText, todaysSplit } from '@/logic/workouts';
import { Card, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { ExerciseIcon } from '@/ui/pictures';
import { useTheme } from '@/ui/theme';

/**
 * What today's split says to do. A tap on an exercise logs it for TODAY (the website's quick add, whichever day is being viewed) and
 * turns into a tick; the button opens the planner.
 */
export function PlanCard({
  plan,
  today,
  loggedToday,
  onAdd,
  onOpen,
}: {
  plan: SplitPlan | null;
  today: string;
  /** Exercises already logged today. */
  loggedToday: ReadonlySet<string>;
  onAdd: (exercise: string) => void;
  onOpen: () => void;
}) {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const split = todaysSplit(plan, today);
  const weekday = (parseIso(today) as Date).toLocaleDateString(localeFor(language), { weekday: 'long' });
  const rest = !split && !!plan && plan.schedule[WEEKDAY_KEYS[weekdayIndex(today)]] === 'Rest';

  return (
    <Card style={{ paddingVertical: 20, paddingHorizontal: 22, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', flexShrink: 1 }}>
          {t('workouts.plan.title')}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onOpen}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, minHeight: 36, borderRadius: 999, borderWidth: 1, borderColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
          <Icon inner={icons.pencil} color={colors.text} size={14} />
          <Text style={{ fontSize: 12, fontWeight: '600' }}>{plan ? t('workouts.plan.editSplit') : t('workouts.plan.planSplit')}</Text>
        </Pressable>
      </View>
      {!plan ? (
        <Text secondary style={{ fontSize: 13, lineHeight: 19 }}>
          {t('workouts.plan.empty')}
        </Text>
      ) : rest ? (
        <Text secondary style={{ fontSize: 13 }}>
          {t('workouts.plan.restDay')}
        </Text>
      ) : !split ? (
        <Text secondary style={{ fontSize: 13 }}>
          {t('workouts.plan.restText')}
        </Text>
      ) : (
        <View style={{ gap: 10 }}>
          <Text secondary style={{ fontSize: 13, fontWeight: '600', marginBottom: 4 }}>
            {t('workouts.plan.dayPlanLabel', { weekday, label: split.label })}
          </Text>
          {split.exercises.length === 0 ? (
            <Text secondary style={{ fontSize: 13 }}>
              {t('workouts.plan.noExercisesText')}
            </Text>
          ) : (
            split.exercises.map((exercise, index) => {
              const added = loggedToday.has(exercise);
              return (
                <Pressable
                  key={exercise}
                  accessibilityRole="button"
                  accessibilityLabel={added ? t('app.plan.loggedToday', { name: exercise }) : `${t('workouts.logExercise')}: ${exercise}`}
                  accessibilityState={{ disabled: added }}
                  disabled={added}
                  onPress={() => onAdd(exercise)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, backgroundColor: colors.bg, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12 }}>
                  <View style={{ width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blue.tint }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: colors.ink.blue }}>{index + 1}</Text>
                  </View>
                  <ExerciseIcon name={exercise} size={40} radius={10} tile={colors.card} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600' }}>
                      {exercise}
                    </Text>
                    <Text secondary style={{ fontSize: 11, fontWeight: '500' }}>
                      {setsRepsText(exercise)}
                    </Text>
                  </View>
                  {added ? (
                    <Icon inner={icons.check} color={colors.green.fill} size={20} stroke={3.5} />
                  ) : (
                    <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card }}>
                      <Icon inner={icons.plus} color={colors.text} size={13} />
                    </View>
                  )}
                </Pressable>
              );
            })
          )}
        </View>
      )}
    </Card>
  );
}
