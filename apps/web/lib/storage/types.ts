/**
 * Object storage for generated learning materials (narration MP3s, lesson documents).
 *
 * Driver "s3": an S3-compatible bucket (Cloudflare R2 in production) through @aws-sdk/client-s3,
 * chosen when OBJECT_STORAGE_ENDPOINT, _BUCKET, _ACCESS_KEY and _SECRET_KEY are set (server-only
 * env; never NEXT_PUBLIC_; the older VULTR_OBJECT_STORAGE_* names still work). The bucket is
 * PRIVATE: files are read only through the API after an access check, via short-lived presigned
 * GET URLs. Big uploads go straight from the browser to it through presigned PUT URLs.
 * Driver "local": files under apps/web/.data/storage for development (gitignored); read by
 * streaming through the API.
 *
 * Keys are deterministic, so a retried job overwrites rather than duplicates:
 *   lessons/<jobId>/lesson.json
 *   lessons/<jobId>/scene-<n>.mp3
 *   uploads/<uuid>/<n>        (a student's file on its way to the API; deleted once read)
 */

/** "s3": a bucket (R2); "local": files on disk (development). Jobs stored before the move
 * to R2 say "vultr", which is the same kind of storage. */
export type StorageDriver = "s3" | "local";

export interface StoredObject {
  key: string;
  size: number;
  contentType: string;
}

export interface ObjectStorage {
  readonly driver: StorageDriver;
  put(key: string, body: Uint8Array | string, contentType: string): Promise<StoredObject>;
  /** null when missing. */
  head(key: string): Promise<StoredObject | null>;
  /** Raw bytes (used by the worker and the local driver's streaming route). */
  get(key: string): Promise<Uint8Array | null>;
  /** A short-lived URL a browser may GET (s3), or null when the API must stream it (local). */
  signedGetUrl(key: string, ttlSeconds: number): Promise<string | null>;
  /**
   * A short-lived URL a browser may PUT exactly this file to (s3), or null when uploads must go
   * through the API instead (local).
   */
  signedPutUrl(
    key: string,
    contentType: string,
    size: number,
    ttlSeconds: number,
  ): Promise<string | null>;
  /** Removes an object (no error when it's already gone). */
  delete(key: string): Promise<void>;
  /** Deletes objects under `prefix` last written more than `ageMs` ago; returns how many. */
  sweep(prefix: string, ageMs: number): Promise<number>;
  /** For /api/health: can we reach the bucket? */
  ping(): Promise<boolean>;
}

export const lessonKey = (jobId: string) => `lessons/${jobId}/lesson.json`;
export const sceneAudioKey = (jobId: string, scene: number) =>
  `lessons/${jobId}/scene-${scene}.mp3`;
export const uploadKey = (id: string, n: number) => `uploads/${id}/${n}`;
/** uploads/<uuid>/<0-9>, as uploadKey makes them (what the API accepts back from a browser). */
export const UPLOAD_KEY =
  /^uploads\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9]$/;
