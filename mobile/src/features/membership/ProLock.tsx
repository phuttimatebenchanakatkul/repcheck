import { useRouter } from 'expo-router';
import { useState } from 'react';

import { useTranslation, type TranslationKey } from '@/i18n';
import { Button, Card, Text } from '@/ui/components';
import { Sheet } from '@/ui/widgets';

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

/**
 * Under a "you've reached your limit" message: the way to a higher one. A bottom sheet rises with the offer as soon as this appears,
 * and the button stays behind for after it is closed. It is drawn here, inside whatever is on screen, because iOS will not show a
 * modal from outside one that is already up. `onOpen` closes a sheet that would sit over the Pro screen.
 */
export function UpgradeLink({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [offering, setOffering] = useState(true);
  const open = () => {
    setOffering(false);
    onOpen?.();
    router.push('/pro');
  };
  return (
    <>
      <Button tone="plain" title={t('app.pro.upgrade')} onPress={open} />
      <Sheet fit visible={offering} title={t('app.pro.title')} closeLabel={t('app.pro.limit.later')} onClose={() => setOffering(false)}>
        <Text variant="body">{t('app.pro.limit.body')}</Text>
        <Button title={t('app.pro.see')} onPress={open} />
      </Sheet>
    </>
  );
}
