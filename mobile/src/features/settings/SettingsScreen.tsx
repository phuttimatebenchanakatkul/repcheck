import { useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { Alert, Appearance, Pressable, TextInput, View } from 'react-native';

import { ApiError, getApi } from '@/api';
import { useAuth } from '@/auth/AuthProvider';
import { signOut } from '@/auth/actions';
import { useMembership } from '@/features/membership/useMembership';
import { useActions, useCoachingProfile, useSettings } from '@/data/hooks';
import { shownMessage, useBlockedAccounts, useSocialChanged } from '@/features/social/queries';
import { useTranslation } from '@/i18n';
import { chooseLanguage } from '@/i18n/storage';
import { ACCOUNT_GRACE_DAYS, colorSchemeOverride, formatDueDate, providerName } from '@/logic/account';
import { localeFor, type UnitPrefs } from '@/logic/units';
import { AI_PRIVACY, LEGAL_LINKS } from '@/links';
import { chooseReminders, useRemindersOn } from '@/store/remindersPref';
import { replayTour } from '@/store/tourPref';
import { getSupabase } from '@/supabase/client';
import { Button, Card, ErrorText, Screen, Text } from '@/ui/components';
import { askPermission } from '@/ui/reminders';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';
import { Row, Segmented } from '@/ui/widgets';

function Section({ title, sub, children, danger }: { title: string; sub?: string; children: ReactNode; danger?: boolean }) {
  const { colors } = useTheme();
  return (
    <Card style={[{ padding: 22, gap: 12 }, danger ? { borderWidth: 1, borderColor: colors.red.fill } : null]}>
      <View style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={{ fontSize: 15, fontWeight: '700' }}>
          {title}
        </Text>
        {sub ? (
          <Text secondary style={{ fontSize: 12, lineHeight: 15 }}>
            {sub}
          </Text>
        ) : null}
      </View>
      {children}
    </Card>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text secondary style={{ fontSize: 12, fontWeight: '600' }}>{label}</Text>
      {children}
    </View>
  );
}

/** The website's preference row: its caption on the left, the switch on the right. */
function ToggleRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', flexShrink: 1 }}>{label}</Text>
      {children}
    </View>
  );
}


/** Free or Pro, and the way to the membership screen (buy, restore, manage). */
function MembershipSection() {
  const { t } = useTranslation();
  const router = useRouter();
  const { isPro } = useMembership();
  return (
    <Section title={t('app.pro.settings.title')} sub={t(isPro ? 'app.pro.active' : 'app.pro.settings.free')}>
      <Button tone={isPro ? 'plain' : 'primary'} title={t(isPro ? 'app.pro.manage' : 'app.pro.see')} onPress={() => router.push('/pro')} />
    </Section>
  );
}

/** Your name, and the email it is under (managed by Apple or Google when you signed in with one). */
function AccountSection() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { state, refreshProfile } = useAuth();
  const profile = state.status === 'ready' ? state.profile : null;
  const user = state.status === 'ready' ? state.session.user : null;
  const [name, setName] = useState(profile?.name ?? '');
  const [status, setStatus] = useState<{ kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string }>({ kind: 'idle' });
  const provider = providerName(user?.app_metadata?.provider);

  const save = async () => {
    setStatus({ kind: 'saving' });
    try {
      await getApi().rename(name.trim());
      await refreshProfile();
      setStatus({ kind: 'saved' });
    } catch (error) {
      setStatus({ kind: 'error', message: error instanceof ApiError && error.status !== 0 && error.status < 500 ? error.message : t('settings.account.errorGeneric') });
    }
  };

  return (
    <Section title={t('settings.account.title')} sub={t('settings.account.sub')}>
      <Line label={t('settings.account.nameLabel')}>
        <TextInput
          accessibilityLabel={t('settings.account.nameLabel')}
          value={name}
          onChangeText={(text) => {
            setName(text);
            setStatus({ kind: 'idle' });
          }}
          maxLength={40}
          autoCapitalize="words"
          style={{ minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, color: colors.text, paddingHorizontal: 14, fontSize: 16 }}
        />
      </Line>
      <Line label={t('settings.account.emailLabel')}>
        <View style={{ minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, paddingHorizontal: 14, justifyContent: 'center' }}>
          <Text testID="account-email" style={{ fontSize: 16 }}>
            {user?.email ?? '—'}
          </Text>
        </View>
        {provider ? (
          <Text variant="caption" secondary>
            {t('settings.account.emailManagedBy', { provider })}
          </Text>
        ) : null}
      </Line>
      <Button tone="solid" height={36} labelSize={13} style={{ alignSelf: 'flex-start' }} title={status.kind === 'saving' ? t('settings.account.saving') : t('settings.account.save')} loading={status.kind === 'saving'} disabled={!name.trim() || name.trim() === profile?.name} onPress={() => void save()} />
      {status.kind === 'saved' ? <Text variant="label" style={{ color: colors.ink.green }}>{t('settings.account.saved')}</Text> : null}
      {status.kind === 'error' ? <ErrorText>{status.message}</ErrorText> : null}
    </Section>
  );
}

