import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, View } from 'react-native';

import { ApiError } from '@/api';
import { useTranslation, type TranslationKey } from '@/i18n';
import { localeFor } from '@/logic/units';
import { Button, Card, ErrorText, Screen, Text } from '@/ui/components';
import { success } from '@/ui/haptics';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';
import { Row } from '@/ui/widgets';

import { buy, loadPlans, MANAGE_SUBSCRIPTIONS_URL, restore, storeAvailable, type Plan } from './store';
import { useMembership } from './useMembership';

const BENEFITS: readonly TranslationKey[] = ['app.pro.benefit.analysis', 'app.pro.benefit.scans', 'app.pro.benefit.chat', 'app.pro.benefit.plans', 'app.pro.benefit.checkin', 'app.pro.benefit.hyrox'];

function Active({ until, willRenew }: { until: string | null; willRenew: boolean }) {
  const { t, language } = useTranslation();
  const date = until ? new Date(until).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  return (
    <Card style={{ padding: 18, gap: 12 }}>
      <Text variant="rowTitle" testID="pro-active">
        {t('app.pro.active')}
      </Text>
      {date ? (
        <Text variant="body" secondary testID="pro-until">
          {t(willRenew ? 'app.pro.renews' : 'app.pro.ends', { date })}
        </Text>
      ) : null}
      <Button tone="plain" title={t('app.pro.manage')} onPress={() => void Linking.openURL(MANAGE_SUBSCRIPTIONS_URL)} />
    </Card>
  );
}

/**
 * RepCheck Pro (`/pro`): what it unlocks, the plans at the App Store's own prices, Subscribe and Restore, and the renewal
 * terms with the two policy links Apple requires beside a subscription (Guideline 3.1.2).
 */
export default function ProScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const { userId, membership, isPro, sync } = useMembership();
  const available = storeAvailable();
  const plans = useQuery({ queryKey: ['plans', userId], queryFn: () => loadPlans(userId!), enabled: available && userId !== null, staleTime: 0, gcTime: 0, networkMode: 'online' });
  const [chosen, setChosen] = useState<Plan['period']>('year');
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const plan = plans.data?.find((p) => p.period === chosen) ?? plans.data?.[0];

  const start = (what: 'buy' | 'restore') => {
    setBusy(what);
    setError(null);
    setNotice(null);
  };

  const subscribe = async () => {
    if (!plan || !userId) return;
    start('buy');
    try {
      let result;
      try {
        result = await buy(userId, plan);
      } catch {
        return setError(t('app.pro.failed'));
      }
      if (result === 'pending') return setNotice(t('app.pro.pending'));
      if (result === 'cancelled') return;
      // Apple has taken the money: from here on nothing may say the purchase failed.
      try {
        if (!(await sync()).pro) return setError(t('app.pro.unconfirmed'));
        success();
      } catch {
        setError(t('app.pro.unconfirmed'));
      }
    } finally {
      setBusy(null);
    }
  };

  const restorePurchases = async () => {
    if (!userId) return;
    start('restore');
    try {
      await restore(userId);
      if ((await sync()).pro) {
        success();
        setNotice(t('app.pro.restored'));
      } else setNotice(t('app.pro.nothingToRestore'));
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status !== 0 && failure.status < 500 ? failure.message : t('app.pro.restoreFailed'));
    } finally {
      setBusy(null);
    }
  };

  const legal = (page: 'terms' | 'privacy', label: TranslationKey) => (
    <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/legal/[page]', params: { page } })} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.link }}>{t(label)}</Text>
    </Pressable>
  );

  return (
    <Screen>
      <OfflineBanner />
      <View style={{ gap: space.xs }}>
        <Text variant="title" accessibilityRole="header">
          {t('app.pro.title')}
        </Text>
        <Text variant="body" secondary>
          {t('app.pro.lead')}
        </Text>
      </View>

      <Card style={{ padding: 18, gap: 10 }}>
        {BENEFITS.map((key) => (
          <View key={key} style={{ flexDirection: 'row', gap: 10 }}>
            <Text style={{ color: colors.ink.green, fontWeight: '800' }}>✓</Text>
            <Text variant="body" style={{ flex: 1 }}>
              {t(key)}
            </Text>
          </View>
        ))}
        <Text variant="caption" secondary>
          {t('app.pro.fairUse')}
        </Text>
      </Card>

      {isPro ? (
        <Active until={membership!.proUntil} willRenew={membership!.willRenew} />
      ) : !available ? (
        <Text variant="body" secondary testID="pro-unavailable">
          {t('app.pro.unavailable')}
        </Text>
      ) : plans.isPending ? (
        <ActivityIndicator />
      ) : !plan ? (
        <>
          <ErrorText>{t('app.pro.loadFailed')}</ErrorText>
          <Button tone="plain" title={t('app.pro.retry')} onPress={() => void plans.refetch()} />
        </>
      ) : (
        <>
          {plans.data!.map((p) => {
            const name = t(p.period === 'year' ? 'app.pro.yearly' : 'app.pro.monthly');
            const price = t(p.period === 'year' ? 'app.pro.perYear' : 'app.pro.perMonth', { price: p.price });
            return (
              <Row key={p.period} onPress={() => setChosen(p.period)} label={`${name}, ${price}`} selected={p.period === plan.period}>
                <View style={{ flex: 1 }}>
                  <Text variant="rowTitle">{name}</Text>
                  {p.monthlyPrice ? (
                    <Text variant="caption" secondary>
                      {t('app.pro.average', { price: p.monthlyPrice })}
                    </Text>
                  ) : null}
                </View>
                <Text variant="rowTitle">{price}</Text>
              </Row>
            );
          })}
          <Button title={t('app.pro.subscribe')} loading={busy === 'buy'} disabled={busy !== null} onPress={() => void subscribe()} />
        </>
      )}

      {notice ? (
        <Text variant="body" testID="pro-notice">
          {notice}
        </Text>
      ) : null}
      <ErrorText>{error}</ErrorText>

      {available ? <Button tone="plain" title={t('app.pro.restore')} loading={busy === 'restore'} disabled={busy !== null} onPress={() => void restorePurchases()} /> : null}

      <Text variant="caption" secondary>
        {t('app.pro.renewalTerms')}
      </Text>
      <View style={{ flexDirection: 'row', gap: space.md, justifyContent: 'center' }}>
        {legal('terms', 'app.pro.termsLink')}
        {legal('privacy', 'app.pro.privacyLink')}
      </View>
    </Screen>
  );
}
