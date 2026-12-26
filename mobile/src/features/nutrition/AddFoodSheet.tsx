import { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import type { CustomFood } from '@/api/endpoints';
import { useTranslation } from '@/i18n';
import { candidateEntry, candidateGrams, candidateIsDish, findCandidate, searchCandidates, type Candidate } from '@/logic/candidates';
import { foodByName } from '@/logic/foods';
import { macroLine, scaledMacros } from '@/logic/macros';
import { recentFoods, suggestedFoods, topPicksForHour } from '@/logic/suggestions';
import type { FoodUnit, NutritionEntry } from '@/logic/types';
import type { UnitPrefs } from '@/logic/units';
import { newId } from '@/logic/ids';
import { Button, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { FoodIcon } from '@/ui/pictures';
import { success } from '@/ui/haptics';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';
import { Chip, FavHeart, InsetList, InsetRow, LogSheet, ScopeTabs, Sheet } from '@/ui/widgets';

import { AmountField } from './AmountField';

const SECTION_LIMIT = 8;

/** The picture to show for a candidate: its own emoji when it is the person's food, else the website's picture for the name. */
function pictureFor(candidate: Candidate): { name: string; emoji?: string } {
  return candidate.kind === 'custom' ? { name: candidate.name, emoji: candidate.food.emoji || '🍽️' } : { name: candidate.name };
}

/** The website's macro donut: calories in the middle, the share of each macro around it and listed beside it. */
function MacroDonut({ macros }: { macros: { calories: number; protein: number; fat: number; carbs: number } }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const size = 96;
  const stroke = 12;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const rows = [
    { key: 'protein', grams: macros.protein, kcal: macros.protein * 4, color: colors.red.fill },
    { key: 'fat', grams: macros.fat, kcal: macros.fat * 9, color: colors.amber.fill },
    { key: 'carbs', grams: macros.carbs, kcal: macros.carbs * 4, color: colors.green.fill },
  ] as const;
  const total = rows.reduce((sum, row) => sum + row.kcal, 0);
  const shares = rows.map((row) => (total > 0 ? row.kcal / total : 0));
  const percents = shares.map((share) => Math.round(share * 100));
  let offset = 0;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.border} strokeWidth={stroke} fill="none" />
          {rows.map((row, i) => {
            const length = shares[i] * circumference;
            const circle = (
              <Circle key={row.key} cx={size / 2} cy={size / 2} r={r} stroke={row.color} strokeWidth={stroke} fill="none" strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-offset} />
            );
            offset += length;
            return length > 0 ? circle : null;
          })}
        </Svg>
        <Text testID="preview-kcal" style={{ fontSize: 24, fontWeight: '800', color: colors.blue.fill }}>
          {macros.calories}
        </Text>
        <Text secondary style={{ fontSize: 11, fontWeight: '600' }}>
          {t('common.calories')}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 10 }}>
        {rows.map((row, i) => (
          <View key={row.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: row.color }} />
            <Text style={{ fontSize: 13, fontWeight: '800', width: 36 }}>{percents[i]}%</Text>
            <Text secondary style={{ flex: 1, fontSize: 12.5 }}>
              {t(`common.${row.key}`)}
            </Text>
            <Text testID={`preview-${row.key}`} secondary style={{ fontSize: 12.5 }}>
              {Math.round(row.grams)}g
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** The calories and the rest of the macro line, as on the website's rows: "142 kcal" bold, then "27P / 3F / 0C" (per 100 g for the library). */
function describe(candidate: Candidate): { calories: string; rest: string } {
  if (candidate.kind === 'library') return { calories: `${candidate.food.calories} kcal`, rest: macroLine(candidate.food) };
  if (candidate.kind === 'custom') return { calories: `${Math.round(candidate.food.calories)} kcal`, rest: macroLine(candidate.food) };
  const m = scaledMacros(candidate.entry);
  return { calories: `${m.calories} kcal`, rest: `${Math.round(candidateGrams(candidate))}g / ${macroLine(m)}` };
}

type Scope = 'recent' | 'favorites' | 'custom';

/**
 * The "Log a food" sheet. Empty search: the person's favourites, what they usually eat around now, and what they logged lately.
 * Typing: matches from the shared library and their own foods. Choosing one asks for the amount, then logs it. In ingredient mode
 * (adding to a dish) a tap adds the library food as another ingredient straight away.
 */
export function AddFoodSheet({
  visible,
  onClose,
  mode,
  day,
  hour,
  favorites,
  customFoods,
  logged,
  units,
  now = () => new Date(),
  onAdd,
  onAddIngredient,
  onCreateFood,
  onQuickAdd,
  onToggleFavorite,
  onDeleteCustomFood,
}: {
  visible: boolean;
  onClose: () => void;
  mode: 'entry' | 'ingredient';
  day: string;
  /** Logged from a specific hour row: filed on that hour. */
  hour?: number;
  favorites: readonly string[];
  customFoods: readonly CustomFood[];
  /** Everything the person has logged lately (any order). */
  logged: readonly NutritionEntry[];
  units: UnitPrefs;
  now?: () => Date;
  onAdd: (entry: NutritionEntry) => void;
  onAddIngredient: (foodName: string) => void;
  onCreateFood: () => void;
  onQuickAdd: () => void;
  /** Star or unstar a library food from its row. */
  onToggleFavorite: (name: string, on: boolean) => void;
  /** Opens the meal / barcode scanner (kept in the props: the quick-actions sheet and the totals card reach it too). */
  onScan?: (mode: 'meal' | 'barcode') => void;
  /** Remove one of the person's own foods (they confirm first). */
  onDeleteCustomFood: (id: number) => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('recent');
  const [chosen, setChosen] = useState<Candidate | null>(null);
  const [grams, setGrams] = useState(100);
  const [unit, setUnit] = useState<FoodUnit>('g');
  const [amountKey, setAmountKey] = useState(0);

  const sources = useMemo(() => ({ custom: customFoods, logged }), [customFoods, logged]);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const entryMode = mode === 'entry';
  const hourNow = hour ?? now().getHours();

  const resolve = (names: readonly string[]): Candidate[] =>
    names.map((name) => findCandidate(name, sources)).filter((c): c is Candidate => c !== null && (entryMode || c.kind === 'library'));

  const searching = query.trim().length > 0;
  const results = searching ? searchCandidates(query, favoriteSet, entryMode ? customFoods : [], 'all') : [];
  // The website's tabs: Recent (what was logged lately, then what is usually eaten at this hour), Favorites, and Custom (own foods).
  const listed: readonly string[] = (() => {
    if (scope === 'favorites') return favorites;
    const seen = new Set<string>();
    return [...recentFoods(logged, SECTION_LIMIT), ...topPicksForHour(logged, hourNow, SECTION_LIMIT)].filter((n) => (seen.has(n) ? false : (seen.add(n), true)));
  })();
  const shown = scope === 'custom' && entryMode ? [] : resolve(listed);
  // Suggestions: common foods for this time of day, minus whatever is already listed (or already matched by the search).
  const onScreen = new Set<string>(searching ? results.map((c) => c.name) : shown.map((c) => c.name));
  const suggestions = resolve(suggestedFoods(hourNow, onScreen, SECTION_LIMIT));
  // While typing, the person's own foods (custom, favourites, recently logged) lead and the rest of the library follows as suggestions.
  const mineNames = new Set<string>([...favorites, ...recentFoods(logged, 200)]);
  const mine = results.filter((c) => c.kind !== 'library' || mineNames.has(c.name));
  const others = results.filter((c) => !(c.kind !== 'library' || mineNames.has(c.name)));

  const choose = (candidate: Candidate) => {
    if (!entryMode) {
      if (foodByName(candidate.name)) onAddIngredient(candidate.name);
      return;
    }
    setChosen(candidate);
    setGrams(candidateGrams(candidate));
    setUnit('g');
    setAmountKey((n) => n + 1);
  };

  const preview = chosen ? candidateEntry(chosen, { id: 'preview', day, now: now(), hour, grams, unit }) : null;
  const previewMacros = preview ? scaledMacros(preview) : null;

  const add = () => {
    if (!chosen) return;
    const entry = candidateEntry(chosen, { id: newId(), day, now: now(), hour, grams, unit });
    success();
    onAdd(entry); // the sheet closes when the log accepts it; if it cannot, the amount step stays as it was
  };

  const candidateRow = (candidate: Candidate, key: string, last = false) => {
    const { calories, rest } = describe(candidate);
    const favorite = favoriteSet.has(candidate.name);
    const picture = pictureFor(candidate);
    return (
      <InsetRow key={key} onPress={() => choose(candidate)} label={`${candidate.name}, ${calories} · ${rest}`} last={last}>
        <FoodIcon name={picture.name} emoji={picture.emoji} size={40} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', lineHeight: 18 }}>
            {candidate.name}
          </Text>
          <Text numberOfLines={1} secondary style={{ fontSize: 11.5, fontWeight: '500' }}>
            <Text style={{ fontSize: 11.5, fontWeight: '700' }}>{calories}</Text>
            {'  ·  '}
            {rest}
          </Text>
        </View>
        {candidate.kind !== 'custom' && foodByName(candidate.name) ? (
          <FavHeart on={favorite} size={18} label={`${favorite ? t('app.nutrition.unfavorite') : t('app.nutrition.favorite')}: ${candidate.name}`} onPress={() => onToggleFavorite(candidate.name, !favorite)} />
        ) : (
          <View style={{ width: 8 }} />
        )}
      </InsetRow>
    );
  };

  const heading = (text: string) => (
    <Text variant="eyebrow" secondary accessibilityRole="header" style={{ marginTop: space.sm }}>
      {text}
    </Text>
  );

  const empty = (text: string) => (
    <Text variant="body" secondary style={{ textAlign: 'center', paddingVertical: 26, paddingHorizontal: 14, fontSize: 13 }}>
      {text}
    </Text>
  );

  const reset = () => {
    setChosen(null);
    setQuery('');
    setScope('recent');
  };
  const closeSheet = () => {
    reset();
    onClose();
  };

  if (chosen && preview && previewMacros) {
    return (
      <Sheet visible={visible} title={chosen.name} closeLabel={t('common.close')} onClose={closeSheet}>
        <View style={{ gap: space.lg }}>
          <MacroDonut macros={previewMacros} />
          <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 16 }}>
            <AmountField
              key={`amount-${amountKey}`}
              label={candidateIsDish(chosen) ? t('nutrition.amount.totalLabel') : t('nutrition.amount.label')}
              grams={grams}
              unit={unit}
              units={candidateIsDish(chosen) ? ['g'] : undefined}
              unitLabel={t('app.nutrition.unit')}
              onChange={(g, u) => {
                setGrams(g);
                setUnit(u);
              }}
            />
          </View>
          {chosen.kind === 'custom' && (
            <View style={{ gap: space.sm }}>
              <Text variant="eyebrow" secondary>
                {t('app.nutrition.servings')}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {[{ label: chosen.food.servingLabel, grams: chosen.food.servingGrams }, ...chosen.food.servings].map((serving) => (
                  <Chip
                    key={`${serving.label}-${serving.grams}`}
                    label={`${serving.label} · ${Math.round(serving.grams)} g`}
                    selected={Math.abs(serving.grams - grams) < 0.05}
                    onPress={() => {
                      setGrams(serving.grams);
                      setUnit('g');
                      setAmountKey((n) => n + 1);
                    }}
                  />
                ))}
              </View>
            </View>
          )}
          <Button height={50} labelSize={16} title={t('app.nutrition.addToLog')} onPress={add} disabled={!(grams > 0)} />
          <Button tone="plain" title={t('common.back')} onPress={() => setChosen(null)} />
        </View>
      </Sheet>
    );
  }

  const tabs: { value: Scope; label: string }[] = [
    { value: 'recent', label: t('nutrition.recent') },
    { value: 'favorites', label: t('nutrition.favorites') },
    ...(entryMode ? [{ value: 'custom' as const, label: t('nutrition.scope.custom') }] : []),
  ];

  return (
    <LogSheet
      visible={visible}
      closeLabel={t('common.close')}
      onClose={closeSheet}
      search={{ value: query, onChange: setQuery, placeholder: t('nutrition.search.placeholder') }}
      footer={entryMode ? <Button title={t('nutrition.manualMacro.button')} onPress={onQuickAdd} /> : undefined}>
      {searching ? (
        results.length ? (
          <>
            {mine.length ? (
              <>
                {heading(t('app.nutrition.yourFoods'))}
                <InsetList>{mine.map((candidate, i) => candidateRow(candidate, `${candidate.kind}-${candidate.name}`, i === mine.length - 1))}</InsetList>
              </>
            ) : null}
            {others.length ? (
              <>
                {heading(t('app.nutrition.suggestions'))}
                <InsetList>{others.map((candidate, i) => candidateRow(candidate, `${candidate.kind}-${candidate.name}`, i === others.length - 1))}</InsetList>
              </>
            ) : null}
          </>
        ) : (
          <>
            <View style={{ gap: space.xs, paddingVertical: space.lg }}>
              <Text variant="rowTitle">{t('nutrition.noMatchTitle', { query: query.trim() })}</Text>
              <Text variant="body" secondary>
                {t('nutrition.noMatchSub')}
              </Text>
            </View>
            {suggestions.length ? (
              <>
                {heading(t('app.nutrition.suggestions'))}
                <InsetList>{suggestions.map((candidate, i) => candidateRow(candidate, `sug-${candidate.name}`, i === suggestions.length - 1))}</InsetList>
              </>
            ) : null}
          </>
        )
      ) : (
        <>
          <ScopeTabs label={t('app.nutrition.scope')} value={scope} onChange={setScope} options={tabs} />
          {scope === 'custom' && entryMode ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('nutrition.custom.create')}
                onPress={onCreateFood}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: colors.card, borderRadius: 14 }}>
                <View style={{ width: 40, height: 40, borderRadius: 11, backgroundColor: colors.blue.tint, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon inner={icons.plus} color={colors.link} size={18} stroke={2.2} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: colors.link }}>{t('nutrition.custom.create')}</Text>
                  <Text secondary style={{ fontSize: 12 }}>
                    {t('nutrition.custom.createSub')}
                  </Text>
                </View>
              </Pressable>
              {customFoods.length === 0 ? (
                empty(t('nutrition.custom.empty'))
              ) : (
                <InsetList>
                  {customFoods.map((food, i) => (
                    <View key={`own-${food.id}`} style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <View style={{ flex: 1 }}>{candidateRow({ kind: 'custom', name: food.name, food }, `own-row-${food.id}`, i === customFoods.length - 1)}</View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${t('common.remove')} ${food.name}`}
                        hitSlop={space.sm}
                        onPress={() => Alert.alert(t('nutrition.deleteConfirm.title'), food.name, [{ text: t('common.cancel'), style: 'cancel' }, { text: t('common.remove'), style: 'destructive', onPress: () => onDeleteCustomFood(food.id) }])}
                        style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                        <Text variant="title" secondary>
                          ×
                        </Text>
                      </Pressable>
                    </View>
                  ))}
                </InsetList>
              )}
            </>
          ) : (
            <>
              {shown.length ? (
                <InsetList>{shown.map((candidate, i) => candidateRow(candidate, `${scope}-${candidate.kind}-${candidate.name}`, i === shown.length - 1))}</InsetList>
              ) : scope === 'favorites' ? (
                empty(t('nutrition.searchToAdd'))
              ) : null}
              {scope === 'recent' && suggestions.length ? (
                <>
                  {heading(t('app.nutrition.suggestions'))}
                  <InsetList>{suggestions.map((candidate, i) => candidateRow(candidate, `sug-${candidate.name}`, i === suggestions.length - 1))}</InsetList>
                </>
              ) : null}
            </>
          )}
        </>
      )}
    </LogSheet>
  );
}