/** Theme, language and the four units. They are account settings: a change is saved to the account and applies at once. */
function PreferencesSections() {
  const { t, language } = useTranslation();
  const settings = useSettings().data;
  const actions = useActions();
  const [error, setError] = useState<string | null>(null);

  const save = async (next: typeof settings) => {
    setError(null);
    try {
      await actions.saveSettings(next);
    } catch {
      setError(t('settings.account.errorGeneric'));
    }
  };
  const setUnit = <K extends keyof UnitPrefs>(key: K, value: UnitPrefs[K]) => void save({ ...settings, units: { ...settings.units, [key]: value } });

  return (
    <>
      <Section title={t('settings.appearance.title')}>
        <ToggleRow label={t('settings.appearance.theme')}>
        <Segmented
          compact
          label={t('settings.appearance.theme')}
          value={settings.theme ?? 'system'}
          options={[
            { value: 'system', label: t('app.settings.system') },
            { value: 'light', label: t('settings.appearance.light') },
            { value: 'dark', label: t('settings.appearance.dark') },
          ]}
          onChange={(value) => {
            const theme = value === 'system' ? null : value;
            Appearance.setColorScheme(colorSchemeOverride(theme));
            void save({ ...settings, theme });
          }}
        />
        </ToggleRow>
      </Section>

      <Section title={t('settings.language.title')}>
        <ToggleRow label={t('settings.language.appLanguage')}>
        <Segmented
          compact
          label={t('settings.language.appLanguage')}
          value={language}
          options={[
            { value: 'en', label: t('settings.language.en') },
            { value: 'th', label: t('settings.language.th') },
          ]}
          onChange={(language) => {
            void chooseLanguage(language);
            void save({ ...settings, language });
          }}
        />
        </ToggleRow>
      </Section>

      <Section title={t('settings.units.title')} sub={t('settings.units.sub')}>
        <ToggleRow label={t('settings.units.weight')}>
          <Segmented compact label={t('settings.units.weight')} value={settings.units.weight} options={[{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }]} onChange={(v) => setUnit('weight', v)} />
        </ToggleRow>
        <ToggleRow label={t('settings.units.height')}>
          <Segmented compact label={t('settings.units.height')} value={settings.units.height} options={[{ value: 'cm', label: 'cm' }, { value: 'ftin', label: t('settings.units.ftin') }]} onChange={(v) => setUnit('height', v)} />
        </ToggleRow>
        <ToggleRow label={t('settings.units.distance')}>
          <Segmented compact label={t('settings.units.distance')} value={settings.units.distance} options={[{ value: 'km', label: 'km' }, { value: 'm', label: 'm' }]} onChange={(v) => setUnit('distance', v)} />
        </ToggleRow>
        <ToggleRow label={t('settings.units.clock')}>
          <Segmented compact label={t('settings.units.clock')} value={settings.units.clock} options={[{ value: '12h', label: t('settings.units.12h') }, { value: '24h', label: t('settings.units.24h') }]} onChange={(v) => setUnit('clock', v)} />
        </ToggleRow>
        <ErrorText>{error}</ErrorText>
      </Section>
    </>
  );
}

