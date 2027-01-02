import { Directory, File, Paths } from 'expo-file-system';

/** The website's model (templates/index.html POSE_MODEL_URL): about 9 MB, fetched once and kept in the cache. */
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';

let pending: Promise<string | null> | null = null;

async function fetchModel(): Promise<string | null> {
  try {
    const folder = new Directory(Paths.cache, 'pose');
    const model = new File(folder, 'pose_landmarker_full.task');
    if (model.exists) return model.uri;
    folder.create({ idempotent: true, intermediates: true });
    // Downloaded under another name first, so a download cut off half way is never taken for the model.
    const part = new File(folder, 'download.part');
    if (part.exists) part.delete();
    await File.downloadFileAsync(MODEL_URL, part);
    part.move(model);
    return model.uri;
  } catch {
    return null;
  }
}

/** The model's path on the phone, or null if it can't be had right now (offline): the next call tries again. */
export function poseModel(): Promise<string | null> {
  pending ??= fetchModel().then((uri) => {
    if (!uri) pending = null;
    return uri;
  });
  return pending;
}
