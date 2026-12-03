/**
 * Big files go straight to the bucket. Vercel refuses request bodies over 4.5 MB, but students may
 * upload PDFs and notes of up to 15 MB. So a form whose files add up to more than
 * DIRECT_UPLOAD_OVER asks POST /api/uploads for a presigned PUT URL per file, sends each file
 * to the bucket, and then posts the form with each file replaced by a JSON reference
 * ({ key, name, type }). The API reads the file back from the bucket and deletes it. Smaller
 * forms (and local development, whose disk storage can't sign URLs) post the files themselves, as
 * before.
 */

/** Forms whose files add up to more than this go through the bucket (under Vercel's 4.5 MB). */
export const DIRECT_UPLOAD_OVER = 4 * 1024 * 1024;

export const UPLOAD_LIMITS = {
  maxFiles: 3,
  maxBytes: 15 * 1024 * 1024,
  /** Seconds a presigned PUT URL stays valid. */
  urlSeconds: 600,
} as const;

/** POST /api/uploads body. */
export interface UploadRequest {
  files: { name: string; size: number; type: string }[];
}

/** POST /api/uploads answer: one entry per requested file, in order. 501 when unavailable. */
export interface UploadGrant {
  uploads: { key: string; url: string; contentType: string }[];
}

/** What stands in for a file in the form once it's in the bucket (JSON in the same field). */
export interface UploadedFileRef {
  key: string;
  name: string;
  type: string;
}

/** The Content-Type a file is uploaded with (and that its presigned URL pins). */
export const uploadContentType = (type: string) =>
  /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/octet-stream";
