import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { Pressable, View } from 'react-native';

import { Text } from './components';
import { useTheme } from './theme';
import { radius, shadow } from './tokens';

const TAB_ICONS: Record<string, SFSymbol> = {
  index: 'house.fill',
  workouts: 'dumbbell.fill',
  analyze: 'video.fill',
  nutrition: 'fork.knife',
  hyrox: 'stopwatch.fill',
  coach: 'bubble.left.fill',
};

/**
 * The bottom bar: six tabs in a floating pill. It is drawn here and not by iOS, whose own tab bar holds five and folds a sixth into
 * "More". It follows the app's theme, and the selected tab is a solid black pill on light, a white one on dark.
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { colors, scheme } = useTheme();
  return (
    <View style={{ backgroundColor: colors.bg, paddingHorizontal: 10, paddingTop: 4, paddingBottom: Math.max(insets.bottom - 6, 8) }}>
      <View accessibilityRole="tablist" style={[{ flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.pill, padding: 4 }, shadow[scheme]]}>
        {state.routes.map((route, index) => {
          const selected = state.index === index;
          const label = descriptors[route.key].options.title ?? route.name;
          const color = selected ? colors.card : colors.textSecondary;
          const press = () => {
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!selected && !event.defaultPrevented) navigateToTab(route.key);
          };
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={press}
              style={{ flex: 1, height: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: selected ? colors.text : 'transparent' }}>
              <SymbolView name={TAB_ICONS[route.name]} size={20} tintColor={color} />
              <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontSize: 10, fontWeight: '600', color }}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
