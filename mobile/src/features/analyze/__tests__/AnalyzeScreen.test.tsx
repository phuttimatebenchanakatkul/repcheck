import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ApiError } from '@/api/client';
import { dataHarness } from '@/testing/dataHarness';

import AnalyzeScreen from '../AnalyzeScreen';
import { localClip } from '../localClips';

const mockApi = {
  analyzeVideo: jest.fn(),
  analysisHistory: jest.fn(),
  analysisVideoUrl: jest.fn(),
  setAiConsent: jest.fn(),
};
const mockAuth = { state: { status: 'ready', profile: { id: 'user-1', ai_consent: true } } as { status: string; profile: { id: string; ai_consent: boolean } }, refreshProfile: jest.fn(async () => undefined) };
const mockVideos = { chooseVideo: jest.fn() };
const mockCamera = {
  permission: { granted: true },
  request: jest.fn(),
  record: jest.fn(),
  stop: jest.fn(),
  props: {} as Record<string, any>,
  blur: [] as (() => void)[],
};
const mockRouter = { push: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api/client'), getApi: () => mockApi }));
jest.mock('@/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/ui/videos', () => ({ MAX_RECORD_SECONDS: 65, chooseVideo: (...a: unknown[]) => mockVideos.chooseVideo(...a) }));
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useRouter: () => mockRouter,
    useFocusEffect: (effect: () => (() => void) | void) =>
      React.useEffect(() => {
        const off = effect();
        if (off) mockCamera.blur.push(off);
      }, [effect]),
  };
});
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('expo-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  const CameraView = React.forwardRef(function CameraView(props: Record<string, any>, ref: unknown) {
    Object.assign(mockCamera, { props });
    React.useImperativeHandle(ref, () => ({ recordAsync: mockCamera.record, stopRecording: mockCamera.stop }));
    return <View testID="camera" />;
  });
  return { CameraView, useCameraPermissions: () => [mockCamera.permission, mockCamera.request] };
});
jest.mock('expo-video', () => {
  const { View } = require('react-native');
  return {
    useVideoPlayer: () => ({ loop: false, muted: false, play: jest.fn(), addListener: () => ({ remove: jest.fn() }) }),
    VideoView: (props: Record<string, unknown>) => <View testID="video" {...props} />,
  };
});

const CLIP = { kind: 'video', video: { uri: 'file:///set.mov', name: 'set.mov', mimeType: 'video/quicktime' } } as const;
const ENTRY = (id: number, label: string, score: number | null, createdAt: string, reps: number | null = 8) => ({ id, exercise_label: label, overall_score: score, reps, created_at: createdAt, has_video: true });
const RESULT = {
  ok: true,
  id: 31,
  exercise_label: 'Front Squat',
  overall_score: 84,
  stretch_score: 80,
  squeeze_score: 88,
  favored: 'balanced',
  reps: 5,
  sections: [{ heading: 'Positives', css_class: 'positives', emphasis: 'featured', title_key: 'analyze.section.positives', summary_html: '<p>Solid brace.</p>', detail_html: null }],
  created_at: new Date().toISOString(),
  video_url: 'https://files.example/c.mp4',
};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

async function open() {
  const h = dataHarness();
  await render(
    <h.Provider>
      <AnalyzeScreen />
    </h.Provider>,
  );
  return h;
}
const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
};
const RESULT_PAGE = { pathname: '/analysis', params: { id: '31', fresh: '1' } };
/** The graded result opens full screen over the tabs. */
const opened = () => waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith(RESULT_PAGE));
const pickExercise = async (name: string) => {
  await press(/Choose an exercise|Change/);
  await fireEvent.changeText(await screen.findByLabelText(/Search for an exercise/), name);
  await press(name);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.state = { status: 'ready', profile: { id: 'user-1', ai_consent: true } };
  mockApi.analysisHistory.mockResolvedValue([]);
  mockApi.analyzeVideo.mockResolvedValue(RESULT);
  mockApi.setAiConsent.mockResolvedValue(true);
  mockApi.analysisVideoUrl.mockResolvedValue('https://files.example/fresh.mp4');
  mockCamera.permission = { granted: true };
  mockCamera.request.mockResolvedValue({ granted: true });
  mockCamera.record.mockResolvedValue({ uri: 'file:///set.mov' });
  mockCamera.blur = [];
  mockVideos.chooseVideo.mockResolvedValue(CLIP);
});