/** Reminders from this phone (the weekly check-in is due; a few days without logging). Off until turned on, which is when iOS asks for permission. */
function RemindersSection() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const on = useRemindersOn();
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  const toggle = async () => {
    setBusy(true);
    setDenied(false);
    try {
      if (on) {
        await chooseReminders(false);
      } else if ((await askPermission()) === 'granted') {
        await chooseReminders(true);
      } else {
        setDenied(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('app.settings.reminders.title')} sub={t('app.settings.reminders.sub')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: '600' }}>{t('app.settings.reminders.toggle')}</Text>
          <Text testID="reminders-state" style={{ fontSize: 12, color: on ? colors.ink.green : colors.textSecondary }}>
            {on ? t('app.settings.reminders.on') : t('app.settings.reminders.off')}
          </Text>
        </View>
        <Button height={36} labelSize={13} title={on ? t('app.settings.reminders.turnOff') : t('app.settings.reminders.turnOn')} tone={on ? 'plain' : 'solid'} loading={busy} onPress={() => void toggle()} />
      </View>
      {denied ? <ErrorText>{t('app.settings.reminders.denied')}</ErrorText> : null}
    </Section>
  );
}

/** Consent to send what you submit to the AI service, as easy to withdraw as to give (Guideline 5.1.2(i)). */
function AiSection() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const router = useRouter();
  const { state, refreshProfile } = useAuth();
  const on = state.status === 'ready' && state.profile.ai_consent;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await getApi().setAiConsent(!on);
      await refreshProfile();
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status !== 0 && failure.status < 500 ? failure.message : t('settings.account.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('settings.ai.title')} sub={t('settings.ai.sub')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: '600' }}>{t('settings.ai.label')}</Text>
          <Text testID="ai-state" style={{ fontSize: 12, color: on ? colors.ink.green : colors.textSecondary }}>
            {on ? t('settings.ai.on') : t('settings.ai.off')}
          </Text>
        </View>
        <Button height={36} labelSize={13} title={on ? t('settings.ai.turnOff') : t('settings.ai.turnOn')} tone={on ? 'plain' : 'solid'} loading={busy} onPress={() => void toggle()} />
      </View>
      <ErrorText>{error}</ErrorText>
      <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/legal/[page]', params: AI_PRIVACY })} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ fontSize: 12, fontWeight: '600', color: colors.link }}>
          {t('settings.ai.privacy')}
        </Text>
      </Pressable>
    </Section>
  );
}

