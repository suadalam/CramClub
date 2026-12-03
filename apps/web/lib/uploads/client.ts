import {
  DIRECT_UPLOAD_OVER,
  type UploadGrant,
  type UploadedFileRef,
  uploadContentType,
} from "./types";

/** Uploading to the bucket failed; the message is safe to show. */
export class DirectUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DirectUploadError";
  }
}

/**
 * The form to post: unchanged when its files are small (or the server can't take direct uploads),
 * else a copy whose files in `field` were sent to the bucket first and are now references
 * (lib/uploads/types.ts). Throws DirectUploadError when sending a file fails.
 */
export async function withBigFilesUploaded(form: FormData, field: string): Promise<FormData> {
  const files = form.getAll(field).filter((f): f is File => f instanceof File);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (!files.length || total <= DIRECT_UPLOAD_OVER) return form;

  let grant: UploadGrant;
  try {
    const res = await fetch("/api/uploads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        files: files.map((f) => ({ name: f.name, size: f.size, type: uploadContentType(f.type) })),
      }),
      cache: "no-store",
      credentials: "same-origin",
    });
    // 501: this server keeps files on its own disk (development), which takes them directly.
    if (res.status === 501) return form;
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
      throw new DirectUploadError(
        typeof message === "string"
          ? message
          : `The server couldn't take the upload (${res.status}).`,
      );
    }
    grant = body as UploadGrant;
    if (!Array.isArray(grant?.uploads) || grant.uploads.length !== files.length)
      throw new DirectUploadError("The server sent something unexpected.");
  } catch (err) {
    if (err instanceof DirectUploadError) throw err;
    throw new DirectUploadError("Couldn't reach the library's server.");
  }

  await Promise.all(
    files.map(async (file, i) => {
      const up = grant.uploads[i]!;
      let res: Response;
      try {
        res = await fetch(up.url, {
          method: "PUT",
          headers: { "content-type": up.contentType },
          body: file,
        });
      } catch {
        throw new DirectUploadError(`Couldn't upload ${file.name}. Check your connection.`);
      }
      if (!res.ok) throw new DirectUploadError(`Couldn't upload ${file.name} (${res.status}).`);
    }),
  );

  const out = new FormData();
  for (const [name, value] of form.entries()) {
    if (name === field && value instanceof File) {
      const i = files.indexOf(value);
      const ref: UploadedFileRef = {
        key: grant.uploads[i]!.key,
        name: value.name,
        type: grant.uploads[i]!.contentType,
      };
      out.append(name, JSON.stringify(ref));
    } else out.append(name, value);
  }
  return out;
}
