import { INTERNAL_SIGNATURE_HEADER, INTERNAL_TIMESTAMP_HEADER, verifyInternal } from "@ovr/shared";
import { after } from "next/server";
import { inlineLessonJobs } from "@/lib/jobs/mode";
import { MAX_HOPS, runLessonJobs } from "@/lib/jobs/runner";
import { getStorage } from "@/lib/storage";

/**
 * Starts a lesson-job run in the background of this request (lib/jobs/runner.ts), where the web
 * app runs jobs itself (Vercel). Server-to-server only:
 *   POST { hop } signed like the game server's internal calls (GAME_TICKET_SECRET; this app
 *        sends it to itself when a lesson is queued, retried or found waiting) → 202
 *   GET  from Vercel Cron, with "Authorization: Bearer $CRON_SECRET" → 202 (once a day: also
 *        deletes uploads a browser left in the bucket more than a day ago, lib/uploads)
 * 401 unsigned or bad; 404 where a worker process runs jobs instead; 503 without the secret.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const HEADERS = { "cache-control": "no-store" };
const answer = (status: number, code?: string) =>
  Response.json(code ? { error: { code } } : { ok: true }, { status, headers: HEADERS });

export async function POST(request: Request) {
  if (!inlineLessonJobs()) return answer(404, "not_found");
  const secret = process.env.GAME_TICKET_SECRET?.trim();
  if (!secret) return answer(503, "not_configured");
  if (Number(request.headers.get("content-length") ?? 0) > 1024) return answer(413, "too_large");
  const raw = await request.text();
  if (raw.length > 1024) return answer(413, "too_large");
  const check = await verifyInternal(
    secret,
    request.headers.get(INTERNAL_SIGNATURE_HEADER),
    request.headers.get(INTERNAL_TIMESTAMP_HEADER),
    raw,
  );
  if (!check.ok) return answer(401, "unauthorized");
  let hop = 0;
  try {
    const n = (JSON.parse(raw) as { hop?: unknown }).hop;
    if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n < MAX_HOPS) hop = n;
  } catch {
    return answer(400, "bad_request");
  }
  after(() => runLessonJobs(hop));
  return answer(202);
}

export async function GET(request: Request) {
  if (!inlineLessonJobs()) return answer(404, "not_found");
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return answer(503, "not_configured");
  if (request.headers.get("authorization") !== `Bearer ${secret}`)
    return answer(401, "unauthorized");
  after(async () => {
    try {
      const swept = await getStorage().sweep("uploads/", 24 * 3600_000);
      if (swept) console.log(`[lesson-jobs] cron: deleted ${swept} abandoned upload(s)`);
    } catch (err) {
      console.error(`[lesson-jobs] cron: sweeping uploads failed: ${(err as Error).message}`);
    }
    await runLessonJobs(0);
  });
  return answer(202);
}
