import { useState } from 'react';
import { Pressable, View } from 'react-native';

import type { CustomExercise } from '@/api/endpoints';
import { useTranslation } from '@/i18n';
import type { CustomExerciseMode } from '@/logic/types';
import { defaultSuggestions, exerciseByName, searchExercises } from '@/logic/workouts';
import { Button, ErrorText, Field, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { ExerciseIcon } from '@/ui/pictures';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';
import { FavHeart, InsetList, InsetRow, LogSheet, ScopeTabs, Segmented, Sheet } from '@/ui/widgets';

const RECENT_LIMIT = 6;

type Scope = 'all' | 'favorites' | 'recent';

export function emojiForExercise(name: string, custom: readonly CustomExercise[]): string {
  return custom.find((e) => e.name === name)?.emoji || exerciseByName(name)?.emoji || '💪';
}

/**
 * The "Log an exercise" sheet, as on the website: a search pill and close button on top, then All / Favorites / Recent. "All" is the person's
 * favourites, then their own exercises, then today's plan (or a starter set), then what they did lately, each once. Typing searches their own
 * exercises and the library, favourites first. A tap logs it; the heart keeps it among the favourites.
 */
export function ExercisePicker({
  visible,
  plan,
  favorites,
  customExercises,
  recent,
  onPick,
  onToggleFavorite,
  onCreate,
  onClose,
}: {
  visible: boolean;
  /** Today's plan: its day's label and exercises, or null. */
  plan: { label: string; exercises: readonly string[] } | null;
  favorites: readonly string[];
  customExercises: readonly CustomExercise[];
  recent: readonly string[];
  onPick: (name: string) => void;
  onToggleFavorite: (name: string, on: boolean) => void;
  onCreate: (name?: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const favoriteSet = new Set(favorites);
  const customNames = customExercises.map((e) => e.name);
  const known = (name: string) => exerciseByName(name) !== undefined || customNames.includes(name);

  const searching = query.trim().length > 0;
  const results = searching ? searchExercises(query, favoriteSet, customNames) : [];
  const recentNames = recent.filter(known).slice(0, RECENT_LIMIT);
  const names = (() => {
    if (scope === 'favorites') return favorites.filter(known);
    if (scope === 'recent') return recentNames;
    const suggested = plan && plan.exercises.length ? plan.exercises.filter(known) : defaultSuggestions(6);
    return [...new Set([...favorites.filter(known), ...customNames, ...suggested, ...recentNames])];
  })();

  const close = () => {
    setQuery('');
    setScope('all');
    onClose();
  };
  const pick = (name: string) => {
    setQuery('');
    setScope('all');
    onPick(name);
  };

  const row = (name: string, key: string, last: boolean) => {
    const favorite = favoriteSet.has(name);
    return (
      <InsetRow key={key} onPress={() => pick(name)} label={name} last={last}>
        <ExerciseIcon name={name} emoji={customExercises.find((e) => e.name === name)?.emoji} size={32} />
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>
          {name}
        </Text>
        <FavHeart on={favorite} label={`${favorite ? t('app.nutrition.unfavorite') : t('app.nutrition.favorite')}: ${name}`} onPress={() => onToggleFavorite(name, !favorite)} />
      </InsetRow>
    );
  };

  const create = (name?: string, label?: string) => (
    <Pressable accessibilityRole="button" onPress={() => onCreate(name)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 10 }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: colors.blue.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon inner={icons.plus} color="#ffffff" size={14} stroke={2.4} />
      </View>
      <Text style={{ fontSize: 14, fontWeight: '500', color: colors.link }}>{label ?? t('workouts.create.button')}</Text>
    </Pressable>
  );

  return (
    <LogSheet visible={visible} closeLabel={t('common.close')} onClose={close} search={{ value: query, onChange: setQuery, placeholder: t('workouts.search.placeholder') }}>
      {searching ? (
        results.length > 0 ? (
          <InsetList>{results.map((name, i) => row(name, `result-${name}`, i === results.length - 1))}</InsetList>
        ) : (
          <View style={{ gap: space.xs, paddingVertical: space.md }}>
            <Text variant="rowTitle">{t('workouts.search.noMatchTitle', { query: query.trim() })}</Text>
            <Text variant="body" secondary>
              {t('workouts.search.noMatchSub')}
            </Text>
          </View>
        )
      ) : (
        <>
          <ScopeTabs
            value={scope}
            onChange={setScope}
            options={[
              { value: 'all', label: t('nutrition.scope.all') },
              { value: 'favorites', label: t('nutrition.favorites') },
              { value: 'recent', label: t('analyze.recent') },
            ]}
          />
          <InsetList>
            {names.length > 0 ? (
              names.map((name) => row(name, `${scope}-${name}`, false))
            ) : (
              <Text variant="body" secondary style={{ padding: 12 }}>
                {t('workouts.emptyScope')}
              </Text>
            )}
            {create()}
          </InsetList>
        </>
      )}
      {searching && !customNames.includes(query.trim()) ? create(query.trim(), t('workouts.create.buttonNamed', { name: query.trim() })) : null}
    </LogSheet>
  );
}

// -- a custom exercise ------------------------------------------------------------------------------------------------------------------

const MODES: readonly { value: CustomExerciseMode; label: 'workouts.create.modeBoth' | 'workouts.create.modeEach' | 'workouts.create.modeEither'; sub: 'workouts.create.modeBothSub' | 'workouts.create.modeEachSub' | 'workouts.create.modeEitherSub' }[] = [
  { value: 'both', label: 'workouts.create.modeBoth', sub: 'workouts.create.modeBothSub' },
  { value: 'each', label: 'workouts.create.modeEach', sub: 'workouts.create.modeEachSub' },
  { value: 'either', label: 'workouts.create.modeEither', sub: 'workouts.create.modeEitherSub' },
];

function CustomExerciseForm({ initialName, existing, onCreate }: { initialName: string; existing: readonly string[]; onCreate: (input: { name: string; emoji?: string; mode: CustomExerciseMode }) => Promise<void> }) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const [emoji, setEmoji] = useState('');
  const [mode, setMode] = useState<CustomExerciseMode>('both');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return setError(t('workouts.create.nameRequired'));
    if (existing.some((n) => n.toLowerCase() === trimmed.toLowerCase())) return setError(t('workouts.create.duplicate'));
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name: trimmed, emoji: emoji.trim() || undefined, mode });
    } catch (e) {
      setError(e instanceof Error && (e as { status?: number }).status ? e.message : t('workouts.create.failed'));
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: space.md }}>
      <Field label={t('workouts.create.nameLabel')} placeholder={t('workouts.create.namePlaceholder')} value={name} onChangeText={setName} autoCapitalize="words" />
      <Field label={t('workouts.create.emojiLabel')} value={emoji} onChangeText={setEmoji} maxLength={8} />
      <Text variant="eyebrow" secondary>
        {t('workouts.create.modeLabel')}
      </Text>
      <Segmented value={mode} onChange={setMode} options={MODES.map((m) => ({ value: m.value, label: t(m.label) }))} />
      <Text variant="caption" secondary>
        {t(MODES.find((m) => m.value === mode)?.sub ?? 'workouts.create.modeBothSub')}
      </Text>
      <ErrorText>{error}</ErrorText>
      <Button title={t('workouts.create.save')} onPress={() => void submit()} loading={busy} />
    </View>
  );
}

export function CustomExerciseSheet({
  visible,
  initialName,
  existing,
  onCreate,
  onClose,
}: {
  visible: boolean;
  initialName: string;
  /** Names already taken (the person's own exercises). */
  existing: readonly string[];
  onCreate: (input: { name: string; emoji?: string; mode: CustomExerciseMode }) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Sheet visible={visible} title={t('workouts.create.button')} closeLabel={t('common.close')} onClose={onClose}>
      <CustomExerciseForm initialName={initialName} existing={existing} onCreate={onCreate} />
    </Sheet>
  );
}
