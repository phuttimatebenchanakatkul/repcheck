import { requireOptionalNativeModule } from 'expo';

/** Joints as [x, y, visibility], x and y from 0 to 1 across the frame; `points` is empty when nobody is in it. */
export interface PoseFrame {
  width: number;
  height: number;
  points: [number, number, number][];
}

export interface PoseDetector {
  poseAt(videoUri: string, modelUri: string, seconds: number): Promise<PoseFrame | null>;
  release(): Promise<void>;
}

/** Null where the native code isn't built in (Expo Go, Android, web, tests): the clip then plays without a skeleton. */
export const poseDetector = requireOptionalNativeModule<PoseDetector>('PoseDetector');