describe('choosing what to analyze', () => {
  it('starts on the camera alone: the exercise and the go button come with the video', async () => {
    await open();
    await act(async () => mockCamera.props.onCameraReady());
    expect(screen.getByText('Prop your phone up so your whole body stays in frame for the full set.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Analyze workout' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Choose an exercise' })).toBeNull();
  });

  it('a video alone is not enough: it needs an exercise too', async () => {
    await open();
    await press('Choose a video');
    expect(await screen.findByTestId('video-ready')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Analyze workout' })).toBeDisabled();
    await pickExercise('Front Squat');
    expect(screen.getByRole('button', { name: 'Analyze workout' })).not.toBeDisabled();
  });

  const ready = () => act(async () => mockCamera.props.onCameraReady());

  it('the camera is on as soon as the tab is, and one press records', async () => {
    await open();
    expect(screen.getByTestId('camera')).toBeOnTheScreen();
    expect(mockCamera.props).toMatchObject({ mode: 'video', mute: true, facing: 'back' });
    await ready();
    expect(mockCamera.record).not.toHaveBeenCalled();
    await press('Start recording');
    expect(mockCamera.record).toHaveBeenCalledWith({ maxDuration: 65, codec: 'avc1' });
    expect(screen.queryByTestId('camera')).toBeNull();
    expect(screen.getByTestId('video')).toBeOnTheScreen(); // the set plays while the rest is chosen
    await pickExercise('Front Squat');
    await press('Analyze workout');
    expect(mockApi.analyzeVideo).toHaveBeenCalledWith({ uri: 'file:///set.mov' }, 'Front Squat');
  });

  it('a press before the camera has started records as soon as it has', async () => {
    await open();
    await press('Start recording');
    expect(mockCamera.record).not.toHaveBeenCalled();
    await ready();
    expect(mockCamera.record).toHaveBeenCalledTimes(1);
  });

  it('counts while recording and stops on the second press', async () => {
    jest.useFakeTimers();
    try {
      let finish: (v: unknown) => void = () => undefined;
      mockCamera.record.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      await open();
      await ready();
      await press('Start recording');
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      expect(screen.getByTestId('record-clock')).toHaveTextContent('0:03 / 1:05');
      expect(screen.queryByRole('button', { name: 'Choose a video' })).toBeNull();
      await press('Stop & use clip');
      expect(mockCamera.stop).toHaveBeenCalledTimes(1);
      await act(async () => finish({ uri: 'file:///set.mov' }));
      expect(screen.getByTestId('video-ready')).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a recording that fails says so and leaves the camera on', async () => {
    mockCamera.record.mockRejectedValueOnce(new Error('no'));
    await open();
    await ready();
    await press('Start recording');
    expect(await screen.findByText("Couldn't record that. Please try again.")).toBeOnTheScreen();
    expect(screen.getByTestId('camera')).toBeOnTheScreen();
  });

  it('the camera can be flipped, and is off when the tab is left', async () => {
    await open();
    await ready();
    await press('Switch camera');
    expect(mockCamera.props.facing).toBe('front');
    // The camera reports ready only once, so a flipped camera must still record on the first press.
    await press('Start recording');
    expect(mockCamera.record).toHaveBeenCalledTimes(1);
    await press('Retake');
    await act(async () => mockCamera.blur.forEach((blur) => blur()));
    expect(screen.queryByTestId('camera')).toBeNull();
  });

  it('leaving the tab mid-set stops the recording and keeps it', async () => {
    let finish: (v: unknown) => void = () => undefined;
    mockCamera.record.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open();
    await ready();
    await press('Start recording');
    await act(async () => mockCamera.blur.forEach((blur) => blur()));
    expect(mockCamera.stop).toHaveBeenCalled();
    await act(async () => finish({ uri: 'file:///set.mov' }));
    expect(screen.getByTestId('video-ready')).toBeOnTheScreen();
  });

  it('denied camera access says how to fix it and does not block choosing a video', async () => {
    mockCamera.permission = { granted: false };
    mockCamera.request.mockResolvedValue({ granted: false });
    await open();
    expect(await screen.findByText('Camera access is off. Turn it on for RepCheck in Settings to film a set.')).toBeOnTheScreen();
    expect(screen.queryByTestId('camera')).toBeNull();
    await press('Choose a video');
    await screen.findByTestId('video-ready');
    expect(screen.queryByText(/Camera access is off/)).toBeNull();
    await press('Retake');
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeOnTheScreen();
  });

  it('the last exercise analyzed is already chosen, and can be changed or cleared', async () => {
    mockApi.analysisHistory.mockResolvedValue([ENTRY(2, 'Lat Pulldown', 70, hoursAgo(5)), ENTRY(1, 'Front Squat', 80, hoursAgo(80))]);
    await open();
    await press('Choose a video');
    expect(await screen.findByRole('button', { name: 'Lat Pulldown, Change' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Analyze workout' })).not.toBeDisabled();
    await press('Lat Pulldown, Change');
    expect(await screen.findByText('Recent')).toBeOnTheScreen();
    await press('Front Squat');
    expect(await screen.findByRole('button', { name: 'Front Squat, Change' })).toBeOnTheScreen();
    await press('Clear selected exercise');
    expect(screen.getByRole('button', { name: 'Choose an exercise' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Analyze workout' })).toBeDisabled();
  });

  it('the picker offers a starter set, searches the library, and says when nothing matches', async () => {
    await open();
    await press('Choose a video');
    await press('Choose an exercise');
    expect(await screen.findByText('Suggested')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText(/Search for an exercise/), 'zzzz');
    expect(await screen.findByText('No exercises match "zzzz".')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText(/Search for an exercise/), 'front squat');
    expect(await screen.findByRole('button', { name: 'Front Squat' })).toBeOnTheScreen();
  });
});

describe('sending it', () => {
  it('uploads the chosen clip with the exercise, then opens the result and readies the form', async () => {
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    expect(mockApi.analyzeVideo).toHaveBeenCalledWith(CLIP.video, 'Front Squat');
    await opened();
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('video-ready')).toBeNull();
    await press('Choose a video'); // the next set keeps the exercise
    expect(await screen.findByRole('button', { name: 'Front Squat, Change' })).toBeOnTheScreen();
  });

  it('while it waits the set plays with the skeleton and the status lines go round', async () => {
    jest.useFakeTimers();
    const cleared = jest.spyOn(global, 'clearInterval');
    try {
      let finish: (v: unknown) => void = () => undefined;
      mockApi.analyzeVideo.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      await open();
      await press('Choose a video');
      await pickExercise('Front Squat');
      await press('Analyze workout');
      expect(screen.getByTestId('status-line')).toHaveTextContent('Loading video...');
      expect(screen.getByTestId('pose-video')).toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(2200);
      });
      expect(screen.getByTestId('status-line')).toHaveTextContent('Tracking joint positions...');
      await act(async () => {
        jest.advanceTimersByTime(2200 * 5);
      });
      expect(screen.getByTestId('status-line')).toHaveTextContent('Drafting your form report...');
      await act(async () => {
        jest.advanceTimersByTime(2200);
      });
      expect(screen.getByTestId('status-line')).toHaveTextContent('Loading video...');
      await act(async () => finish(RESULT));
      expect(mockRouter.push).toHaveBeenCalledWith(RESULT_PAGE);
      expect(screen.queryByTestId('status-line')).toBeNull();
      expect(cleared).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('the list of recent analyses is refreshed once a new one is saved', async () => {
    mockApi.analysisHistory.mockResolvedValueOnce([]).mockResolvedValue([ENTRY(31, 'Front Squat', 84, hoursAgo(0))]);
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    await opened();
    await waitFor(() => expect(mockApi.analysisHistory.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it.each([
    [new ApiError('You have used all of your analyses for today.', 429, {}, 3600), 'You have used all of your analyses for today.'],
    [new ApiError('Unsupported file type ".gif".', 400), 'Unsupported file type ".gif".'],
    [new ApiError('That file is too large.', 413), 'That file is too large.'],
    [new Error('boom'), "Couldn't analyze that. Check your connection and try again."],
  ])('a failure (%s) is shown in words, keeps the choices, and can be tried again', async (error, message) => {
    mockApi.analyzeVideo.mockRejectedValueOnce(error);
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Front Squat, Change' })).toBeOnTheScreen();
    expect(screen.getByTestId('video-ready')).toBeOnTheScreen();
    await press('Analyze workout');
    await opened();
    expect(mockApi.analyzeVideo).toHaveBeenCalledTimes(2);
  });

  it('a free account at its limit is offered Pro under the message', async () => {
    mockApi.analyzeVideo.mockRejectedValueOnce(new ApiError('You have used your analysis.', 429, { upgrade: true }, 3600));
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    // The bottom sheet rises by itself, and closing it leaves the link under the message.
    expect(screen.getByText(/Upgrade to RepCheck Pro for the full immersive experience/)).toBeTruthy();
    await press('Not now');
    expect(screen.queryByText(/full immersive experience/)).toBeNull();
    await press('Get more with Pro');
    expect(mockRouter.push).toHaveBeenLastCalledWith('/pro');
  });
});

describe('the AI consent gate', () => {
  beforeEach(() => {
    mockAuth.state = { status: 'ready', profile: { id: 'user-1', ai_consent: false } };
  });

  it('without consent nothing is sent: the question comes first, and it names videos', async () => {
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    expect(await screen.findByText('Allow AI features?')).toBeOnTheScreen();
    expect(screen.getByText(/Lift and challenge videos, for form scores and rep counts/)).toBeOnTheScreen();
    expect(mockApi.analyzeVideo).not.toHaveBeenCalled();
  });

  it('allowing records it, then sends the clip that was waiting', async () => {
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    await press('Allow');
    await opened();
    expect(mockApi.setAiConsent).toHaveBeenCalledWith(true);
    expect(mockAuth.refreshProfile).toHaveBeenCalled();
    expect(mockApi.analyzeVideo).toHaveBeenCalledWith(CLIP.video, 'Front Squat');
    expect(mockApi.setAiConsent.mock.invocationCallOrder[0]).toBeLessThan(mockApi.analyzeVideo.mock.invocationCallOrder[0]);
  });

  it('declining sends nothing and goes back to the form with the choices kept', async () => {
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    await press('Not now');
    expect(await screen.findByTestId('video-ready')).toBeOnTheScreen();
    expect(mockApi.analyzeVideo).not.toHaveBeenCalled();
    expect(mockApi.setAiConsent).not.toHaveBeenCalled();
  });

  it('if recording the choice fails, nothing is sent and the reason is shown', async () => {
    mockApi.setAiConsent.mockRejectedValueOnce(new ApiError('Could not save that.', 500));
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    await press('Allow');
    expect(await screen.findByText('Could not save that.')).toBeOnTheScreen();
    expect(mockApi.analyzeVideo).not.toHaveBeenCalled();
  });

  it('a server that says consent is missing (turned off on another device) leads to the question too', async () => {
    mockAuth.state = { status: 'ready', profile: { id: 'user-1', ai_consent: true } };
    mockApi.analyzeVideo.mockRejectedValueOnce(new ApiError('Allow AI features first.', 403, { needs_ai_consent: true }));
    await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    expect(await screen.findByText('Allow AI features?')).toBeOnTheScreen();
  });
});

describe('recent analyses', () => {
  it('lists the newest five with how long ago, the reps and the score; each opens', async () => {
    mockApi.analysisHistory.mockResolvedValue([
      ENTRY(6, 'Front Squat', 91, hoursAgo(2)),
      ENTRY(5, 'Lat Pulldown', 64, hoursAgo(30)),
      ENTRY(4, 'Deadlift', 30, hoursAgo(24 * 3 + 2), 3),
      ENTRY(3, 'Row', null, hoursAgo(24 * 5), null),
      ENTRY(2, 'Bench', 55, hoursAgo(24 * 6)),
      ENTRY(1, 'Curl', 77, hoursAgo(24 * 9)),
    ]);
    await open();
    expect(await screen.findByRole('button', { name: 'Front Squat, Today, score 91' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Lat Pulldown, Yesterday, score 64' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Deadlift, 3 days ago, score 30' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Row, 5 days ago, score —' })).toBeOnTheScreen();
    expect(screen.getByText('3 days ago · 3 reps')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Curl/ })).toBeNull();
    await press('Deadlift, 3 days ago, score 30');
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/analysis', params: { id: '4' } });
  });

  it('View full logs opens the history', async () => {
    mockApi.analysisHistory.mockResolvedValue([ENTRY(1, 'Curl', 77, hoursAgo(2))]);
    await open();
    await press('View full logs');
    expect(mockRouter.push).toHaveBeenCalledWith('/analysis-history');
  });

  it('says so when there are none, and offers no logs link', async () => {
    await open();
    expect(await screen.findByText('No analyses yet.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'View full logs' })).toBeNull();
  });

  it('says so when they could not be loaded and nothing is saved', async () => {
    mockApi.analysisHistory.mockRejectedValue(new ApiError('boom', 500));
    await open();
    expect(await screen.findByText("Couldn't load your analyses. Check your connection and try again.")).toBeOnTheScreen();
  });
});

describe('a fresh result', () => {
  it('is already known to the screen that opens over the tabs', async () => {
    const h = await open();
    await press('Choose a video');
    await pickExercise('Front Squat');
    await press('Analyze workout');
    await opened();
    expect(h.queryClient.getQueryData(['analyze', 'user-1', 'detail', 31])).toMatchObject({ id: 31, exercise_label: 'Front Squat' });
    expect(localClip(31)).toBe('file:///set.mov'); // the result plays the phone's own copy
  });
});
