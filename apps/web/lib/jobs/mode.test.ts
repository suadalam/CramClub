import { describe, expect, it } from "vitest";
import { inlineLessonJobs } from "./mode";

describe("who runs lesson jobs", () => {
  it("is the web app itself on Vercel, a worker process elsewhere, unless LESSON_JOBS says", () => {
    expect(inlineLessonJobs({})).toBe(false);
    expect(inlineLessonJobs({ VERCEL: "1" })).toBe(true);
    expect(inlineLessonJobs({ VERCEL: "1", LESSON_JOBS: "worker" })).toBe(false);
    expect(inlineLessonJobs({ LESSON_JOBS: "inline" })).toBe(true);
  });
});
