import { randomUUID } from "node:crypto";
import { z } from "zod";
import { clientKey, createRateLimiter, readJson } from "@/lib/ai/http";
import { crossOriginRefused, crossOriginWrite } from "@/lib/auth/sameOrigin";
import { getStorage, storageUsable, uploadKey } from "@/lib/storage";
import { UPLOAD_LIMITS, type UploadGrant, uploadContentType } from "@/lib/uploads/types";

/**
 * POST /api/uploads { files: [{ name, size, type }] } → { uploads: [{ key, url, contentType }] }:
 * one presigned PUT URL per file, so a browser can send files bigger than Vercel's 4.5 MB request
 * limit straight to the bucket (lib/uploads/types.ts). Each URL takes exactly the declared type
 * and size, for UPLOAD_LIMITS.urlSeconds. The API that later receives the reference checks the
 * file like any other upload, then deletes it; the daily cron sweeps any left behind.
 * 400 bad request; 403 from another site; 429 too many; 413 where there's no bucket to send them
 * to (Vercel without one: files must fit in one request); 501 when storage is the local disk
 * (development), where the form should simply post the files.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allow = createRateLimiter(20, 10 * 60_000);
const NO_STORE = { "cache-control": "no-store" };
const fail = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status, headers: NO_STORE });

const Body = z.object({
  files: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        size: z.number().int().min(1),
        type: z.string().max(200),
      }),
    )
    .min(1)
    .max(UPLOAD_LIMITS.maxFiles),
});

export async function POST(request: Request) {
  if (crossOriginWrite(request)) return crossOriginRefused();
  if (!allow(clientKey(request)))
    return fail(429, "rate_limited", "That's a lot of uploads. Try again in a few minutes.");
  const body = Body.safeParse((await readJson(request)) ?? {});
  if (!body.success) return fail(400, "bad_request", "Choose up to 3 files to upload.");
  const big = body.data.files.find((f) => f.size > UPLOAD_LIMITS.maxBytes);
  if (big) return fail(400, "too_large", `${big.name} is over 15 MB.`);
  if (!storageUsable())
    return fail(
      413,
      "too_large",
      "Files over 4 MB in all can't be uploaded here yet. Try a smaller file, or fewer at once.",
    );
  const storage = getStorage();
  const id = randomUUID();
  const uploads: UploadGrant["uploads"] = [];
  for (const [i, f] of body.data.files.entries()) {
    const key = uploadKey(id, i);
    const contentType = uploadContentType(f.type);
    const url = await storage.signedPutUrl(key, contentType, f.size, UPLOAD_LIMITS.urlSeconds);
    if (!url) return fail(501, "direct_upload_unavailable", "Post the files directly.");
    uploads.push({ key, url, contentType });
  }
  return Response.json({ uploads } satisfies UploadGrant, { headers: NO_STORE });
}
