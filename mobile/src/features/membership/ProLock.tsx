import { useRouter } from 'expo-router';

import { useTranslation, type TranslationKey } from '@/i18n';
import { Button, Card, Text } from '@/ui/components';

/** In place of a Pro-only feature, for an account the server says is free. */
export function ProLock({ message }: { message: TranslationKey }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Card style={{ padding: 18, gap: 12 }}>
      <Text accessibilityRole="header" style={{ fontSize: 15, fontWeight: '800' }}>
        {t('app.pro.title')}
      </Text>
      <Text variant="body" secondary>
        {t(message)}
      </Text>
      <Button title={t('app.pro.see')} onPress={() => router.push('/pro')} />
    </Card>
  );
}

/** Under a "you've reached your limit" message: the way to a higher one. `onOpen` closes a sheet that would sit over it. */
export function UpgradeLink({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Button
      tone="plain"
      title={t('app.pro.upgrade')}
      onPress={() => {
        onOpen?.();
        router.push('/pro');
      }}
    />
  );
}
