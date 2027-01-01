import * as ImagePicker from 'expo-image-picker';

import { MAX_RECORD_SECONDS, chooseVideo } from '../videos';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  VideoExportPreset: { H264_1280x720: 6 },
}));
const picker = ImagePicker as unknown as Record<'launchImageLibraryAsync', jest.Mock>;

const asset = { uri: 'file:///set.mov', fileName: 'IMG_9.MOV', mimeType: 'video/quicktime' };
const OPTIONS = { mediaTypes: ['videos'], allowsEditing: false, videoMaxDuration: MAX_RECORD_SECONDS, videoExportPreset: 6 };

beforeEach(() => jest.clearAllMocks());

describe('chooseVideo', () => {
  it('opens the library, limited to the length the server grades, and returns the clip', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [asset] });
    expect(await chooseVideo()).toEqual({ kind: 'video', video: { uri: 'file:///set.mov', name: 'IMG_9.MOV', mimeType: 'video/quicktime' } });
    expect(picker.launchImageLibraryAsync).toHaveBeenCalledWith(OPTIONS);
    expect(MAX_RECORD_SECONDS).toBe(65);
  });

  it('cancelling is cancelled, with or without assets', async () => {
    for (const result of [{ canceled: true, assets: [asset] }, { canceled: false, assets: [] }, { canceled: false, assets: null }]) {
      picker.launchImageLibraryAsync.mockResolvedValueOnce(result);
      expect(await chooseVideo()).toEqual({ kind: 'cancelled' });
    }
  });

  it('a clip that arrives without a name or type has neither', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///x', fileName: null, mimeType: undefined }] });
    expect(await chooseVideo()).toEqual({ kind: 'video', video: { uri: 'file:///x', name: undefined, mimeType: undefined } });
  });
});
