/** Small building blocks shared by the daily-loop screens: a bottom sheet, a progress bar and ring, a segmented control, chips. */
import { useContext, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

import { Text } from './components';
import { Icon, icons } from './Icon';
import { useTheme } from './theme';
import { radius, shadow, space } from './tokens';

/**
 * A page sheet (the iOS card that slides up over the screen). Its own Done button closes it; content scrolls.
 * With `fit` it is only as tall as its content (up to 92% of the screen) and rises from the bottom over a dim, for a sheet with little in it.
 */
export function Sheet({ visible, title, closeLabel, onClose, fit, children }: { visible: boolean; title: string; closeLabel: string; onClose: () => void; fit?: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  // The context rather than the hook: the hook throws outside a provider, and this sheet is happy with no inset.
  const insets = useContext(SafeAreaInsetsContext) ?? { bottom: 0 };
  const header = (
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
  );
  const body = (
    <ScrollView style={fit ? { flexGrow: 0 } : undefined} contentContainerStyle={{ padding: space.lg, paddingTop: 0, paddingBottom: space.lg + (fit ? insets.bottom : 0), gap: space.md }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {children}
    </ScrollView>
  );
  if (fit) {
    return (
      <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <View style={{ backgroundColor: colors.bg, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, maxHeight: '92%', overflow: 'hidden' }}>
            {header}
            {body}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  }
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        {body}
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
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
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
        />
      </Svg>
      {children}
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label, compact }: { options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void; label?: string; /** The website's settings switch: sized to its labels and sitting beside its caption, not stretched across the card. */ compact?: boolean }) {
  const { colors, scheme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', backgroundColor: colors.bg, borderRadius: radius.pill, padding: compact ? 3 : 3, ...(compact ? { borderWidth: 1, borderColor: colors.border, alignSelf: 'flex-end' } : null) }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{ flex: compact ? undefined : 1, minHeight: compact ? 44 : 40, paddingHorizontal: compact ? 13 : 0, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: selected ? (scheme === 'dark' ? '#ffffff' : colors.card) : 'transparent', ...(selected && scheme === 'light' ? shadow.light : {}) }}>
            <Text style={{ fontSize: compact ? 12 : 12.5, fontWeight: '700', color: selected ? (scheme === 'dark' ? '#101114' : colors.text) : colors.textSecondary }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, onPress, selected, style, small }: { label: string; onPress: () => void; selected?: boolean; style?: StyleProp<ViewStyle>; /** The website's compact filter chip (12px, 33 high). */ small?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={[{ minHeight: small ? 33 : 40, paddingHorizontal: small ? 16 : 18, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: selected ? '#2f66e8' : colors.bg, borderWidth: 1, borderColor: selected ? '#2f66e8' : colors.border }, style]}>
      <Text style={{ fontSize: small ? 12 : 15, fontWeight: '700', color: selected ? '#ffffff' : colors.text }}>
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

/**
 * The website's logging sheet (`.log-sheet`): a card that rises from the bottom with a grabber, a pill search field and a round close
 * button on top, then the list. `footer` stays pinned under the list (the website's sticky "Quick add"). No scrim of its own beyond a dim.
 */
export function LogSheet({
  visible,
  onClose,
  closeLabel,
  search,
  title,
  footer,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  closeLabel: string;
  /** The search field in the head; leave out for a sheet that only has a title. */
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  title?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  // The context rather than the hook: the hook throws outside a provider, and this sheet is happy with no inset.
  const insets = useContext(SafeAreaInsetsContext) ?? { bottom: 0 };
  const [focused, setFocused] = useState(false);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel={closeLabel} onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' }} />
        <View style={{ backgroundColor: colors.card, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, maxHeight: '92%', overflow: 'hidden' }}>
          <View style={{ alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: colors.border, marginTop: 9, marginBottom: 3 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 14 }}>
            {search ? (
              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  backgroundColor: colors.bg,
                  borderWidth: 1,
                  borderColor: focused ? colors.blue.fill : colors.border,
                  borderRadius: radius.pill,
                  paddingHorizontal: 16,
                  minHeight: 46,
                }}>
                <Icon inner={icons.search} color={focused ? colors.link : colors.textSecondary} size={16} />
                <TextInput
                  accessibilityLabel={search.placeholder}
                  placeholder={search.placeholder}
                  placeholderTextColor={colors.textSecondary}
                  autoCorrect={false}
                  returnKeyType="search"
                  value={search.value}
                  onChangeText={search.onChange}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  style={[{ flex: 1, minWidth: 0, color: colors.text, fontSize: 16, paddingVertical: 10 }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null]}
                />
              </View>
            ) : (
              <Text variant="title" accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: 20, fontWeight: '800' }}>
                {title}
              </Text>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
              <Icon inner={icons.close} color={colors.textSecondary} size={18} />
            </Pressable>
          </View>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 2, paddingBottom: footer ? 8 : 20 + insets.bottom, gap: 12 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {children}
          </ScrollView>
          {footer ? <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12 + insets.bottom, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border }}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The website's `.ex-scope-seg` / `.nl-scope-seg`: a small segmented control on a soft track, the chosen segment raised. */
export function ScopeTabs<T extends string>({ options, value, onChange, label }: { options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void; label?: string }) {
  const { colors, scheme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', gap: 2, backgroundColor: colors.sidebarActive, borderRadius: 9, padding: 2 }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{ flex: 1, minHeight: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: selected ? (scheme === 'dark' ? '#38383a' : colors.card) : 'transparent', ...(selected && scheme === 'light' ? shadow.light : {}) }}>
            <Text style={{ fontSize: 13, fontWeight: selected ? '700' : '500', color: selected ? colors.text : colors.textSecondary }}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The website's favourite heart: outline until chosen, then a filled red one. */
export function FavHeart({ on, onPress, label, size = 18 }: { on: boolean; onPress: () => void; label: string; size?: number }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={onPress} hitSlop={8} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
      <Icon inner={icons.heartSym} color={on ? colors.red.fill : colors.textSecondary} size={size} filled={on} />
    </Pressable>
  );
}

/** An iOS-style inset list: one rounded card, hairlines between rows. */
export function InsetList({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={{ backgroundColor: colors.card, borderRadius: radius.md, overflow: 'hidden' }}>{children}</View>;
}

/** One row of an `InsetList`: a hairline under it unless it is the last. */
export function InsetRow({ children, onPress, label, last }: { children: ReactNode; onPress?: () => void; label?: string; last?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingLeft: 10, paddingRight: 4, minHeight: 56, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, backgroundColor: pressed ? colors.sidebarActive : 'transparent' })}>
      {children}
    </Pressable>
  );
}
