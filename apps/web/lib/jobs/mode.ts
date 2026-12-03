/**
 * Who runs lesson jobs. "worker": a separate long-lived process (apps/web/worker; `pnpm dev` starts
 * one locally). "inline": the web app itself, in the background of a request (lib/jobs/runner.ts),
 * for hosts with no processes between requests, like Vercel. Inline is the default on Vercel
 * (VERCEL is set there); LESSON_JOBS=inline or =worker overrides it anywhere.
 */
export function inlineLessonJobs(env: Record<string, string | undefined> = process.env): boolean {
  const mode = env.LESSON_JOBS?.trim();
  if (mode === "inline") return true;
  if (mode === "worker") return false;
  return !!env.VERCEL;
}
