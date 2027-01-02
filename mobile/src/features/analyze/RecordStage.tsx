import { CameraView, useCameraPermissions, type CameraType } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import type { PickedVideo } from '@/api/analyze';
import { TourSpot } from '@/features/tour/TourSpot';
import { useTranslation } from '@/i18n';
import { tourActionSettled, tourActionStarted } from '@/store/tourPref';
import { Text } from '@/ui/components';
import { Icon, icons } from '@/ui/Icon';
import { useTheme } from '@/ui/theme';
import { MAX_RECORD_SECONDS } from '@/ui/videos';

/** 720p at 5 Mbps keeps a full-length clip near 40 MB, under the 50 MB the server will store. */
const BITRATE = 5_000_000;
const SHADE = 'rgba(0,0,0,0.55)';

/** The card takes most of the screen, so a whole body can be framed, while the shutter stays above the tab bar. */
export function stageHeight(windowHeight: number): number {
  return Math.round(Math.min(Math.max(windowHeight * 0.66, 440), 760));
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** A phone propped up for a set must not lock itself while it films. */
function StayAwake() {
  useKeepAwake();
  return null;
}

function Round({ label, icon, onPress }: { label: string; icon: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: SHADE, opacity: pressed ? 0.7 : 1 })}>
      <Icon inner={icon} color="#ffffff" size={20} />
    </Pressable>
  );
}

/**
 * The capture card: the camera is on as soon as the tab is, with the hint over it and the upload and record controls underneath. One
 * press of the shutter records, the next stops. Filming happens here, without leaving for the phone's camera app.
 */
export function RecordStage({ onVideo, onChoose, onDenied, onFailed }: { onVideo: (video: PickedVideo) => void; onChoose: () => void; onDenied: () => void; onFailed: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const [focused, setFocused] = useState(false);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [facing, setFacing] = useState<CameraType>('back');
  const camera = useRef<CameraView>(null);
  const busy = useRef(false);
  const gone = useRef(false);
  /** The shutter was pressed before the camera had started: record as soon as it has. */
  const wanted = useRef(false);
  const asked = useRef(false);
  const here = useRef(false);
  const granted = !!permission?.granted;
  // A set being filmed keeps the camera until it is saved, even if the tab is left.
  const live = granted && (focused || recording);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      tourActionSettled('analyze');
    };
  }, []);

  // The camera is never left running behind another tab. A set being filmed is stopped and kept.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      here.current = true;
      return () => {
        setFocused(false);
        here.current = false;
        wanted.current = false;
        // The camera says it is ready only once, when it starts: forget that only when it is about to be taken down.
        if (busy.current) camera.current?.stopRecording();
        else setReady(false);
      };
    }, []),
  );

  // Ask for the camera the first time the tab is opened, so it can come on by itself.
  useEffect(() => {
    if (!focused || !permission || permission.granted || asked.current) return;
    asked.current = true;
    void requestPermission().then((answer) => {
      if (!answer.granted && !gone.current) onDenied();
    });
  }, [focused, permission, requestPermission, onDenied]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const record = async () => {
    if (!camera.current || busy.current) return;
    busy.current = true;
    setSeconds(0);
    setRecording(true);
    try {
      const clip = await camera.current.recordAsync({ maxDuration: MAX_RECORD_SECONDS, codec: 'avc1' });
      if (gone.current) return;
      setRecording(false);
      tourActionSettled('analyze');
      if (clip?.uri) onVideo({ uri: clip.uri });
      else onFailed();
    } catch {
      if (gone.current) return;
      setRecording(false);
      tourActionSettled('analyze');
      onFailed();
    } finally {
      busy.current = false;
      // The tab was left mid-set: the camera goes now, so the next one has to report ready for itself.
      if (!here.current && !gone.current) setReady(false);
    }
  };

  const shutter = async () => {
    if (recording) return camera.current?.stopRecording();
    tourActionStarted('analyze'); // the first-run tour waits here until the set is filmed
    if (!granted) {
      const answer = await requestPermission();
      if (gone.current) return;
      if (!answer.granted) {
        tourActionSettled('analyze');
        return onDenied();
      }
    }
    if (ready) void record();
    else wanted.current = true;
  };

  const cameraReady = () => {
    setReady(true);
    if (!wanted.current) return;
    wanted.current = false;
    void record();
  };

  return (
    <View testID="record-stage" style={{ height: stageHeight(height), borderRadius: 20, overflow: 'hidden', backgroundColor: '#0b0b0c', borderWidth: 1, borderColor: colors.border, justifyContent: 'flex-end' }}>
      {live ? (
        <>
          {recording ? <StayAwake /> : null}
          <CameraView
            ref={camera}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            facing={facing}
            mode="video"
            mute
            videoQuality="720p"
            videoBitrate={BITRATE}
            onCameraReady={cameraReady}
            onMountError={() => {
              wanted.current = false;
              onFailed();
            }}
          />
          {recording ? (
            <View style={{ position: 'absolute', top: 14, alignSelf: 'center', backgroundColor: SHADE, borderRadius: 12, paddingVertical: 6, paddingHorizontal: 12 }}>
              <Text testID="record-clock" style={{ fontSize: 15, fontWeight: '700', color: '#ffffff', fontVariant: ['tabular-nums'] }}>
                {`${clock(seconds)} / ${clock(MAX_RECORD_SECONDS)}`}
              </Text>
            </View>
          ) : null}
        </>
      ) : (
        <View accessibilityElementsHidden importantForAccessibility="no" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 150, alignItems: 'center', justifyContent: 'center' }}>
          <Icon inner={icons.video} color="rgba(255,255,255,0.14)" size={72} />
        </View>
      )}

      <View style={{ padding: 14, paddingBottom: 18, gap: 18 }}>
        {recording ? null : (
          <View style={{ backgroundColor: SHADE, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16 }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: '#ffffff', textAlign: 'center', lineHeight: 20 }}>
              {live && !ready ? t('challenges.startingCamera') : t('analyze.recordHint')}
            </Text>
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {recording ? (
            <View style={{ width: 44, height: 44 }} />
          ) : (
            <Round label={t('app.analyze.choose')} icon={icons.upload} onPress={onChoose} />
          )}
          <TourSpot id="analyze">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(recording ? 'analyze.stopRecording' : 'challenges.startRecording')}
              onPress={() => void shutter()}
              style={({ pressed }) => ({ width: 68, height: 68, borderRadius: 34, borderWidth: 3, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
              <View style={{ width: recording ? 28 : 52, height: recording ? 28 : 52, borderRadius: recording ? 6 : 26, backgroundColor: colors.red.fill }} />
            </Pressable>
          </TourSpot>
          {live && !recording ? (
            <Round
              label={t('app.analyze.flip')}
              icon={icons.flip}
              onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
            />
          ) : (
            <View style={{ width: 44, height: 44 }} />
          )}
        </View>
      </View>
    </View>
  );
}
