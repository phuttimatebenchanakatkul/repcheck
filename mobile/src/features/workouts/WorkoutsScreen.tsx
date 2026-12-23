import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useActions, useCustomExercises, useExerciseFavorites, useSettings, useSplitPlan, useWorkoutDay, useWorkoutRecent } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { toIsoDate } from '@/logic/dates';
import { dayTitle } from '@/logic/dayTitle';
import { newId } from '@/logic/ids';
import type { CustomExerciseMode, SplitPlan, WorkoutEntry } from '@/logic/types';
import { localeFor } from '@/logic/units';
import { newWorkoutEntry, todaysSplit, type CustomExerciseMeta } from '@/logic/workouts';
import { Button, Card, ErrorText, Screen, Text } from '@/ui/components';
import { DateStrip } from '@/ui/DateStrip';
import { success } from '@/ui/haptics';
import { Icon, icons } from '@/ui/Icon';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { TourSpot } from '@/features/tour/TourSpot';
import { useTourFollowThrough } from '@/store/tourPref';
import { TopBar } from '@/ui/TopBar';
import { useTheme } from '@/ui/theme';

import { CustomExerciseSheet, ExercisePicker } from './ExercisePicker';
import { PlanCard } from './PlanCard';
import { PlanSheet } from './plan/PlanSheet';
import { WorkoutCard } from './WorkoutCard';

/**
 * The workout log for a day: today's plan, the day's exercises (each opens into its sets) and the sheet that logs another.
 * Everything shown is the saved copy plus this device's still-waiting changes, so it works with no signal.
 */
