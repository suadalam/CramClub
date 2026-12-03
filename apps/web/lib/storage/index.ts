import "server-only";
import { createHash } from "node:crypto";
import { type Env, createLocalStorage, defaultLocalRoot } from "./local";
import { type S3Config, createS3Storage } from "./s3";
import type { ObjectStorage, StorageDriver } from "./types";

export * from "./types";

/**
 * The object storage for generated learning materials, picked from the environment at call time
 * (the web app and the lesson-job runner share this): an S3-compatible bucket (Cloudflare R2 in
 * production) when all four OBJECT_STORAGE_* settings are present, local disk otherwise. The older
 * VULTR_OBJECT_STORAGE_* names are read when no OBJECT_STORAGE_* one is set. A partial setup is
 * an error rather than a silent fallback, so production never writes students' files to a
 * server's disk by mistake. Errors name the missing settings, never their values.
 */

const FIELDS = ["endpoint", "bucket", "accessKeyId", "secretAccessKey"] as const;
const NAMES = (prefix: string) => ({
  endpoint: `${prefix}_ENDPOINT`,
  bucket: `${prefix}_BUCKET`,
  accessKeyId: `${prefix}_ACCESS_KEY`,
  secretAccessKey: `${prefix}_SECRET_KEY`,
  region: `${prefix}_REGION`,
});

export class StorageConfigError extends Error {
  constructor(missing: string[]) {
    super(`Object storage is partly configured: set ${missing.join(", ")}`);
    this.name = "StorageConfigError";
  }
}

/** The bucket settings, null when none are set; throws if only some are. */
export function s3ConfigFromEnv(env: Env = process.env): S3Config | null {
  const set = (prefix: string) => Object.values(NAMES(prefix)).some((name) => env[name]?.trim());
  const prefix =
    set("OBJECT_STORAGE") || !set("VULTR_OBJECT_STORAGE")
      ? "OBJECT_STORAGE"
      : "VULTR_OBJECT_STORAGE";
  const names = NAMES(prefix);
  const values = Object.fromEntries(
    FIELDS.map((field) => [field, env[names[field]]?.trim() ?? ""]),
  ) as Record<(typeof FIELDS)[number], string>;
  const missing = FIELDS.filter((field) => !values[field]).map((field) => names[field]);
  if (missing.length === FIELDS.length) return null;
  if (missing.length) throw new StorageConfigError(missing);
  const endpoint = /^https?:\/\//i.test(values.endpoint)
    ? values.endpoint.replace(/\/+$/, "")
    : `https://${values.endpoint.replace(/\/+$/, "")}`;
  return {
    ...values,
    endpoint,
    region: env[names.region]?.trim() || "us-east-1",
  };
}

let cached: { signature: string; storage: ObjectStorage } | null = null;

export function getStorage(env: Env = process.env): ObjectStorage {
  const s3 = s3ConfigFromEnv(env);
  const signature = s3
    ? `s3|${s3.endpoint}|${s3.region}|${s3.bucket}|${s3.accessKeyId}|${createHash("sha256").update(s3.secretAccessKey).digest("hex")}`
    : `local|${defaultLocalRoot(env)}`;
  if (cached?.signature !== signature)
    cached = {
      signature,
      storage: s3 ? createS3Storage(s3) : createLocalStorage(defaultLocalRoot(env)),
    };
  return cached.storage;
}

/** Which driver getStorage() would use, without throwing (for status pages and logs). */
export function storageDriver(env: Env = process.env): StorageDriver | "invalid" {
  try {
    return s3ConfigFromEnv(env) ? "s3" : "local";
  } catch {
    return "invalid";
  }
}

/**
 * Whether files can be stored at all: a bucket anywhere, or the local disk anywhere but Vercel
 * (read-only there). Without it, cloud lessons and big uploads are switched off (docs/hosting.md).
 */
export function storageUsable(env: Env = process.env): boolean {
  const driver = storageDriver(env);
  return driver === "s3" || (driver === "local" && !env.VERCEL);
}

/** A driver name as stored with a job: rows from before the move to R2 say "vultr". */
export const storedDriver = (value: unknown): StorageDriver => (value === "local" ? "local" : "s3");
