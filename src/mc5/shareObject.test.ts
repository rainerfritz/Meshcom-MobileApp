import { describe, expect, it, vi } from "vitest";
import { C2_HEADER, safeFileName, shareObject } from "./shareObject";
import type { ShareDeps } from "./shareObject";
import { Format, Kind } from "./types";
import type { StoredObject } from "./types";

function pngBytes(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  b[24] = 8; b[25] = 2;
  return b;
}

const obj = (p: Partial<StoredObject>): StoredObject => ({
  id: 1, direction: 1, peer: "DL1ABC-1", ownCall: "DK5EN-1", kind: Kind.file, format: Format.other, name: "a.txt",
  size: 3, at: 0, seen: true, state: "done", reason: 0, ...p,
});

function deps(native: boolean, shareImpl?: () => Promise<unknown>) {
  const d = {
    isNative: () => native,
    filesystem: {
      writeFile: vi.fn(async (o: { path: string }) => ({ uri: `file:///cache/${o.path}` })),
      readdir: vi.fn(async () => ({ files: [{ name: "old.bin" }] })),
      deleteFile: vi.fn(async () => undefined),
    },
    share: { share: vi.fn(shareImpl ?? (async () => ({}))) },
    download: vi.fn(),
  };
  return { d, typed: d as unknown as ShareDeps };
}

describe("safeFileName", () => {
  it("removes path parts", () => {
    expect(safeFileName(obj({ name: "../../etc/passwd" }))).toBe("passwd");
    expect(safeFileName(obj({ name: "..\\..\\x.txt" }))).toBe("x.txt");
  });
  it("never returns an empty name or a leading dot", () => {
    expect(safeFileName(obj({ name: "..." }))).toBe("file");
    expect(safeFileName(obj({ name: ".hidden" }))).toBe("hidden");
    expect(safeFileName(obj({ name: "" }))).toBe("file");
  });
  it("replaces control and direction characters and keeps letters", () => {
    expect(safeFileName(obj({ name: "Gr\u00fc\u202Ee\u0000.txt" }))).toBe("Gr\u00fc_e_.txt");
  });
  it("limits to 60 characters and keeps the extension", () => {
    const n = safeFileName(obj({ name: `${"a".repeat(200)}.pdf` }));
    expect(n.length).toBe(60);
    expect(n.endsWith(".pdf")).toBe(true);
  });
  it("uses the type of the sniffed image and .c2 for voice", () => {
    expect(safeFileName(obj({ kind: Kind.image, format: Format.png, name: "x.exe" }))).toBe("x.png");
    expect(safeFileName(obj({ kind: Kind.image, name: "x.html" }), Format.jpeg)).toBe("x.jpg");
    expect(safeFileName(obj({ kind: Kind.voice, format: Format.codec2_1200, name: "v.wav" }))).toBe("v.c2");
  });
});

describe("shareObject", () => {
  it("native: removes older files first, writes into the cache folder, shares the uri", async () => {
    const { d, typed } = deps(true);
    await shareObject(obj({}), new Uint8Array([104, 105]), typed);
    expect(d.filesystem.deleteFile.mock.invocationCallOrder[0]).toBeLessThan(d.filesystem.writeFile.mock.invocationCallOrder[0]);
    expect(d.filesystem.deleteFile).toHaveBeenCalledWith({ path: "mc5share/old.bin", directory: "CACHE" });
    expect(d.filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: "mc5share/a.txt", data: "aGk=", directory: "CACHE" }));
    expect(d.share.share).toHaveBeenCalledWith(expect.objectContaining({ files: ["file:///cache/mc5share/a.txt"] }));
  });
  it("native: a cancelled share sheet is no error, another failure is", async () => {
    await expect(shareObject(obj({}), new Uint8Array(1), deps(true, async () => { throw new Error("Share canceled"); }).typed)).resolves.toBeUndefined();
    await expect(shareObject(obj({}), new Uint8Array(1), deps(true, async () => { throw new Error("boom"); }).typed)).rejects.toThrow("boom");
  });
  it("native: voice gets the c2 header", async () => {
    const { d, typed } = deps(true);
    await shareObject(obj({ kind: Kind.voice, format: Format.codec2_1200, name: "v" }), new Uint8Array([1]), typed);
    const arg = d.filesystem.writeFile.mock.calls[0][0] as unknown as { path: string; data: string };
    expect(arg.path).toBe("mc5share/v.c2");
    expect(Array.from(atob(arg.data), c => c.charCodeAt(0))).toEqual([...C2_HEADER, 1]);
  });
  it("web: a file that claims to be an image stays octet-stream", async () => {
    const { d, typed } = deps(false);
    await shareObject(obj({ kind: Kind.image, format: Format.png, name: "x.png" }), new TextEncoder().encode("<svg onload=alert(1)>"), typed);
    const [blob, name] = d.download.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe("application/octet-stream");
    expect(name).toBe("x.bin");
  });
  it("web: a confirmed image gets its image type", async () => {
    const { d, typed } = deps(false);
    await shareObject(obj({ kind: Kind.image, format: Format.png, name: "x" }), pngBytes(10, 10), typed);
    const [blob, name] = d.download.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe("image/png");
    expect(name).toBe("x.png");
  });
  it("web: a file is octet-stream", async () => {
    const { d, typed } = deps(false);
    await shareObject(obj({}), new Uint8Array(2), typed);
    expect((d.download.mock.calls[0] as [Blob])[0].type).toBe("application/octet-stream");
  });
});
