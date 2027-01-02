import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTranslation } from '@/i18n';
import { STATUS_STEP_MS, statusKeyAt } from '@/logic/analyzeResult';
import { Card, Text } from '@/ui/components';

import { PoseVideo } from './PoseVideo';

const SWEEP_MS = 2400;
const GLOW = 28;

/** The green line that sweeps down the clip and back (the website's `.scan-line`). Left out when the phone asks for less motion. */
function ScanLine({ height }: { height: number }) {
  const [at] = useState(() => new Animated.Value(0));
  const [still, setStill] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()?.then((on) => {
      if (mounted) setStill(!!on);
    });
    return () => {
      mounted = false;
    };
  }, []);
  useEffect(() => {
    if (still) return;
    const half = { duration: SWEEP_MS / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true };
    const sweep = Animated.loop(Animated.sequence([Animated.timing(at, { toValue: 1, ...half }), Animated.timing(at, { toValue: 0, ...half })]));
    sweep.start();
    return () => sweep.stop();
  }, [at, still]);
  if (still) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, top: -GLOW / 2, height: GLOW, justifyContent: 'center', transform: [{ translateY: at.interpolate({ inputRange: [0, 1], outputRange: [1, height - 1] }) }] }}>
      <LinearGradient colors={['rgba(124,255,178,0)', 'rgba(124,255,178,0.55)', 'rgba(124,255,178,0)']} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
      <LinearGradient colors={['rgba(124,255,178,0)', '#7cffb2', 'rgba(124,255,178,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 2 }} />
    </Animated.View>
  );
}

/** The red dot that breathes beside the status line. */
function LiveDot() {
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const half = { duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true };
    const loop = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, ...half }), Animated.timing(pulse, { toValue: 0, ...half })]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#ff5252', opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }) }] }}
    />
  );
}

/**
 * The wait for a result, as the website shows it: the set playing on a loop with the body traced over it, a scan line, and the
 * rotating status line.
 */
export function Analyzing({ uri }: { uri: string }) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTicks((n) => n + 1), STATUS_STEP_MS);
    return () => clearInterval(timer);
  }, []);
  // The website's 70% of the screen, ending above the floating "+" so it never sits on the clip.
  const stage = Math.round(Math.max(Math.min(height * 0.7, height - insets.top - insets.bottom - 225), 320));

  return (
    <Card>
      <View accessibilityRole="progressbar" accessibilityHint={t('app.analyze.working')}>
        <PoseVideo uri={uri} height={stage}>
          <ScanLine height={stage} />
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.65)']}
            locations={[0.55, 1]}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingVertical: 16, paddingHorizontal: 18 }}>
            <View style={{ height: 20, justifyContent: 'center' }}>
              <LiveDot />
            </View>
            <Text testID="status-line" accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#ffffff' }}>
              {t(statusKeyAt(ticks * STATUS_STEP_MS))}
            </Text>
          </LinearGradient>
        </PoseVideo>
      </View>
    </Card>
  );
}
