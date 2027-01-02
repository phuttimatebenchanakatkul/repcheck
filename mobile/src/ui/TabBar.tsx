import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useMemo, useState } from 'react';
import { Animated, PanResponder, Pressable, View } from 'react-native';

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

export const TAB_BAR_HEIGHT = 58;
const SIDE = 12;
const PAD = 4;

/**
 * The bottom bar: six tabs floating over the page on Apple's glass, with a bubble that can be dragged along to another tab, as iOS's
 * own bar does. It is drawn here because that bar holds five tabs and folds a sixth into "More". The bubble is black on light, white on dark.
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { colors, scheme } = useTheme();
  const [width, setWidth] = useState(0);
  const [dragged, setDragged] = useState<number | null>(null);
  const [x] = useState(() => new Animated.Value(0));
  const count = state.routes.length;
  const item = width > 0 ? (width - PAD * 2) / count : 0;
  const shown = dragged ?? state.index;
  const glass = isLiquidGlassAvailable?.() ?? false;

  useEffect(() => {
    if (dragged === null) Animated.spring(x, { toValue: state.index * item, useNativeDriver: true, bounciness: 7 }).start();
  }, [dragged, state.index, item, x]);

  const pan = useMemo(() => {
    const at = (pageX: number) => Math.min(Math.max(pageX - SIDE - PAD - item / 2, 0), item * (count - 1));
    const follow = (pageX: number) => {
      x.setValue(at(pageX));
      setDragged(Math.round(at(pageX) / (item || 1)));
    };
    return PanResponder.create({
      // A tap stays with the tab under it; only a sideways drag takes the bubble.
      onMoveShouldSetPanResponderCapture: (_event, gesture) => item > 0 && Math.abs(gesture.dx) > 8,
      onPanResponderMove: (_event, gesture) => follow(gesture.moveX),
      onPanResponderRelease: (_event, gesture) => {
        const route = state.routes[Math.round(at(gesture.moveX) / (item || 1))];
        setDragged(null);
        if (route) navigateToTab(route.key);
      },
      onPanResponderTerminate: () => setDragged(null),
    });
  }, [item, count, x, state.routes, navigateToTab]);

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: SIDE, right: SIDE, bottom: Math.max(insets.bottom - 6, 8) }}>
      <GlassView
        isInteractive
        glassEffectStyle="regular"
        colorScheme={scheme}
        style={[{ borderRadius: radius.pill, height: TAB_BAR_HEIGHT, padding: PAD }, glass ? null : [{ backgroundColor: scheme === 'dark' ? 'rgba(28,28,30,0.94)' : 'rgba(255,255,255,0.94)' }, shadow[scheme]]]}>
        <View accessibilityRole="tablist" onLayout={(event) => setWidth(event.nativeEvent.layout.width + PAD * 2)} style={{ flex: 1, flexDirection: 'row' }} {...pan.panHandlers}>
          {item > 0 ? <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: item, borderRadius: radius.pill, backgroundColor: colors.text, transform: [{ translateX: x }] }} /> : null}
          {state.routes.map((route, index) => {
            const selected = state.index === index;
            const label = descriptors[route.key].options.title ?? route.name;
            // Until the bar has been measured there is no bubble, so the selected tab keeps the plain colour.
            const color = index === shown && item > 0 ? colors.card : colors.text;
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
                style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
                <SymbolView name={TAB_ICONS[route.name]} size={20} tintColor={color} />
                <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontSize: 10, fontWeight: '600', color }}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </GlassView>
    </View>
  );
}
