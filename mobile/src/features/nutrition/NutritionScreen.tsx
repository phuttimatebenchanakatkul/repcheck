import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import type { NewCustomFood } from '@/api/endpoints';
import { useActions, useCustomFoods, useFoodFavorites, useGoals, useNutritionDay, useNutritionRecent, useSettings } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { toIsoDate } from '@/logic/dates';
import { dayTitle } from '@/logic/dayTitle';
import { addIngredient } from '@/logic/foods';
import { sumMacrosForDay } from '@/logic/macros';
import type { NutritionEntry } from '@/logic/types';
import { localeFor } from '@/logic/units';
import { Button, Card, ErrorText, Screen, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { TourSpot } from '@/features/tour/TourSpot';
import { useTourFollowThrough } from '@/store/tourPref';
import { TopBar } from '@/ui/TopBar';
import { useTheme } from '@/ui/theme';

import { InactivityBanner } from '@/features/coaching/InactivityBanner';
import { useCheckinStatus } from '@/features/coaching/useCheckin';

import { AddFoodSheet } from './AddFoodSheet';
import { DateStrip } from '@/ui/DateStrip';
import { EntryCard } from './EntryCard';
import { CustomFoodSheet, GoalsSheet, QuickAddSheet } from './forms';
import { ScanSheet } from './ScanSheet';
import { TotalsCard } from './TotalsCard';

type Adding = { mode: 'entry' } | { mode: 'ingredient'; target: NutritionEntry };

/**
 * The food log for a day: calories and macros against the goals, the day's foods (each opens to its amount and ingredients), and the
 * sheet that logs another. Everything shown is the saved copy plus this device's still-waiting changes, so it works with no signal.
 */
export default function NutritionScreen() {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const locale = localeFor(language);
  const today = toIsoDate(new Date());
  const [day, setDay] = useState(today);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [scanning, setScanning] = useState<'meal' | 'barcode' | null>(null);
  // The first-run tour asks for the food log to be opened; it moves on once the user is done with it.
  useTourFollowThrough('nutrition', adding !== null || scanning !== null || quickOpen || customOpen);
  /** Set when a scanned barcode matched nothing and the person is making that food themselves. */
  const [barcode, setBarcode] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  /** Bumped when an ingredient is added from outside the card, so the open card is rebuilt from the saved dish instead of its draft. */
  const [rev, setRev] = useState(0);

  const entries = useNutritionDay(day);
  const goals = useGoals();
  const favorites = useFoodFavorites();
  const recent = useNutritionRecent();
  const settings = useSettings();
  const custom = useCustomFoods();
  const actions = useActions();
  const router = useRouter();
  const { quick } = useLocalSearchParams<{ quick?: string }>();
  // The "+" sheet's "Scan a meal" / "Scan barcode" land here with ?quick=: open that scanner once (state adjusted while rendering, as React
  // advises for state that follows a prop), then clear the param so coming back to this tab does not reopen it.
  const [seenQuick, setSeenQuick] = useState<string | undefined>(undefined);
  if (quick !== seenQuick) {
    setSeenQuick(quick);
    if (quick === 'scan' || quick === 'barcode') setScanning(quick === 'scan' ? 'meal' : 'barcode');
  }
  useEffect(() => {
    if (quick === 'scan' || quick === 'barcode') router.setParams({ quick: undefined });
  }, [quick, router]);
  const checkin = useCheckinStatus(today);

  const loggedDays = new Set(recent.data.map((entry) => entry.day));
  if (entries.data.length) loggedDays.add(day);
  const totals = sumMacrosForDay(entries.data);
  const favoriteSet = new Set(favorites.data);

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

  const save = (entry: NutritionEntry) => run(() => actions.saveFood(day, entry));

  const addEntry = async (entry: NutritionEntry) => {
    if (await save(entry)) {
      setExpanded(entry.id);
      setAdding(null);
      setQuickOpen(false);
      setScanning(null);
    }
  };

  const addIngredientTo = async (target: NutritionEntry, foodName: string) => {
    const next = addIngredient(target, foodName);
    if (next && (await save(next))) {
      setRev((n) => n + 1);
      setExpanded(next.id);
      setAdding(null);
    }
  };

  const createFood = async (food: NewCustomFood) => {
    await actions.createCustomFood(food); // the sheet shows the server's reason if it refuses
    setCustomOpen(false);
    setBarcode(undefined);
  };

  return (
    <Screen>
      <TopBar title={t('page.nutrition.heading')} />
      <OfflineBanner />
      <InactivityBanner />

      <TotalsCard
        totals={totals}
        goals={goals.data}
        checkin={checkin.daysRemaining === null ? null : checkin.daysRemaining === 0 ? 'ready' : 'waiting'}
        onCheckin={() => router.push('/checkin')}
        onEditGoals={() => setGoalsOpen(true)}
        onScan={() => setScanning('meal')}
      />
      {checkin.daysRemaining !== null && checkin.daysRemaining > 0 ? (
        <Text secondary style={{ fontSize: 12, marginLeft: 4 }} testID="checkin-wait">
          {t('coaching.checkin.comeBackIn', { n: checkin.daysRemaining, s: checkin.daysRemaining === 1 ? '' : 's' })}
        </Text>
      ) : null}

      <Card style={{ padding: 14, gap: 0, borderRadius: 14 }}>
      <DateStrip variant="nutrition" selected={day} today={today} loggedDays={loggedDays} loggedLabel={(date) => t('app.nutrition.dayLogged', { day: date })} onSelect={setDay} />

      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginTop: 18, marginBottom: 14 }}>
        <Text style={{ fontSize: 17, fontWeight: '800', letterSpacing: -0.17 }} accessibilityRole="header">
          {dayTitle(day, today, locale, { today: t('nutrition.day.today'), yesterday: t('nutrition.day.yesterday') })}
        </Text>
        {entries.data.length > 0 && (
          <Text secondary style={{ fontSize: 12.5, fontWeight: '600' }}>
            {t('nutrition.day.items', { n: entries.data.length, s: entries.data.length === 1 ? '' : 's' })} · {totals.calories} kcal
          </Text>
        )}
      </View>

      <TourSpot id="nutrition">
        <Pressable
          accessibilityRole="button"
          onPress={() => setAdding({ mode: 'entry' })}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 15, borderRadius: 16, backgroundColor: colors.blue.fill, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
          <Icon inner={icons.plus} color="#ffffff" size={18} stroke={2.4} />
          <Text style={{ fontSize: 14.5, fontWeight: '700', color: '#ffffff' }}>{t('nutrition.logFood')}</Text>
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
              🥗
            </Text>
          </View>
          <Text style={{ fontSize: 15, fontWeight: '700', textAlign: 'center' }}>{t('nutrition.empty.title')}</Text>
          <Text secondary style={{ fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 5 }}>
            {t('nutrition.empty.sub')}
          </Text>
        </View>
      ) : (
        entries.data.map((entry) => (
          <EntryCard
            key={`${entry.id}-${rev}`}
            entry={entry}
            expanded={expanded === entry.id}
            favorite={favoriteSet.has(entry.food)}
            units={settings.data.units}
            onToggle={() => setExpanded((open) => (open === entry.id ? null : entry.id))}
            onFavorite={(food, on) => void run(() => actions.setFoodFavorite(food, on))}
            onSave={(next) => void save(next)}
            onDelete={(id) => {
              setExpanded(null);
              void run(() => actions.deleteFood(id));
            }}
            onAddIngredient={(target) => setAdding({ mode: 'ingredient', target })}
          />
        ))
      )}
      </View>
      </Card>

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 4 }}>
        <Button tone="plain" title={t('home.macros.fullStats')} onPress={() => router.push('/full-stats')} />
        <Button tone="plain" title={t('weight.loggingHistoryTitle')} onPress={() => router.push('/logging-history')} />
      </View>

      <AddFoodSheet
        visible={adding !== null}
        mode={adding?.mode ?? 'entry'}
        day={day}
        favorites={favorites.data}
        customFoods={custom.data}
        logged={recent.data}
        units={settings.data.units}
        onClose={() => setAdding(null)}
        onAdd={(entry) => void addEntry(entry)}
        onAddIngredient={(name) => adding?.mode === 'ingredient' && void addIngredientTo(adding.target, name)}
        onCreateFood={() => {
          setAdding(null); // one sheet at a time: stacked modals are fragile on iOS
          setCustomOpen(true);
        }}
        onQuickAdd={() => {
          setAdding(null);
          setQuickOpen(true);
        }}
        onToggleFavorite={(food, on) => void run(() => actions.setFoodFavorite(food, on))}
        onDeleteCustomFood={(id) => void run(() => actions.deleteCustomFood(id))}
        onScan={(mode) => {
          setAdding(null);
          setScanning(mode);
        }}
      />
      <ScanSheet
        visible={scanning !== null}
        mode={scanning ?? 'meal'}
        day={day}
        onAdd={(entry) => void addEntry(entry)}
        onCreateFood={(code) => {
          setScanning(null);
          setBarcode(code);
          setCustomOpen(true);
        }}
        onClose={() => setScanning(null)}
      />
      <QuickAddSheet visible={quickOpen} day={day} onAdd={(entry) => void addEntry(entry)} onClose={() => setQuickOpen(false)} />
      <CustomFoodSheet visible={customOpen} barcode={barcode} onCreate={createFood} onClose={() => { setCustomOpen(false); setBarcode(undefined); }} />
      <GoalsSheet
        visible={goalsOpen}
        goals={goals.data}
        onSave={(next) => {
          void run(() => actions.saveGoals(next)).then((saved) => saved && setGoalsOpen(false));
        }}
        onClose={() => setGoalsOpen(false)}
      />
    </Screen>
  );
}
