/**
 * The model that watches a clip (the form grader and the challenge rep counter).
 *
 * Both are hand-ported from the website's Python, whose numbers pin gemini-3.6-flash and gemini-3.5-flash. On 2026-12-20 those two
 * took 45 s to more than 2 minutes to read a 10-second test clip, so every real clip ran past the 60 s budget and the app said "That
 * analysis took longer than 60 seconds". gemini-3.7-flash and gemini-3.8-flash read the same clip in about 7 s. The generated data
 * files are left as they are (a test checks they match the Python); this is the one place that picks the model for video.
 *
 * The VIDEO_MODEL secret moves it again without a redeploy.
 */
export const VIDEO_MODEL = "gemini-3.8-flash";

export const videoModel = (get: (name: string) => string | undefined = (n) => Deno.env.get(n)): string => get("VIDEO_MODEL") || VIDEO_MODEL;
