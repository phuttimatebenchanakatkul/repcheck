import { useState } from 'react';
import { View } from 'react-native';

import { useExerciseFavorites, useCustomExercises } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { defaultSuggestions, exerciseByName, searchExercises } from '@/logic/workouts';
import { MascotEmpty } from '@/ui/Mascot';
import { useTheme } from '@/ui/theme';
import { Text } from '@/ui/components';
import { ExerciseIcon } from '@/ui/pictures';
import { space } from '@/ui/tokens';
import { InsetList, InsetRow, LogSheet } from '@/ui/widgets';

const SECTION_LIMIT = 8;

/**
 * Choose the exercise a clip shows. The server grades any name, so the person's own exercises are offered beside the library's. With
 * nothing typed: what was analyzed lately, favourites, then a starter set; typing searches the library.
 */
export function ExerciseSheet({ visible, recent, onPick, onClose }: { visible: boolean; recent: readonly string[]; onPick: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const favorites = useExerciseFavorites().data;
  const custom = useCustomExercises().data;
  const customNames = custom.map((e) => e.name);
  const known = (name: string) => exerciseByName(name) !== undefined || customNames.includes(name);

  const typed = query.trim();
  const results = typed ? searchExercises(typed, new Set(favorites), customNames) : [];
  const sections = typed
    ? []
    : [
        { key: 'recent', title: t('analyze.recent'), items: recent.slice(0, SECTION_LIMIT) },
        { key: 'favorites', title: t('nutrition.favorites'), items: favorites.filter(known).slice(0, SECTION_LIMIT) },
        { key: 'suggested', title: t('workouts.suggestedTitle'), items: defaultSuggestions(6) },
      ].filter((section) => section.items.length > 0);

  const pick = (name: string) => {
    setQuery('');
    onPick(name);
  };
  const close = () => {
    setQuery('');
    onClose();
  };

  const row = (name: string, key: string) => (
    <InsetRow key={key} onPress={() => pick(name)} label={name}>
      <ExerciseIcon name={name} emoji={custom.find((e) => e.name === name)?.emoji} size={32} />
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>
        {name}
      </Text>
    </InsetRow>
  );

  return (
    <LogSheet visible={visible} closeLabel={t('common.close')} onClose={close} search={{ value: query, onChange: setQuery, placeholder: t('analyze.searchPlaceholder') }}>
      {typed ? (
        results.length > 0 ? (
          <InsetList>{results.map((name) => row(name, name))}</InsetList>
        ) : (
          <MascotEmpty pose="lift" inSheet surface={colors.card} title={t('analyze.noMatch', { query: '{query}' })} query={typed} />
        )
      ) : (
        sections.map((section) => (
          <View key={section.key} style={{ gap: space.sm }}>
            <Text variant="eyebrow" secondary accessibilityRole="header">
              {section.title}
            </Text>
            <InsetList>{section.items.map((name) => row(name, `${section.key}-${name}`))}</InsetList>
          </View>
        ))
      )}
    </LogSheet>
  );
}
