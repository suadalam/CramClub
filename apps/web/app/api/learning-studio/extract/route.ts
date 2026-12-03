import { clientKey, createRateLimiter, errorResponse } from "@/lib/ai/http";
import { studioErrorResponse } from "@/lib/learning-studio/routeErrors";
import { MAX_PDF_BYTES, extractPdf } from "@/lib/learning-studio/server";
import { UploadRefError, filesFrom } from "@/lib/uploads/server";

export const runtime = "nodejs";
const allow = createRateLimiter(10, 60_000);

/**
 * POST multipart { file: PDF } → { pages: string[] }. The PDF is read in memory and not stored. A
 * PDF over 4 MB arrives as a reference to the bucket instead (lib/uploads), read back and deleted.
 */
export async function POST(request: Request) {
  if (!allow(clientKey(request)))
    return errorResponse("rate_limited", "Too many uploads at once. Wait a minute.", 429);
  let entry: FormDataEntryValue | null = null;
  try {
    entry = (await request.formData()).get("file");
  } catch {
    return errorResponse("bad_request", "Send the PDF as form data in a field called file.", 400);
  }
  if (entry === null) return errorResponse("bad_request", "Choose a PDF to upload.", 400);
  let file: File;
  try {
    [file] = (await filesFrom([entry])) as [File];
  } catch (err) {
    if (err instanceof UploadRefError) return errorResponse("bad_request", err.message, 400);
    return studioErrorResponse(err, "extract");
  }
  if (!file.name.toLowerCase().endsWith(".pdf") || (file.type && file.type !== "application/pdf")) {
    return errorResponse("bad_request", "Only PDF files are supported for now.", 400);
  }
  if (file.size === 0) return errorResponse("bad_request", "That file is empty.", 400);
  if (file.size > MAX_PDF_BYTES)
    return errorResponse("bad_request", "That PDF is over 15 MB.", 400);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
      return errorResponse("bad_request", "That file isn't a PDF.", 400);
    }
    return Response.json({ pages: await extractPdf(bytes) });
  } catch (err) {
    return studioErrorResponse(err, "extract");
  }
}
