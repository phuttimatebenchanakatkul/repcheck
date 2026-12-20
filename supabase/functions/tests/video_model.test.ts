import { assertEquals } from "@std/assert";
import { VIDEO_MODEL, videoModel, videoOptions } from "../_shared/videoModel.ts";

Deno.test("video model: the clip graders use the fast model unless the VIDEO_MODEL secret names another", () => {
  assertEquals(videoModel(() => undefined), VIDEO_MODEL);
  assertEquals(videoModel(() => ""), VIDEO_MODEL);
  assertEquals(videoModel((n) => (n === "VIDEO_MODEL" ? "gemini-3.7-flash" : undefined)), "gemini-3.7-flash");
});

Deno.test("video model: the routes give the graders the fast model and more than the website's 60 seconds", () => {
  const options = videoOptions();
  assertEquals(options.model, videoModel());
  assertEquals(options.budgetSeconds > 60, true);
});
