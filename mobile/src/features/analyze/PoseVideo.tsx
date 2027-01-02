import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';

import { poseDetector, type PoseFrame } from '../../../modules/pose-detector';
import { useTranslation } from '@/i18n';
import { radius } from '@/ui/tokens';

import { poseModel } from './poseModel';
import { useKeepPlaying } from './useKeepPlaying';

/** The website's POSE_CONNECTIONS, between MediaPipe's 33 joints. */
const BONES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [28, 30], [30, 32],
];

/** The furthest ahead, in seconds, a pose is asked for to make up for the time it takes to work out. */
const MAX_LEAD = 0.25;

/** Where a frame of this shape sits inside a box that shows it whole (contentFit "contain"). */
export function fitted(box: { width: number; height: number }, frame: { width: number; height: number }) {
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { left: (box.width - width) / 2, top: (box.height - height) / 2, width, height };
}

/** The set being graded, looping, with the body's joints drawn over it as it moves. */
export function PoseVideo({ uri, height, children }: { uri: string; height: number; /** Drawn over the clip and the skeleton. */ children?: ReactNode }) {
  const { t } = useTranslation();
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  useKeepPlaying(player);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [frame, setFrame] = useState<PoseFrame | null>(null);

  useEffect(() => {
    const detector = poseDetector;
    if (!detector) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const model = await poseModel();
      // How long the last pose took. The clip has moved on that far by the time the next one is drawn, so ask for that moment.
      let lead = 0;
      const next = async () => {
        if (stopped || !model) return;
        try {
          const asked = Date.now();
          const at = (player.currentTime || 0) + lead;
          const found = await detector.poseAt(uri, model, player.duration > 0 ? at % player.duration : at);
          lead = Math.min((Date.now() - asked) / 1000, MAX_LEAD);
          if (stopped) return;
          setFrame(found);
        } catch {
          // One unreadable frame (the very end of the clip) is not a reason to stop.
        }
        timer = setTimeout(() => void next(), 30);
      };
      await next();
    };
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
      void detector.release();
    };
  }, [uri, player]);

  const area = frame && box.width > 0 ? fitted(box, frame) : null;
  const at = (i: number) => {
    const point = frame?.points[i];
    return area && point ? { x: area.left + point[0] * area.width, y: area.top + point[1] * area.height } : null;
  };

  return (
    <View
      testID="pose-video"
      onLayout={(e) => setBox({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      style={{ height, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000' }}>
      <VideoView player={player} nativeControls={false} contentFit="contain" accessibilityLabel={t('app.analyze.clip')} style={{ width: '100%', height: '100%' }} />
      {area ? (
        <Svg testID="skeleton" pointerEvents="none" width={box.width} height={box.height} style={{ position: 'absolute', top: 0, left: 0 }}>
          {BONES.map(([a, b]) => {
            const from = at(a);
            const to = at(b);
            return from && to ? <Line key={`${a}-${b}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="rgba(70,255,140,0.9)" strokeWidth={Math.max(1, area.width * 0.004)} /> : null;
          })}
          {(frame?.points ?? []).map((_, i) => {
            const joint = at(i);
            return joint ? <Circle key={i} cx={joint.x} cy={joint.y} r={Math.max(1.25, area.width * 0.006)} fill="rgba(255,70,70,0.95)" /> : null;
          })}
        </Svg>
      ) : null}
      {children}
    </View>
  );
}
