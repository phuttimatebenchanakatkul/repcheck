/**
 * The clips graded since the app opened, by analysis id. The phone still has the file, so the result plays it at once instead of
 * downloading the server's copy, which the server does not keep at all for a clip over 50 MB.
 */
const clips = new Map<number, string>();

export function rememberClip(id: number, uri: string): void {
  clips.set(id, uri);
}

export function localClip(id: number): string | null {
  return clips.get(id) ?? null;
}
