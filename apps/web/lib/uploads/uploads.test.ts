import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getStorage, uploadKey } from "@/lib/storage";
import { UploadRefError, filesFrom } from "./server";
import { uploadContentType } from "./types";

const ID = "0b6d3c3e-5f0a-4a51-9d0e-3c9b1f2a4e5d";

describe("files that went to the bucket first", () => {
  let dir: string;
  const saved = { ...process.env };
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ovr-uploads-"));
    for (const k of Object.keys(process.env)) if (/OBJECT_STORAGE_/.test(k)) delete process.env[k];
    process.env.LOCAL_STORAGE_DIR = dir;
  });
  afterEach(async () => {
    process.env = { ...saved };
    await rm(dir, { recursive: true, force: true });
  });

  it("reads a referenced upload back as a file, then deletes it", async () => {
    const key = uploadKey(ID, 0);
    await getStorage().put(key, "%PDF-1.7 hello", "application/pdf");
    const direct = new File(["notes"], "notes.txt", { type: "text/plain" });
    const [a, b] = await filesFrom([
      direct,
      JSON.stringify({ key, name: "Week 3.pdf", type: "application/pdf" }),
    ]);
    expect(a).toBe(direct);
    expect(b!.name).toBe("Week 3.pdf");
    expect(b!.type).toBe("application/pdf");
    expect(await b!.text()).toBe("%PDF-1.7 hello");
    await new Promise((r) => setTimeout(r, 20));
    expect(await getStorage().get(key)).toBeNull();
  });

  it("refuses references it didn't hand out, and ones that never arrived", async () => {
    for (const bad of [
      "not json",
      JSON.stringify({ key: "lessons/x/lesson.json", name: "a.pdf", type: "application/pdf" }),
      JSON.stringify({ key: `uploads/${ID}/../../x`, name: "a.pdf", type: "application/pdf" }),
      JSON.stringify({ key: uploadKey(ID, 0), name: 5, type: "application/pdf" }),
    ])
      await expect(filesFrom([bad])).rejects.toBeInstanceOf(UploadRefError);
    await expect(
      filesFrom([JSON.stringify({ key: uploadKey(ID, 1), name: "a.pdf", type: "" })]),
    ).rejects.toThrow(/didn't finish uploading/);
  });

  it("uploads untyped files as octet-stream and gives them back untyped", async () => {
    expect(uploadContentType("")).toBe("application/octet-stream");
    expect(uploadContentType("text/markdown")).toBe("text/markdown");
    expect(uploadContentType("bad type; x=1")).toBe("application/octet-stream");
    const key = uploadKey(ID, 2);
    await getStorage().put(key, "# hi", "application/octet-stream");
    const [f] = await filesFrom([
      JSON.stringify({ key, name: "notes.md", type: "application/octet-stream" }),
    ]);
    expect(f!.type).toBe("");
  });
});
