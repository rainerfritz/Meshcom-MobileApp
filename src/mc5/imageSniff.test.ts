import { describe, expect, it } from "vitest";
import { ImageError, shrinkImage, sniffImage, sniffInput, sniffInputBlob } from "./image";
import { fakeEnv, jpegHead } from "./imageFake";
import { Format } from "./types";

const b = (s: string): number[] => [...Buffer.from(s)];
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const le16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const box = (type: string, body: number[]): number[] => [...be32(8 + body.length), ...b(type), ...body];
const ispe = (w: number, h: number): number[] => box("ispe", [0, 0, 0, 0, ...be32(w), ...be32(h)]);

/** ISO image file with one ispe box per given size, in that order. */
function isoImage(brand: string, sizes: [number, number][]): Uint8Array<ArrayBuffer> {
  const ipco = box("ipco", sizes.flatMap(([w, h]) => ispe(w, h)));
  const meta = box("meta", [0, 0, 0, 0, ...box("iprp", ipco)]);
  return Uint8Array.from([...box("ftyp", [...b(brand), 0, 0, 0, 0, ...b(brand)]), ...meta]);
}

const gif = (w: number, h: number): Uint8Array<ArrayBuffer> => Uint8Array.from([...b("GIF89a"), ...le16(w), ...le16(h), 0, 0, 0, ...new Array<number>(20).fill(0)]);
const bmp = (w: number, h: number, dib = 40): Uint8Array<ArrayBuffer> => {
  const head = [...b("BM"), ...le32(60), 0, 0, 0, 0, ...le32(54), ...le32(dib), ...le32(w), ...le32(h), ...le16(1), ...le16(24)];
  return Uint8Array.from([...head, ...new Array<number>(Math.max(0, 60 - head.length)).fill(0)]);
};

/** JPEG with n APP1 segments of 64 kB in front of the SOF. */
function farJpeg(n: number, w: number, h: number): Blob {
  const app = new Uint8Array(2 + 65535);
  app.set([0xff, 0xe1, 0xff, 0xff]);
  const parts: BlobPart[] = [Uint8Array.from([0xff, 0xd8])];
  for (let i = 0; i < n; i++) parts.push(app);
  parts.push(jpegHead(w, h).subarray(8)); // from the SOF marker on
  return new Blob(parts, { type: "image/jpeg" });
}

describe("sniffImage", () => {
  it("reads JPEG size", () => {
    expect(sniffImage(jpegHead(640, 480))).toEqual({ mime: "image/jpeg", format: Format.jpeg, width: 640, height: 480 });
  });

  it("reads PNG size", () => {
    const d = new Uint8Array(33);
    d.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 0, 200]);
    expect(sniffImage(d)).toEqual({ mime: "image/png", format: Format.png, width: 256, height: 200 });
  });

  it("reads WebP size (VP8X, VP8L)", () => {
    const x = new Uint8Array(30);
    x.set([...b("RIFF"), 0, 0, 0, 0, ...b("WEBPVP8X"), 10, 0, 0, 0, 0, 0, 0, 0, 99, 1, 0, 49, 0, 0]);
    expect(sniffImage(x)).toMatchObject({ mime: "image/webp", format: Format.webp, width: 356, height: 50 });
    const l = new Uint8Array(30);
    const bits = (99 | (49 << 14)) >>> 0;
    l.set([...b("RIFF"), 0, 0, 0, 0, ...b("WEBPVP8L"), 5, 0, 0, 0, 0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, bits >>> 24]);
    expect(sniffImage(l)).toMatchObject({ width: 100, height: 50 });
  });

  it("reads AVIF size from ispe", () => {
    expect(sniffImage(isoImage("avif", [[768, 512]]))).toEqual({ mime: "image/avif", format: Format.avif, width: 768, height: 512 });
  });

  it("takes the largest ispe, in whatever order", () => {
    expect(sniffImage(isoImage("avif", [[64, 48], [768, 512], [100, 100]]))).toMatchObject({ width: 768, height: 512 });
    expect(sniffImage(isoImage("avif", [[768, 512], [64, 48]]))).toMatchObject({ width: 768, height: 512 });
    expect(sniffImage(isoImage("avif", [[64, 48], [48, 64]]))).toMatchObject({ width: 64, height: 48 });
  });

  it("does not show GIF, BMP and HEIC", () => {
    for (const d of [gif(10, 10), bmp(10, 10), isoImage("heic", [[10, 10]])]) expect(sniffImage(d)).toBeNull();
  });

  it("returns null for garbage and never throws", () => {
    expect(sniffImage(new Uint8Array(0))).toBeNull();
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff]))).toBeNull();
    expect(sniffImage(jpegHead(640, 480).subarray(0, 12))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    for (let seed = 1; seed < 300; seed++) {
      const d = new Uint8Array(64);
      for (let i = 0; i < d.length; i++) d[i] = (seed * 2654435761 + i * 40503) >>> 24;
      expect(() => sniffImage(d)).not.toThrow();
      expect(() => sniffInput(d)).not.toThrow();
    }
    const heads = [jpegHead(1, 1), gif(1, 1), bmp(1, 1), isoImage("heic", [[1, 1]]), Uint8Array.from([...b("RIFF0000WEBPVP8X")]), Uint8Array.from([0, 0, 0, 16, ...b("ftypavif")])];
    for (const head of heads) {
      for (let n = 0; n < head.length; n++) expect(() => sniffInput(head.subarray(0, n))).not.toThrow();
    }
  });
});

