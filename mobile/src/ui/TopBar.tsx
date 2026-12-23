import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { useTranslation } from '@/i18n';

import { Text } from './components';
import { useTheme } from './theme';

/** The signed-in person's name, or '' with no provider above (a bare render in a test): the circle then shows nothing instead of crashing. */
function accountName(): string {
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- useAuth only reads one context; it throws, never suspends, when there is no provider
    const { state } = useAuth();
    return state.status === 'ready' ? (state.profile.name ?? '') : '';
  } catch {
    return '';
  }
}

/**
 * The website's page header (`.topbar`): the page title on the left, the account's initial in a blue circle on the right, which opens
 * Settings (the website's circle went to Settings > Account the same way).
 */
export function TopBar({ title }: { title: string }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const name = accountName();
  const initial = (Array.from(name.trim())[0] ?? '').toUpperCase();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: 4, paddingTop: 4, marginBottom: 4 }}>
      <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: 19, fontWeight: '800', letterSpacing: -0.57 }}>
        {title}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('nav.settings')}
        onPress={() => router.push('/settings')}
        style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.blue.tint, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginLeft: 12 }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.ink.blue }}>{initial}</Text>
      </Pressable>
    </View>
  );
}