export default function WorkoutsScreen() {
  const { t, language } = useTranslation();
  const locale = localeFor(language);
  const router = useRouter();
  const { colors } = useTheme();
  const today = toIsoDate(new Date());
  const [day, setDay] = useState(today);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState<{ name: string } | null>(null);
  // The first-run tour asks for the log to be opened; it moves on once the user is done with it.
  useTourFollowThrough('workouts', picking || creating !== null);
  const [planOpen, setPlanOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entries = useWorkoutDay(day);
  const todays = useWorkoutDay(today);
  const recent = useWorkoutRecent();
  const favorites = useExerciseFavorites();
  const plan = useSplitPlan();
  const settings = useSettings();
  const customExercises = useCustomExercises();
  const actions = useActions();

  const custom: CustomExerciseMeta = Object.fromEntries(customExercises.data.map((e) => [e.name, { mode: e.mode }]));
  const loggedDays = new Set(recent.data.map((entry) => entry.day));
  if (entries.data.length) loggedDays.add(day);
  const totalSets = entries.data.reduce((sum, entry) => sum + entry.sets.length, 0);
  const split = todaysSplit(plan.data, today);
  const recentNames = recent.data.map((entry) => entry.exercise).filter((name, i, all) => all.indexOf(name) === i);

  /** Runs a write; a full queue (or anything else unexpected) is shown instead of silently losing the change. */
  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await action();
      return true;
    } catch {
      setError(t('nutrition.log.saveError'));
      return false;
    }
  };

  /** `extraCustom`: an exercise made a moment ago, which the cached list does not hold yet but whose mode the new entry must follow. */
  const addExercise = async (name: string, extraCustom: CustomExerciseMeta = {}, onDay: string = day) => {
    const entry = newWorkoutEntry(name, { id: newId(), day: onDay, now: new Date(), custom: { ...custom, ...extraCustom } });
    if (await run(() => actions.saveWorkout(onDay, entry))) {
      success();
      if (onDay === day) setExpanded(entry.id);
      setPicking(false);
      setCreating(null);
    }
  };

  const createExercise = async (input: { name: string; emoji?: string; mode: CustomExerciseMode }) => {
    const created = await actions.createCustomExercise(input); // the sheet shows the server's reason if it refuses
    await addExercise(created.name, { [created.name]: { mode: created.mode } });
  };

  /** Building or changing a split is using the app, so the day counts toward the streak (the website marks it in the same place). */
  const savePlan = async (next: SplitPlan) => {
    await actions.saveSplitPlan(next);
    await actions.markActivity(today, 'split_plan');
  };

  return (
    <Screen>
      <TopBar title={t('page.workouts.heading')} />
      <OfflineBanner />
      <PlanCard
        plan={plan.data}
        today={today}
        loggedToday={new Set(todays.data.map((entry) => entry.exercise))}
        onAdd={(name) => void addExercise(name, {}, today)}
        onOpen={() => setPlanOpen(true)}
      />
      <Card style={{ padding: 14, gap: 0 }}>
      <DateStrip selected={day} today={today} loggedDays={loggedDays} loggedLabel={(date) => t('app.workouts.dayLogged', { day: date })} onSelect={setDay} />

      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginTop: 18, marginBottom: 14 }}>
        <Text style={{ fontSize: 17, fontWeight: '800', letterSpacing: -0.17 }} accessibilityRole="header">
          {dayTitle(day, today, locale, { today: t('nutrition.day.today'), yesterday: t('workouts.day.yesterday') })}
        </Text>
        {entries.data.length > 0 && (
          <Text secondary style={{ fontSize: 12.5, fontWeight: '600' }}>
            {t('workouts.day.exercises', { n: entries.data.length, s: entries.data.length === 1 ? '' : 's' })} · {t('workouts.day.sets', { n: totalSets, s: totalSets === 1 ? '' : 's' })}
          </Text>
        )}
      </View>

      <TourSpot id="workouts">
        <Pressable
          accessibilityRole="button"
          onPress={() => setPicking(true)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 15, borderRadius: 16, backgroundColor: colors.blue.fill, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
          <Icon inner={icons.plus} color="#ffffff" size={18} stroke={2.4} />
          <Text style={{ fontSize: 14.5, fontWeight: '700', color: '#ffffff' }}>{t('workouts.logExercise')}</Text>
        </Pressable>
      </TourSpot>
      <ErrorText>{error}</ErrorText>
      <View style={{ gap: 10, marginTop: 14 }}>

      {entries.isLoading ? (
        <Text variant="body" secondary>
          {t('common.loading')}
        </Text>
      ) : entries.isError ? (
        <Card>
          <Text variant="body" secondary>
            {t('app.nutrition.loadFailed')}
          </Text>
          <Button tone="plain" title={t('app.nutrition.retry')} onPress={entries.refetch} />
        </Card>
      ) : entries.data.length === 0 ? (
        <View style={{ alignItems: 'center', paddingTop: 20, paddingBottom: 12, paddingHorizontal: 16 }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blue.tint, marginBottom: 14 }}>
            <Text style={{ fontSize: 28 }} accessibilityElementsHidden importantForAccessibility="no">
              🌱
            </Text>
          </View>
          <Text style={{ fontSize: 15, fontWeight: '700', textAlign: 'center' }}>{t('workouts.empty.title')}</Text>
          <Text secondary style={{ fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 5 }}>
            {t('workouts.empty.sub')}
          </Text>
        </View>
      ) : (
        entries.data.map((entry: WorkoutEntry) => (
          <WorkoutCard
            key={entry.id}
            entry={entry}
            expanded={expanded === entry.id}
            units={settings.data.units}
            custom={custom}
            emoji={customExercises.data.find((e) => e.name === entry.exercise)?.emoji}
            onToggle={() => setExpanded((open) => (open === entry.id ? null : entry.id))}
            onSave={(next) => void run(() => actions.saveWorkout(day, next))}
            onDelete={(id) => {
              setExpanded(null);
              void run(() => actions.deleteWorkout(id));
            }}
          />
        ))
      )}
      </View>
      </Card>

      {/* Nothing logged on the day you are looking at, nothing to ask about: the card follows the selected day, as on the website. */}
      {entries.data.length > 0 ? (
        <Card style={{ padding: 14, gap: 12, borderRadius: 20 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('workoutChat.title')} onPress={() => router.push({ pathname: '/workout-chat', params: { day } })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 22 }} accessibilityElementsHidden importantForAccessibility="no">
                🤖
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14.5, fontWeight: '800' }}>{t('workoutChat.title')}</Text>
              <Text secondary style={{ fontSize: 11.5, lineHeight: 14 }}>
                {t('workoutChat.subtitle')}
              </Text>
            </View>
            <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
              <Icon inner={icons.chevronRight} color={colors.textSecondary} size={16} />
            </View>
          </Pressable>
          <Text secondary style={{ fontSize: 13, lineHeight: 19, paddingHorizontal: 2 }}>
            {t('workoutChat.empty')}
          </Text>
          {[t('workoutChat.suggestion1'), t('workoutChat.suggestion2')].map((text) => (
            <Pressable
              key={text}
              accessibilityRole="button"
              accessibilityLabel={text}
              onPress={() => router.push({ pathname: '/workout-chat', params: { day } })}
              style={{ minHeight: 44, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, paddingHorizontal: 14, paddingVertical: 10 }}>
              <Text style={{ fontSize: 12.5, fontWeight: '600' }}>{text}</Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      <ExercisePicker
        visible={picking}
        plan={split ? { label: split.label, exercises: split.exercises } : null}
        favorites={favorites.data}
        customExercises={customExercises.data}
        recent={recentNames}
        onPick={(name) => void addExercise(name)}
        onToggleFavorite={(name, on) => void run(() => actions.setExerciseFavorite(name, on))}
        onCreate={(name) => setCreating({ name: name ?? '' })}
        onClose={() => setPicking(false)}
      />
      <PlanSheet visible={planOpen} saved={plan.data} onSave={savePlan} onClose={() => setPlanOpen(false)} />
      <CustomExerciseSheet
        visible={creating !== null}
        initialName={creating?.name ?? ''}
        existing={customExercises.data.map((e) => e.name)}
        onCreate={createExercise}
        onClose={() => setCreating(null)}
      />
    </Screen>
  );
}
