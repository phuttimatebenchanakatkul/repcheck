/** The website's pictures for exercises and foods: its illustrated icons where it has one, the emoji where it does not. */
import { Image, View } from 'react-native';

import { EXERCISE_ICONS } from '@/data/exerciseIcons';
import { CUSTOM_FOOD_ICON_IMAGES, FOOD_IMAGES } from '@/data/foodImages';
import { iconForFood } from '@/logic/foodIcon';
import { exerciseByName } from '@/logic/workouts';

import { Text } from './components';
import { useTheme } from './theme';

/** The website's `.ex-modal-result-icon`: a rounded tile holding the exercise's illustration (or its emoji). */
export function ExerciseIcon({ name, emoji, size = 32, radius = 8, tile }: { name: string; emoji?: string | null; size?: number; radius?: number; /** The tile colour; the page background by default. */ tile?: string }) {
  const { colors } = useTheme();
  const picture = EXERCISE_ICONS[name];
  const glyph = emoji || exerciseByName(name)?.emoji || '💪';
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: radius, backgroundColor: tile ?? colors.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {picture && !emoji ? <Image source={picture} resizeMode="contain" style={{ width: size, height: size }} /> : <Text style={{ fontSize: size * 0.5 }}>{glyph}</Text>}
    </View>
  );
}

/** The website's `.nl-food-row-icon`: a rounded tile holding the food's picture, or its emoji when it has none. */
export function FoodIcon({ name, emoji, size = 40, radius = 11, round, tile }: { name: string; emoji?: string | null; size?: number; radius?: number; /** A round picture, as in a logged entry's row. */ round?: boolean; tile?: string }) {
  const { colors } = useTheme();
  // A custom food's stored icon is an emoji, or (from the website) the slug of one of its pictures.
  const picture = emoji ? CUSTOM_FOOD_ICON_IMAGES[emoji] : FOOD_IMAGES[name];
  const r = round ? size / 2 : radius;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: r, backgroundColor: tile ?? colors.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {picture ? <Image source={picture} resizeMode="cover" style={{ width: size, height: size, borderRadius: r }} /> : <Text style={{ fontSize: size * 0.52 }}>{emoji && !CUSTOM_FOOD_ICON_IMAGES[emoji] ? emoji : iconForFood(name)}</Text>}
    </View>
  );
}