describe("sniffInput", () => {
  it("reads GIF size", () => {
    expect(sniffInput(gif(60000, 50000))).toEqual({ mime: "image/gif", format: Format.other, width: 60000, height: 50000 });
    expect(sniffInput(gif(60000, 50000).subarray(0, 9))).toBeNull();
  });

  it("reads BMP size, bottom-up and top-down, and the old header", () => {
    expect(sniffInput(bmp(60000, 40000))).toMatchObject({ mime: "image/bmp", width: 60000, height: 40000 });
    expect(sniffInput(bmp(30, -20))).toMatchObject({ width: 30, height: 20 });
    const old = Uint8Array.from([...b("BM"), ...le32(40), 0, 0, 0, 0, ...le32(26), ...le32(12), ...le16(300), ...le16(200), ...le16(1), ...le16(24)]);
    expect(sniffInput(old)).toMatchObject({ width: 300, height: 200 });
  });

  it("refuses a BMP that is only two letters", () => {
    expect(sniffInput(Uint8Array.from([...b("BM"), ...new Array<number>(60).fill(7)]))).toBeNull();
    expect(sniffInput(bmp(0, 5))).toBeNull();
    expect(sniffInput(bmp(-5, 5))).toBeNull();
  });

  it("reads the largest HEIC ispe", () => {
    const heic = isoImage("heic", [[160, 120], [4032, 3024], [320, 240]]);
    expect(sniffInput(heic)).toEqual({ mime: "image/heic", format: Format.other, width: 4032, height: 3024 });
    expect(sniffInput(isoImage("mif1", [[8, 8]]))).toMatchObject({ mime: "image/heic" });
    expect(sniffInput(isoImage("qt  ", [[8, 8]]))).toBeNull();
  });

  it("does not stop at a box that claims to be bigger than the data", () => {
    const d = isoImage("heic", [[10, 10]]);
    const cut = Uint8Array.from([...d.subarray(0, d.length - 1)]);
    expect(sniffInput(cut)).toBeNull();
  });
});

describe("sniffInputBlob and the refusal before decoding", () => {
  it("finds a JPEG SOF behind 256 kB", async () => {
    const far = farJpeg(5, 3000, 2000);
    expect(far.size).toBeGreaterThan(300000);
    expect(sniffInput(new Uint8Array(await new Response(far).arrayBuffer()).subarray(0, 262144))).toBeNull();
    expect(await sniffInputBlob(far)).toEqual({ mime: "image/jpeg", format: Format.jpeg, width: 3000, height: 2000 });
    expect(await sniffInputBlob(farJpeg(40, 100, 80))).toMatchObject({ width: 100, height: 80 });
  });

  it("refuses a far SOF that claims 60000 px per side, without decoding", async () => {
    const { env, log } = fakeEnv(10, 10);
    await expect(shrinkImage(farJpeg(5, 60000, 60000), 10000, { env })).rejects.toMatchObject({ reason: "too_large" });
    expect(log.opened).toBe(0);
  });

  it("refuses tiny GIF, BMP and HEIC files that claim 60000 px per side", async () => {
    const { env, log } = fakeEnv(10, 10);
    for (const d of [gif(60000, 60000), bmp(60000, 60000), isoImage("heic", [[60000, 60000]])]) {
      await expect(shrinkImage(new Blob([d]), 10000, { env })).rejects.toMatchObject({ reason: "too_large" });
    }
    expect(log.opened).toBe(0);
  });

  it("lets a small GIF, BMP and HEIC reach the decoder", async () => {
    const { env, log } = fakeEnv(10, 10);
    for (const d of [gif(10, 10), bmp(10, 10), isoImage("heic", [[10, 10]])]) await shrinkImage(new Blob([d]), 10000, { env });
    expect(log.opened).toBe(3);
  });

  it("answers not_an_image or too_large, and only ImageError, for damaged files; always ends", async () => {
    const { env } = fakeEnv(10, 10);
    const seg = (n: number): number[] => [0xff, 0xe0, 0, 2].concat(...new Array<number[]>(n).fill([0xff, 0xe0, 0, 2]));
    const cases: Uint8Array<ArrayBuffer>[] = [
      Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0, 0]), // segment length below 2
      Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0, 5]),
      Uint8Array.from([0xff, 0xd8, ...new Array<number>(70000).fill(0xff)]), // fill bytes for ever
      Uint8Array.from([0xff, 0xd8, ...seg(60000)]), // 60000 empty segments
      Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 8]),
      isoImage("avif", []),
      gif(0, 0),
    ];
    for (const d of cases) {
      const e = await shrinkImage(new Blob([d]), 10000, { env }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ImageError);
      expect((e as ImageError).reason).toBe("not_an_image");
    }
    // a segment that jumps past the end of the file
    const e = await shrinkImage(new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xf0, 1])]), 10000, { env }).catch((x: unknown) => x);
    expect((e as ImageError).reason).toBe("not_an_image");
  });
});
