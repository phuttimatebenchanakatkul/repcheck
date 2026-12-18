/** Small building blocks shared by the daily-loop screens: a bottom sheet, a progress bar and ring, a segmented control, chips. */
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

import { Text } from './components';
import { useTheme } from './theme';
import { radius, shadow, space } from './tokens';

/** A page sheet (the iOS card that slides up over the screen). Its own Done button closes it; content scrolls. */
export function Sheet({ visible, title, closeLabel, onClose, children }: { visible: boolean; title: string; closeLabel: string; onClose: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space.lg, gap: space.md }}>
          <Text variant="title" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={1}>
            {title}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} hitSlop={space.md} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text variant="rowTitle" style={{ color: colors.link }}>
              {closeLabel}
            </Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: space.lg, paddingTop: 0, gap: space.md }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** A horizontal bar filled `percent` (0..100) of its width. */
export function Bar({ percent, color, label }: { percent: number; color: string; label?: string }) {
  const { colors } = useTheme();
  const now = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now }}
      style={{ height: 8, borderRadius: radius.pill, backgroundColor: colors.border, overflow: 'hidden' }}>
      <View style={{ width: `${now}%`, height: '100%', borderRadius: radius.pill, backgroundColor: color }} />
    </View>
  );
}

/** A ring filled `fill` (0..1) clockwise from the top, with `children` in the middle. */
export function Ring({ fill, size = 132, stroke = 12, color, gradient, track, children, label }: { fill: number; size?: number; stroke?: number; color: string; /** The website's ring fades between two colours around the circle. */ gradient?: readonly [string, string]; /** The unfilled part of the circle (the border colour when not given). */ track?: string; children?: ReactNode; label?: string }) {
  const { colors } = useTheme();
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fill) ? fill : 0));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        {gradient ? (
          <Defs>
            <LinearGradient id="ring-gradient" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={gradient[0]} />
              <Stop offset="1" stopColor={gradient[1]} />
            </LinearGradient>
          </Defs>
        ) : null}
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track ?? colors.border} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={gradient ? 'url(#ring-gradient)' : color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {children}
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void; label?: string }) {
  const { colors, scheme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', backgroundColor: colors.bg, borderRadius: radius.pill, padding: 3 }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{ flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: selected ? (scheme === 'dark' ? '#ffffff' : colors.card) : 'transparent', ...(selected && scheme === 'light' ? shadow.light : {}) }}>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: selected ? (scheme === 'dark' ? '#101114' : colors.text) : colors.textSecondary }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, onPress, selected, style }: { label: string; onPress: () => void; selected?: boolean; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={[{ minHeight: 36, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: selected ? colors.green.tint : colors.card, borderWidth: 1, borderColor: selected ? colors.green.fill : colors.border }, style]}>
      <Text variant="label" style={{ color: selected ? colors.ink.green : colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A pressable row that reads as one control to a screen reader. */
export function Row({ children, onPress, label, selected, style }: { children: ReactNode; onPress?: () => void; label?: string; selected?: boolean; style?: StyleProp<ViewStyle> }) {
  const { colors, scheme } = useTheme();
  const base: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, padding: space.md, backgroundColor: colors.card, borderRadius: 18, ...(selected === undefined ? shadow[scheme] : { borderWidth: 1.5, borderColor: colors.border }) };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress} style={({ pressed }) => [base, { opacity: pressed ? 0.8 : 1 }, style]}>
      {children}
    </Pressable>
  );
}
