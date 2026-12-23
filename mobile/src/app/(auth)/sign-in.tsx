import * as AppleAuthentication from 'expo-apple-authentication';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, Text as RNText, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { requestPasswordReset, resendConfirmation, signUpWithEmail, type AuthResult } from '@/auth/actions';
import { getApi } from '@/api';
import { appleSignInAvailable, signInWithApple } from '@/auth/apple';
import { GOOGLE_ENABLED, signInWithGoogle } from '@/auth/google';
import { signInWithMigration } from '@/auth/legacy';
import { useTranslation, type TranslationKey } from '@/i18n';
import { getSupabase } from '@/supabase/client';
import { Button, Card, ErrorText, Field, Screen, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { space, type } from '@/ui/tokens';

const MIN_PASSWORD = 8; // the website's rule

export default function SignIn() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { rememberNameHint } = useAuth();
  const [mode, setMode] = useState<'log-in' | 'sign-up'>('log-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** What the last failure lets the person do next, besides trying again. */
  const [next, setNext] = useState<'resend' | 'reset' | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const signingUp = mode === 'sign-up';

  useEffect(() => {
    void appleSignInAvailable().then(setAppleAvailable);
  }, []);

  function describe(result: AuthResult): void {
    if (result.ok) return; // the auth listener moves the app on
    if (result.reason === 'cancelled') return;
    setNext(result.reason === 'email-not-confirmed' ? 'resend' : result.reason === 'reset-required' ? 'reset' : null);
    if (result.reason === 'confirm-email') {
      setNotice(t('app.auth.confirmEmail'));
      setMode('log-in');
      return;
    }
    setError(t(`app.auth.error.${result.reason}` as TranslationKey));
  }

  async function run(work: () => Promise<AuthResult>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setNext(null);
    try {
      describe(await work());
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (!email.trim() || !password) return setError(t('app.auth.error.missing'));
    if (signingUp && !name.trim()) return setError(t('app.auth.error.missingName'));
    if (signingUp && password.length < MIN_PASSWORD) return setError(t('app.auth.error.tooShort')); // the website's rule
    void run(() => (signingUp ? signUpWithEmail(getSupabase(), email, password, name) : signInWithMigration(getSupabase(), getApi(), email, password)));
  }

  /** The follow-up the last failure offered: another confirmation email, or a reset link. */
  async function followUp() {
    setBusy(true);
    const result = next === 'resend' ? await resendConfirmation(getSupabase(), email) : await requestPasswordReset(getSupabase(), email, Linking.createURL('reset-password'));
    setBusy(false);
    if (result.ok) {
      setError(null);
      setNext(null);
      setNotice(next === 'resend' ? t('app.auth.resent') : t('app.reset.sent'));
    } else {
      setError(t(`app.auth.error.${result.reason}` as TranslationKey));
    }
  }

  function apple() {
    void run(async () => {
      const { result, fullName } = await signInWithApple(getSupabase());
      if (result.ok) rememberNameHint(fullName);
      return result;
    });
  }

  const link = { color: colors.link, textDecorationLine: 'underline' as const };

  return (
    <Screen>
      {/* The wordmark from the website, tinted so it stays legible in both themes. */}
      <Image
        source={require('../../../assets/images/logo-wordmark.png')}
        accessible
        accessibilityRole="header"
        accessibilityLabel="RepCheck"
        resizeMode="contain"
        style={{ alignSelf: 'center', width: 150, height: 28, tintColor: colors.text, marginTop: space.lg, marginBottom: space.md }}
      />
      <Card style={{ padding: 28, borderRadius: 28, gap: 16 }}>
      <View style={{ gap: 8, alignItems: 'center', marginBottom: 4 }}>
        <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '800', letterSpacing: -0.8, textAlign: 'center' }}>
          {signingUp ? t('app.auth.createAccount') : t('app.auth.welcomeBack')}
        </Text>
        {!signingUp ? (
          <Text secondary style={{ fontSize: 15, textAlign: 'center' }}>
            {t('app.auth.loginSub')}
          </Text>
        ) : null}
      </View>

      {appleAvailable && (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
          cornerRadius={24}
          style={{ height: 48 }}
          onPress={apple}
        />
      )}
      {GOOGLE_ENABLED && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('app.auth.continueGoogle')}
          disabled={busy}
          onPress={() => void run(() => signInWithGoogle(getSupabase()))}
          style={{ minHeight: 52, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '700' }}>{t('app.auth.continueGoogle')}</Text>
        </Pressable>
      )}

      {(appleAvailable || GOOGLE_ENABLED) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
          <Text secondary style={{ fontSize: 13 }}>
            {t('app.auth.or')}
          </Text>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        </View>
      )}

      {signingUp && <Field label={t('app.auth.name')} value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" maxLength={60} />}
      <Field label={t('app.auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
      <Field
        label={t('app.auth.password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete={signingUp ? 'new-password' : 'current-password'}
        textContentType={signingUp ? 'newPassword' : 'password'}
        onSubmitEditing={submit}
      />

      {notice && <Text variant="body">{notice}</Text>}
      <ErrorText>{error}</ErrorText>
      {next && <Button tone="plain" disabled={busy} title={next === 'resend' ? t('app.auth.resend') : t('app.auth.sendReset')} onPress={() => void followUp()} />}
      <Button tone="solid" title={busy ? t('app.auth.working') : signingUp ? t('app.auth.signUp') : t('app.auth.logIn')} loading={busy} onPress={submit} />

      {!signingUp && <Button tone="plain" title={t('app.auth.forgot')} onPress={() => router.push('/reset-password')} />}

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.xs, alignItems: 'center' }}>
        <Text variant="body" secondary>
          {signingUp ? t('app.auth.haveAccount') : t('app.auth.noAccount')}
        </Text>
        <Pressable accessibilityRole="link" hitSlop={12} onPress={() => (setMode(signingUp ? 'log-in' : 'sign-up'), setError(null))}>
          <RNText style={[type.label as object, { color: colors.link }]}>{signingUp ? t('app.auth.logIn') : t('app.auth.signUp')}</RNText>
        </Pressable>
      </View>

      {/* App Store Guideline 5.1.2(i): disclosed before the account exists, and it covers all three ways in. */}
      <RNText style={[type.caption as object, { color: colors.textSecondary, lineHeight: 18, textAlign: 'center' }]}>
        {t('app.auth.consent.pre')}
        <RNText accessibilityRole="link" style={link} onPress={() => router.push({ pathname: '/legal/[page]', params: { page: 'terms' } })}>
          {t('app.auth.consent.terms')}
        </RNText>
        {t('app.auth.consent.mid')}
        <RNText accessibilityRole="link" style={link} onPress={() => router.push({ pathname: '/legal/[page]', params: { page: 'privacy' } })}>
          {t('app.auth.consent.privacy')}
        </RNText>
        {t('app.auth.consent.post')}
      </RNText>
      </Card>
    </Screen>
  );
}
