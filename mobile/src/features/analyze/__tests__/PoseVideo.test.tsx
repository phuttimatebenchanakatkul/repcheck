import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { PoseVideo, fitted } from '../PoseVideo';

const mockDetector = { poseAt: jest.fn(), release: jest.fn(async () => undefined) };

jest.mock('../../../../modules/pose-detector', () => ({
  get poseDetector() {
    return mockDetector;
  },
}));
jest.mock('../poseModel', () => ({ poseModel: async () => 'file:///model.task' }));
jest.mock('expo-video', () => {
  const { View } = require('react-native');
  const player = { currentTime: 2, play: jest.fn() };
  return { useVideoPlayer: () => player, VideoView: (props: Record<string, unknown>) => <View testID="video" {...props} /> };
});

const POINTS = Array.from({ length: 33 }, () => [0.5, 0.5, 0.9]);

it('a tall clip in a wide box is centred with bars at the sides', () => {
  expect(fitted({ width: 400, height: 400 }, { width: 360, height: 640 })).toEqual({ left: 87.5, top: 0, width: 225, height: 400 });
});

it('asks for the joints at the moment being played, draws them, and stops when it goes away', async () => {
  jest.useFakeTimers();
  try {
    mockDetector.poseAt.mockResolvedValue({ width: 360, height: 640, points: POINTS });
    const view = await render(<PoseVideo uri="file:///set.mov" height={420} />);
    await fireEvent(screen.getByTestId('pose-video'), 'layout', { nativeEvent: { layout: { width: 400, height: 420 } } });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(mockDetector.poseAt).toHaveBeenCalledWith('file:///set.mov', 'file:///model.task', 2);
    expect(screen.getByTestId('skeleton')).toBeOnTheScreen();
    await view.unmount();
    const calls = mockDetector.poseAt.mock.calls.length;
    await jest.advanceTimersByTimeAsync(500);
    expect(mockDetector.poseAt).toHaveBeenCalledTimes(calls);
    expect(mockDetector.release).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('asks ahead by as long as the last pose took, so the skeleton keeps up with the clip', async () => {
  jest.useFakeTimers();
  try {
    mockDetector.poseAt.mockReset();
    mockDetector.poseAt.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ width: 360, height: 640, points: POINTS }), 100)));
    const view = await render(<PoseVideo uri="file:///set.mov" height={420} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(200);
    });
    expect(mockDetector.poseAt.mock.calls[0][2]).toBe(2);
    expect(mockDetector.poseAt.mock.calls[1][2]).toBeCloseTo(2.1);
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});