/** Deleting the account (Guideline 5.1.1(v)): scheduled, erased after a grace period, and undone with "Keep my account" until then. */
function DeleteSection() {
  const { t, language } = useTranslation();
  const { colors } = useTheme();
  const { state, refreshProfile } = useAuth();
  const due = state.status === 'ready' ? state.profile.due_at : null;
  const { isPro } = useMembership();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const run = async (action: () => Promise<unknown>, done: string | null) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await refreshProfile();
      if (done) setMessage({ kind: 'ok', text: done });
    } catch {
      setMessage({ kind: 'error', text: t('settings.danger.error') });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = () =>
    Alert.alert(t('settings.danger.title'), t('settings.danger.confirmPrompt', { days: ACCOUNT_GRACE_DAYS }), [
      { text: t('aiReport.cancel'), style: 'cancel' },
      { text: t('settings.danger.button'), style: 'destructive', onPress: () => void run(() => getApi().scheduleDeletion(), null) },
    ]);

  return (
    <Section title={t('settings.danger.title')} danger>
      {due ? (
        <>
          <Text variant="body" testID="deletion-scheduled">
            {t('settings.danger.scheduled', { date: formatDueDate(due, localeFor(language)) })}
          </Text>
          <Button title={t('settings.danger.restore')} loading={busy} onPress={() => void run(() => getApi().restoreAccount(), t('settings.danger.restored'))} />
        </>
      ) : (
        <>
          <Text variant="body" secondary>
            {t('settings.danger.body', { days: ACCOUNT_GRACE_DAYS })}
          </Text>
          <Text variant="caption" secondary>
            {t('settings.danger.what')}
          </Text>
          {isPro ? <ErrorText>{t('app.pro.deleteWarning')}</ErrorText> : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={confirmDelete}
            style={{ alignSelf: 'flex-start', minHeight: 48, paddingHorizontal: 22, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.red.fill, opacity: busy ? 0.5 : 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: '#ffffff' }}>
              {t('settings.danger.button')}
            </Text>
          </Pressable>
        </>
      )}
      {message ? message.kind === 'ok' ? <Text variant="label" style={{ color: colors.ink.green }}>{message.text}</Text> : <ErrorText>{message.text}</ErrorText> : null}
    </Section>
  );
}

/** The questions behind the calorie and macro targets: set them up, or go through them again. */
function CoachingSection() {
  const { t } = useTranslation();
  const router = useRouter();
  const profile = useCoachingProfile();
  return (
    <Section title={t('coaching.title')} sub={profile.data ? undefined : t('coaching.setup.lead')}>
      <Button title={profile.data ? t('coaching.editProfile') : t('coaching.setup.button')} tone={profile.data ? 'plain' : 'primary'} onPress={() => router.push('/coaching-wizard')} />
    </Section>
  );
}

/** The people you have blocked, each with a way to undo it (Guideline 1.2: blocking has to be reversible where it was done). */
function BlockedSection() {
  const { t } = useTranslation();
  const blocked = useBlockedAccounts();
  const changed = useSocialChanged();
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);

  const unblock = async (id: string) => {
    if (working) return;
    setWorking(id);
    setError(null);
    try {
      await getApi().unblockAccount(id);
      await changed();
    } catch (failure) {
      setError(shownMessage(failure, t('safety.genericError')));
    } finally {
      setWorking(null);
    }
  };

  return (
    <Section title={t('settings.blocked.title')} sub={t('settings.blocked.sub')}>
      {blocked.isPending ? (
        <Text variant="body" secondary>
          {t('common.loading')}
        </Text>
      ) : blocked.isError ? (
        <>
          <ErrorText>{t('safety.genericError')}</ErrorText>
          <Button tone="plain" title={t('app.nutrition.retry')} onPress={() => void blocked.refetch()} />
        </>
      ) : blocked.data.length === 0 ? (
        <Text variant="body" secondary testID="blocked-empty">
          {t('settings.blocked.empty')}
        </Text>
      ) : (
        blocked.data.map((person) => (
          <View key={person.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }} testID={`blocked-${person.id}`}>
            <Text variant="rowTitle" style={{ flex: 1 }} numberOfLines={1}>
              {person.name}
            </Text>
            <Button tone="plain" title={t('settings.blocked.unblock')} loading={working === person.id} disabled={working !== null} onPress={() => void unblock(person.id)} />
          </View>
        ))
      )}
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

/** Settings: account, appearance, language, units, AI features, legal pages, log out and delete account. */
export default function SettingsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Screen>
      <OfflineBanner />
      <AccountSection />
      <MembershipSection />
      <CoachingSection />
      <PreferencesSections />
      <AiSection />
      <RemindersSection />
      <BlockedSection />
      <Section title={t('settings.help.title')} sub={t('settings.help.sub')}>
        <Button tone="solid" height={36} labelSize={13} style={{ alignSelf: 'flex-start' }} title={t('settings.help.replay')} onPress={() => replayTour()} />
      </Section>
      <Section title={t('settings.legal.title')}>
        {LEGAL_LINKS.map((link) => (
          <Row key={link.key} onPress={() => router.push({ pathname: '/legal/[page]', params: { page: link.key } })} label={t(link.label)}>
            <Text style={{ flex: 1, fontSize: 13.5, fontWeight: '600' }}>
              {t(link.label)}
            </Text>
          </Row>
        ))}
      </Section>
      <Section title={t('settings.logout.title')} sub={t('settings.logout.sub')}>
        <Button tone="dangerOutline" height={38} labelSize={13} style={{ alignSelf: 'flex-start' }} title={t('sidebar.logout')} onPress={() => void signOut(getSupabase())} />
      </Section>
      <DeleteSection />
    </Screen>
  );
}
