import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/i18n';
import { calorieRing, percentOf } from '@/logic/macros';
import type { Goals, Macros } from '@/logic/types';
import { Card, Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { gradients } from '@/ui/tokens';
import { Ring } from '@/ui/widgets';

/**
 * Today's Totals, as the website draws it: the two small buttons beside the title, the calorie ring with what is LEFT in the middle,
 * the three macros as compact tiles (icon chip, amount against goal, a gradient bar), and the "Analyze a food photo" button.
 */
export function TotalsCard({
  totals,
  goals,
  checkin,
  onCheckin,
  onEditGoals,
  onScan,
}: {
  totals: Macros;
  goals: Goals;
  /** 'ready': the weekly check-in can be done now; 'waiting': a coaching plan exists but it is not due; null: no plan, so no button. */
  checkin: 'ready' | 'waiting' | null;
  onCheckin: () => void;
  onEditGoals: () => void;
  onScan: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const ring = calorieRing(totals.calories, goals.calories);

  const macros = [
    { key: 'protein', label: t('common.protein'), value: totals.protein, goal: goals.protein, icon: icons.dumbbell, ink: colors.red.fill, chip: colors.red.tint, bar: [colors.red.fill, '#e8837b'] as const },
    { key: 'fat', label: t('common.fat'), value: totals.fat, goal: goals.fat, icon: icons.drop, ink: colors.amber.fill, chip: colors.amber.tint, bar: [colors.amber.fill, '#d4a85c'] as const },
    { key: 'carbs', label: t('common.carbs'), value: totals.carbs, goal: goals.carbs, icon: icons.wheat, ink: colors.green.fill, chip: colors.green.tint, bar: [colors.green.fill, '#5cc99a'] as const },
  ];

  return (
    <Card style={{ padding: 14, gap: 18, borderRadius: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={{ fontSize: 14, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>
          {t('nutrition.totals.title')}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {checkin ? (
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: checkin !== 'ready' }} disabled={checkin !== 'ready'} onPress={onCheckin} style={{ borderRadius: 999, overflow: 'hidden', opacity: checkin === 'ready' ? 1 : 0.5 }}>
              {checkin === 'ready' ? (
                <LinearGradient {...gradients.cta} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 12 }}>
                  <Icon inner={icons.checkSquare} color="#ffffff" size={16} />
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#ffffff' }}>{t('coaching.checkin.button')}</Text>
                </LinearGradient>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 999, backgroundColor: colors.bg }}>
                  <Icon inner={icons.checkSquare} color={colors.textSecondary} size={16} />
                  <Text secondary style={{ fontSize: 11, fontWeight: '700' }}>
                    {t('coaching.checkin.button')}
                  </Text>
                </View>
              )}
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" onPress={onEditGoals} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ fontSize: 12, fontWeight: '700' }}>{t('nutrition.totals.editGoals')}</Text>
          </Pressable>
        </View>
      </View>

      <View style={{ alignItems: 'center' }}>
        <Ring
          fill={ring.fill}
          size={168}
          stroke={14}
          color={ring.over ? colors.red.fill : colors.blue.fill}
          gradient={ring.over ? ['#e8837b', '#d1453b'] : ['#4d7ff5', '#2f66e8']}
          track={colors.bg}
          label={t('nutrition.totals.title')}>
          <Text testID="ring-remaining" style={{ fontSize: 25, fontWeight: '800', letterSpacing: -0.5, color: ring.over ? colors.ink.red : colors.text }}>
            {Math.abs(ring.remaining)}
          </Text>
          <Text secondary style={{ fontSize: 11, fontWeight: '700', letterSpacing: 1.3, textTransform: 'uppercase', marginTop: 2 }}>
            {ring.over ? t('nutrition.totals.kcalOver') : t('nutrition.totals.kcalLeft')}
          </Text>
          <Text secondary testID="ring-consumed" style={{ fontSize: 11, marginTop: 6 }}>
            {`${ring.consumed} / ${ring.goal}`}
          </Text>
        </Ring>
      </View>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {macros.map((macro) => (
          <View key={macro.key} accessible accessibilityLabel={`${macro.label} ${macro.value} / ${macro.goal} g`} style={{ flex: 1, minWidth: 0, backgroundColor: colors.bg, borderRadius: 14, paddingVertical: 9, paddingHorizontal: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <View style={{ width: 20, height: 20, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: macro.chip }}>
                <Icon inner={macro.icon} color={macro.ink} size={14} />
              </View>
              <Text secondary numberOfLines={1} style={{ flexShrink: 1, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.2, textTransform: 'uppercase' }}>
                {macro.label}
              </Text>
            </View>
            <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '800', letterSpacing: -0.13 }}>
              {macro.value}
              <Text secondary style={{ fontSize: 12, fontWeight: '600', letterSpacing: 0 }}>{`/${macro.goal}g`}</Text>
            </Text>
            <View style={{ marginTop: 10, height: 7, borderRadius: 999, backgroundColor: colors.border, overflow: 'hidden' }}>
              <LinearGradient colors={macro.bar} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ width: `${Math.max(0, Math.min(100, percentOf(macro.value, macro.goal)))}%`, height: '100%', borderRadius: 999 }} />
            </View>
          </View>
        ))}
      </View>

      <Pressable accessibilityRole="button" onPress={onScan} style={({ pressed }) => ({ borderRadius: 16, overflow: 'hidden', transform: [{ scale: pressed ? 0.98 : 1 }] })}>
        <LinearGradient {...gradients.cta} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 48, paddingHorizontal: 20 }}>
          <Icon inner={icons.camera} color="#ffffff" size={18} />
          <Text style={{ fontSize: 14, fontWeight: '700', color: '#ffffff' }}>{t('app.nutrition.analyzePhoto')}</Text>
        </LinearGradient>
      </Pressable>
    </Card>
  );
}
