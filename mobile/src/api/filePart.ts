import { File } from 'expo-file-system';

/**
 * A photo or video on the phone, as a part of a FormData upload.
 *
 * React Native's own `{ uri, name, type }` file object is NOT understood by Expo's `fetch` (the global one in this app): it throws
 * "Unsupported FormDataPart implementation" before anything is sent, which the app showed as "Could not reach the server" on every
 * photo and video upload. Expo's `fetch` reads a part that has `bytes()`, so this hands it the file's bytes, read when the request is
 * built. `uri` stays on the object for React Native's own FormData, which reads files by that.
 */
export function filePart(uri: string, name: string, type: string): Blob {
  return { uri, name, type, bytes: () => new File(uri).bytes() } as unknown as Blob;
}
