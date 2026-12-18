import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { useTranslation } from '@/i18n';

import { Text } from './components';
import { useTheme } from './theme';

/**
 * The website's page header (`.topbar`): the page title on the left, the account's initial in a blue circle on the right, which opens
 * Settings (the website's circle went to Settings > Account the same way).
 */
export function TopBar({ title }: { title: string }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const { state } = useAuth();
  const name = state.status === 'ready' ? state.profile.name : '';
  const initial = (Array.from(name.trim())[0] ?? '').toUpperCase();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, paddingTop: 4, marginBottom: 4 }}>
      <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: 28, fontWeight: '800', letterSpacing: -0.84 }}>
        {title}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('nav.settings')}
        onPress={() => router.push('/settings')}
        style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.blue.tint, alignItems: 'center', justifyContent: 'center', marginLeft: 12 }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.ink.blue }}>{initial}</Text>
      </Pressable>
    </View>
  );
}
