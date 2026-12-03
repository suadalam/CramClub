import "server-only";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { INTERNAL_SIGNATURE_HEADER, INTERNAL_TIMESTAMP_HEADER, signInternal } from "@ovr/shared";
import { db } from "@/lib/learning/server/db";
import { storageUsable } from "@/lib/storage";
import { inlineLessonJobs } from "./mode";
import { processClaimedJob } from "./pipeline";
import {
  type JobRow,
  claimLessonJob,
  nextClaimableInSeconds,
  waitingForRunner,
  workerBeat,
} from "./server";
import { liveDeps } from "./services";

/**
 * Lesson jobs with no worker process (lib/jobs/mode.ts "inline", the default on Vercel, where
 * nothing runs between requests). A signed POST /api/internal/lesson-jobs starts a RUN in the
 * background of that request (after()): it claims and processes jobs for RUN_BUDGET_MS, so a step
 * it starts can still finish inside the function's 300 s limit (a Gemini lesson takes a minute or
 * two). A job still going when the budget ends is handed back at its next step boundary, its
 * checkpoint keeping the finished work, and the run asks for another run, at most MAX_HOPS in a
 * row. Runs are started by:
 *   - a new or retried lesson (the lessons API, the Librarian),
 *   - a status poll that finds a busy job nobody holds (a run was cut off, or a retry came due),
 *   - the daily cron (vercel.json), for anything stranded with nobody watching.
 * Two runs at once are fine: claims use FOR UPDATE SKIP LOCKED, so each job has one owner.
 */

/** Work time per run; the rest of maxDuration (300 s) is room for the last step to finish. */
export const RUN_BUDGET_MS = 150_000;
/** Runs that may chain one after another (about 50 minutes of work, or waiting for retries). */
export const MAX_HOPS = 20;
export const RUN_PATH = "/api/internal/lesson-jobs";

/** Asks for a run in a new invocation (a signed request to this app). Never throws. */
export async function startLessonRun(hop = 0): Promise<void> {
  if (!inlineLessonJobs() || !storageUsable()) return;
  const secret = process.env.GAME_TICKET_SECRET?.trim();
  const base = process.env.APP_BASE_URL?.trim();
  if (!secret || !base) {
    console.error("[lesson-jobs] can't start a run: set GAME_TICKET_SECRET and APP_BASE_URL");
    return;
  }
  const body = JSON.stringify({ hop });
  const timestamp = Date.now();
  try {
    const res = await fetch(new URL(RUN_PATH, base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [INTERNAL_SIGNATURE_HEADER]: await signInternal(secret, timestamp, body),
        [INTERNAL_TIMESTAMP_HEADER]: String(timestamp),
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[lesson-jobs] run request answered ${res.status}`);
  } catch (err) {
    console.error(`[lesson-jobs] run request failed: ${(err as Error).message}`);
  }
}

/** For status polls: starts a run when this busy job has nobody working on it. */
export async function startRunIfWaiting(row: JobRow): Promise<void> {
  if (inlineLessonJobs() && waitingForRunner(row)) await startLessonRun();
}

/** One run: claims and processes jobs until the budget is spent or nothing is left. */
export async function runLessonJobs(hop = 0, budgetMs = RUN_BUDGET_MS): Promise<void> {
  const sql = db();
  if (!sql) return;
  const runner = `run-${randomUUID().slice(0, 8)}`;
  const log = (line: string) => console.log(`[lesson-jobs ${runner}] ${line}`);
  const deadline = Date.now() + budgetMs;
  const stop = AbortSignal.timeout(budgetMs);
  await workerBeat(sql, "vercel").catch(() => {});
  let failedClaims = 0;
  while (!stop.aborted) {
    let job;
    try {
      job = await claimLessonJob(sql, runner);
    } catch (err) {
      log(`claim failed: ${(err as Error).message}`);
      if (++failedClaims >= 3) return;
      await sleep(2_000, undefined, { signal: stop }).catch(() => {});
      continue;
    }
    if (!job) {
      const wait = await nextClaimableInSeconds(sql).catch(() => null);
      if (wait === null) return;
      // A retry comes due soon: wait for it here if it fits, else hand over to the next run.
      if (Date.now() + wait * 1000 >= deadline) break;
      await sleep(wait * 1000 + 250, undefined, { signal: stop }).catch(() => {});
      continue;
    }
    const started = Date.now();
    log(`claimed job ${job.id} (attempt ${job.attempts}, ${job.status})`);
    try {
      const result = await processClaimedJob(sql, job, liveDeps(sql), { signal: stop, log });
      log(`job ${job.id} ${result} in ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (err) {
      // Couldn't even record the outcome (database down): the lease runs out and it's retried.
      log(`job ${job.id} outcome not recorded: ${(err as Error).message}`);
    }
  }
  // Out of time with work left (a job handed back, or a retry not due yet): chain another run.
  const left = await nextClaimableInSeconds(sql).catch(() => null);
  if (left === null) return;
  if (hop + 1 >= MAX_HOPS) {
    log(`stopping after ${MAX_HOPS} runs in a row; the next status poll or the cron resumes`);
    return;
  }
  await startLessonRun(hop + 1);
}
