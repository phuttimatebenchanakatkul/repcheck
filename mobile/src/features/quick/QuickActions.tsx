import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { signOut } from '@/auth/actions';
import { useSettings } from '@/data/hooks';
import { useTranslation } from '@/i18n';
import { toIsoDate } from '@/logic/dates';
import { getSupabase } from '@/supabase/client';
import { Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { gradients, radius } from '@/ui/tokens';

import { WeightForm } from '../history/WeightForm';

type Pane = 'actions' | 'more' | 'weight';

/** The website's tile (`.qa-tile`): a rounded row, the icon and the title on the left, a chevron on the right. */
function Tile({ icon, title, onPress, chevron = true }: { icon: keyof typeof icons; title: string; onPress: () => void; chevron?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: 18,
        borderRadius: 18,
        backgroundColor: colors.sidebarActive,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexShrink: 1 }}>
        <Icon inner={icons[icon]} color={colors.text} size={20} stroke={1.8} />
        <Text numberOfLines={1} style={{ fontSize: 17, fontWeight: '700', letterSpacing: -0.17, flexShrink: 1 }}>
          {title}
        </Text>
      </View>
      {chevron ? <Icon inner={icons.chevronRight} color={colors.textSecondary} size={16} /> : null}
    </Pressable>
  );
}

/**
 * The website's floating "+" and the sheet it opens: the fastest way to the things done most (scan a meal, analyze a lift, log a weight,
 * scan a barcode, the challenges), with the rest one step further under "More options". It floats over the tab bar, never replacing it.
 */
export function QuickActions() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const units = useSettings().data.units;
  const [open, setOpen] = useState(false);
  const [pane, setPane] = useState<Pane>('actions');

  const close = () => {
    setOpen(false);
    setPane('actions');
  };
  const go = (href: Parameters<typeof router.navigate>[0]) => {
    close();
    router.navigate(href);
  };
  const push = (href: Parameters<typeof router.push>[0]) => {
    close();
    router.push(href);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('mobile.quickActions')}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({ position: 'absolute', right: 16, bottom: insets.bottom + 64, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
        <LinearGradient {...gradients.cta} style={{ width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', shadowColor: '#2f66e8', shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
          <Icon inner={icons.plus} color="#ffffff" size={26} stroke={2.4} />
        </LinearGradient>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable accessibilityLabel={t('common.close')} onPress={close} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }} />
        <View style={{ backgroundColor: colors.card, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingTop: 10, paddingHorizontal: 16, paddingBottom: 18 + insets.bottom, maxHeight: '88%' }}>
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 12 }} />
          <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
            {pane === 'actions' ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 4, marginTop: 2, marginBottom: 16 }}>
                  <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '800', letterSpacing: -0.3 }}>
                    {t('mobile.quickActions')}
                  </Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={close} style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon inner={icons.close} color={colors.textSecondary} size={15} />
                  </Pressable>
                </View>
                <View style={{ gap: 10 }}>
                  <Tile icon="camera" title={t('mobile.scanMeal')} onPress={() => go({ pathname: '/nutrition', params: { quick: 'scan' } })} />
                  <Tile icon="pulse" title={t('mobile.analyzeLift')} onPress={() => go('/analyze')} />
                  <Tile icon="barChart" title={t('mobile.logWeight')} onPress={() => setPane('weight')} />
                  <Tile icon="barcode" title={t('mobile.scanBarcode')} onPress={() => go({ pathname: '/nutrition', params: { quick: 'barcode' } })} />
                  <Tile icon="trophy" title={t('mobile.challenges')} onPress={() => push('/challenges')} />
                </View>
                <Pressable accessibilityRole="button" onPress={() => setPane('more')} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, padding: 12, marginTop: 10 }}>
                  <Text secondary style={{ fontSize: 12.5, fontWeight: '600' }}>
                    {t('mobile.moreOptions')}
                  </Text>
                  <Icon inner={icons.chevronRight} color={colors.textSecondary} size={14} />
                </Pressable>
              </>
            ) : null}

            {pane === 'more' ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2, marginBottom: 12 }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => setPane('actions')} style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon inner={icons.chevronLeft} color={colors.textSecondary} size={15} />
                  </Pressable>
                  <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '800', letterSpacing: -0.27 }}>
                    {t('mobile.more')}
                  </Text>
                </View>
                <View style={{ gap: 10 }}>
                  <Tile icon="stopwatch" title={t('nav.hyrox')} onPress={() => push('/hyrox')} />
                  <Tile icon="friends" title={t('nav.friends')} onPress={() => push('/friends')} />
                  <Tile icon="settings" title={t('nav.settings')} onPress={() => push('/settings')} />
                  <Tile icon="logOut" title={t('settings.logout.title')} chevron={false} onPress={() => void signOut(getSupabase())} />
                </View>
              </>
            ) : null}

            {pane === 'weight' ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2, marginBottom: 12 }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => setPane('actions')} style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon inner={icons.chevronLeft} color={colors.textSecondary} size={15} />
                  </Pressable>
                  <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '800', letterSpacing: -0.27 }}>
                    {t('mobile.logWeight')}
                  </Text>
                </View>
                <WeightForm day={toIsoDate(new Date())} units={units} />
                <Pressable accessibilityRole="button" onPress={() => push('/weight')} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.link }}>{t('app.history.viewHistory')}</Text>
                </Pressable>
              </>
            ) : null}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={close} style={{ marginTop: 12, padding: 15, borderRadius: 18, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center' }}>
            <Text style={{ fontSize: 15, fontWeight: '700' }}>{t('common.cancel')}</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}
