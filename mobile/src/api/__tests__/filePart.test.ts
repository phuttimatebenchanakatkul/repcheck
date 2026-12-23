import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

import { filePart } from '../filePart';

const mockBytes = jest.fn(async () => new Uint8Array([0x66, 0x72, 0x61, 0x6d, 0x65]));
jest.mock('expo-file-system', () => ({ File: jest.fn().mockImplementation(() => ({ bytes: mockBytes })) }));

/** What React Native's FormData hands Expo's builder: its parts, in order, as [name, value]. */
const formOf = (...parts: [string, unknown][]) => ({ entries: () => parts }) as unknown as FormData;

/**
 * The app's global fetch is Expo's, which builds the multipart body with this converter. It does not understand React Native's old
 * `{ uri, name, type }` file object and throws before sending, which the app showed as "Could not reach the server" on every photo and
 * video upload (Analyze, food scan, challenge clip, check-in photo).
 */
describe('a file in an upload', () => {
  it('goes through Expo’s multipart builder as the file’s bytes, named and typed', async () => {
    const form = formOf(['video', filePart('file:///tmp/set.mov', 'set.mov', 'video/quicktime')], ['exercise', 'Squat']);
    const { body } = await convertFormDataAsync(form, 'BOUNDARY');
    const text = Buffer.from(body).toString('latin1');
    expect(text).toContain('content-disposition: form-data; name="video"; filename="set.mov"');
    expect(text).toContain('content-type: video/quicktime');
    expect(text).toContain('\r\n\r\nframe\r\n');
    expect(text).toContain('name="exercise"\r\n\r\nSquat');
    expect(mockBytes).toHaveBeenCalled();
  });

  it('is what the old { uri, name, type } object could not do', async () => {
    const old = { uri: 'file:///tmp/set.mov', name: 'set.mov', type: 'video/quicktime' };
    await expect(convertFormDataAsync(formOf(['video', old]), 'BOUNDARY')).rejects.toThrow('Unsupported FormDataPart');
  });
});
