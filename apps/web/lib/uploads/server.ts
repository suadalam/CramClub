import "server-only";
import { UPLOAD_KEY, getStorage } from "@/lib/storage";
import { UPLOAD_LIMITS, type UploadedFileRef } from "./types";

/** A form entry that is neither a file nor a valid upload reference, or a missing upload. */
export class UploadRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRefError";
  }
}

function parseRef(value: string): UploadedFileRef {
  let ref: Partial<UploadedFileRef>;
  try {
    ref = JSON.parse(value) as Partial<UploadedFileRef>;
  } catch {
    throw new UploadRefError("That upload isn't valid.");
  }
  if (
    typeof ref.key !== "string" ||
    !UPLOAD_KEY.test(ref.key) ||
    typeof ref.name !== "string" ||
    ref.name.length > 300 ||
    typeof ref.type !== "string" ||
    ref.type.length > 200
  )
    throw new UploadRefError("That upload isn't valid.");
  return { key: ref.key, name: ref.name, type: ref.type };
}

/**
 * A form field's entries as files: files posted directly stay as they are; references to files a
 * browser put in the bucket (lib/uploads/types.ts) are read back from it and then deleted.
 */
export async function filesFrom(entries: FormDataEntryValue[]): Promise<File[]> {
  const storage = getStorage();
  const out: File[] = [];
  for (const entry of entries) {
    if (entry instanceof File) {
      out.push(entry);
      continue;
    }
    const ref = parseRef(entry);
    const bytes = await storage.get(ref.key);
    if (!bytes) throw new UploadRefError(`${ref.name} didn't finish uploading. Try again.`);
    storage.delete(ref.key).catch(() => {});
    if (bytes.byteLength > UPLOAD_LIMITS.maxBytes)
      throw new UploadRefError(`${ref.name} is over 15 MB.`);
    // A file the browser had no type for was sent as octet-stream: give it back no type, as a
    // direct post would, so the routes' name-based checks treat both the same.
    const type = ref.type === "application/octet-stream" ? "" : ref.type;
    out.push(new File([bytes as BlobPart], ref.name, { type }));
  }
  return out;
}
