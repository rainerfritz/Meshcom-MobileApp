import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ImageError, IMAGE_SIZES, shrinkImage, sniffImage, type Raster, type ShrinkEnv } from "./image";
import { fakeEnv, fakeJpeg, fakeSize, jpegHead, JPEG_BYTE, WEBP_BYTE } from "./imageFake";
import { encodeWebp, initWebpEncoder } from "./webpEncoder";
import { Format } from "./types";

const shrink = (file: Blob, limit: number, env: ShrinkEnv): ReturnType<typeof shrinkImage> => shrinkImage(file, limit, { env });

describe("shrinkImage search", () => {
  it("fits all three sizes with few encodes, using the bytes", async () => {
    for (const limit of Object.values(IMAGE_SIZES)) {
      const { env, log } = fakeEnv(4000, 3000);
      const r = await shrink(fakeJpeg(4000, 3000), limit, env);
      expect(r.data.length).toBeLessThanOrEqual(limit);
      expect(r.attempts).toBe(log.encodes.length);
      expect(r.attempts).toBeLessThanOrEqual(14);
      expect(r.format).toBe(Format.webp);
      expect(r.mime).toBe("image/webp");
      // Uses the bytes: the next larger side would not fit at the minimum quality.
      expect(r.data.length).toBeGreaterThan(limit * 0.4);
      expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(1600);
    }
  });

  it("keeps a bigger side for the big limit than for the small one", async () => {
    const small = await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, fakeEnv(4000, 3000).env);
    const large = await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.large, fakeEnv(4000, 3000).env);
    expect(large.width).toBeGreaterThan(small.width);
    expect(small.quality).toBeGreaterThanOrEqual(30);
    expect(large.quality).toBeGreaterThanOrEqual(50);
  });

  it("re-encodes a small image that already fits, without upscaling", async () => {
    const { env, log } = fakeEnv(40, 30);
    const r = await shrink(fakeJpeg(40, 30), IMAGE_SIZES.large, env);
    expect(log.encodes.length).toBeGreaterThan(0);
    expect(r.width).toBe(40);
    expect(r.height).toBe(30);
    expect(r.quality).toBe(90);
  });

  it("keeps the best quality that fits together with its bytes", async () => {
    const limit = IMAGE_SIZES.normal;
    const { env } = fakeEnv(2000, 1000);
    const r = await shrink(fakeJpeg(2000, 1000), limit, env);
    let qmax = 0;
    for (let q = 1; q <= 90; q++) if (fakeSize(r.width, r.height, q) <= limit) qmax = q;
    expect(r.quality).toBeLessThanOrEqual(qmax);
    expect(r.quality).toBeGreaterThanOrEqual(qmax - 2);
    expect(r.data.length).toBe(fakeSize(r.width, r.height, r.quality));
  });

  it("falls back to JPEG, flattened on white, when the engine answers PNG", async () => {
    const { env, log } = fakeEnv(2000, 1000, { webp: false });
    const r = await shrink(fakeJpeg(2000, 1000), IMAGE_SIZES.normal, env);
    expect(r.mime).toBe("image/jpeg");
    expect(r.format).toBe(Format.jpeg);
    expect(log.flattened).toBeGreaterThan(0);
    expect(r.data.length).toBeLessThanOrEqual(IMAGE_SIZES.normal);
  });

  it("restarts in JPEG when WebP stops working right after the first phase", async () => {
    // JPEG is bigger than WebP: the WebP bytes found so far must not come back labelled as JPEG.
    const clean = fakeEnv(4000, 3000);
    await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, clean.env);
    const phase1 = clean.log.encodes.findIndex((e) => e.q === 90);
    const { env, log } = fakeEnv(4000, 3000, { webpEncodes: phase1, jpegFactor: 3 });
    const r = await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, env);
    expect(r.mime).toBe("image/jpeg");
    expect(r.format).toBe(Format.jpeg);
    expect(r.data.every((b) => b === JPEG_BYTE)).toBe(true);
    expect(r.data.length).toBe(fakeSize(r.width, r.height, r.quality, 3));
    expect(r.data.length).toBeLessThanOrEqual(IMAGE_SIZES.small);
    expect(r.quality).toBeGreaterThanOrEqual(30);
    // the JPEG search started again, so it found a smaller side than WebP did
    expect(r.width).toBeLessThan(clean.log.encodes[phase1 - 1].w);
    expect(log.encodes.filter((e) => e.mime === "image/webp").length).toBe(phase1 + 1);
  });

  it("restarts in JPEG when WebP stops working in the middle of the first phase", async () => {
    const { env, log } = fakeEnv(4000, 3000, { webpEncodes: 3, jpegFactor: 2 });
    const r = await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, env);
    expect(r.mime).toBe("image/jpeg");
    expect(r.data.every((b) => b !== WEBP_BYTE)).toBe(true);
    expect(r.data.length).toBe(fakeSize(r.width, r.height, r.quality, 2));
    expect(r.data.length).toBeLessThanOrEqual(IMAGE_SIZES.small);
    expect(r.attempts).toBe(log.encodes.length);
  });

  it("flattens every raster that is encoded as JPEG, also those made later", async () => {
    const { env, log } = fakeEnv(4000, 3000, { webpEncodes: 2 });
    await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, env);
    const jpeg = log.encodes.filter((e) => e.mime === "image/jpeg");
    expect(new Set(jpeg.map((e) => `${e.w}x${e.h}`)).size).toBeGreaterThan(1);
    expect(jpeg.every((e) => e.flat)).toBe(true);
    expect(log.encodes.filter((e) => e.mime === "image/webp").every((e) => !e.flat)).toBe(true);
  });

  it("releases every raster and the decoded image", async () => {
    const { env, log } = fakeEnv(4000, 3000);
    await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, env);
    expect(log.rendered).toBeGreaterThan(1);
    expect(log.closedRasters).toBe(log.rendered);
    expect(log.closedImages).toBe(1);
  });

  it("lets timers run between the encodes", async () => {
    let fired = false;
    const seen: boolean[] = [];
    const { env } = fakeEnv(4000, 3000, {
      onEncode: (n) => {
        if (n === 0) setTimeout(() => (fired = true), 0);
        seen.push(fired);
      },
    });
    await shrink(fakeJpeg(4000, 3000), IMAGE_SIZES.small, env);
    expect(seen.length).toBeGreaterThan(5);
    expect(seen[seen.length - 1]).toBe(true);
  });

  it("refuses images over 60 megapixels before decoding", async () => {
    const { env, log } = fakeEnv(9000, 9000);
    await expect(shrink(fakeJpeg(9000, 9000), 10000, env)).rejects.toMatchObject({ reason: "too_large" });
    expect(log.opened).toBe(0);
  });

  it("refuses over-limit decoded size when the header lies", async () => {
    const { env, log } = fakeEnv(9000, 9000);
    await expect(shrink(fakeJpeg(100, 100), 10000, env)).rejects.toMatchObject({ reason: "too_large" });
    await expect(shrinkImage(fakeJpeg(100, 100), 10000, { env })).rejects.toBeInstanceOf(ImageError);
    expect(log.encodes.length).toBe(0);
    expect(log.closedImages).toBe(2);
  });

  it("refuses SVG and types nobody can identify", async () => {
    const { env, log } = fakeEnv(10, 10);
    const svg = new Blob(['<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'], { type: "image/svg+xml" });
    await expect(shrink(svg, 10000, env)).rejects.toBeInstanceOf(ImageError);
    for (const junk of [new Blob(["  <svg></svg>"]), new Blob([new Uint8Array(20)]), new Blob([]), new Blob(["hello"])]) {
      await expect(shrink(junk, 10000, env)).rejects.toMatchObject({ reason: "not_an_image" });
    }
    expect(log.opened).toBe(0);
    const failing: ShrinkEnv = { open: () => Promise.reject(new Error("decode")) };
    await expect(shrink(fakeJpeg(10, 10), 10000, failing)).rejects.toMatchObject({ reason: "not_an_image" });
  });

  it("reports cannot_shrink when even the smallest size is too big", async () => {
    const { env } = fakeEnv(4000, 3000);
    await expect(shrink(fakeJpeg(4000, 3000), 0, env)).rejects.toMatchObject({ reason: "cannot_shrink" });
  });

  it("reports no_memory when the canvas cannot be made, and frees what it holds", async () => {
    const { env, log } = fakeEnv(4000, 3000);
    const failing: ShrinkEnv = {
      open: async (f) => {
        const img = await env.open(f);
        return {
          ...img,
          render: (): Raster => {
            throw new ImageError("no_memory", "canvas");
          },
        };
      },
    };
    await expect(shrink(fakeJpeg(4000, 3000), 10000, failing)).rejects.toMatchObject({ reason: "no_memory" });
    expect(log.closedImages).toBe(1);
  });

  it("never lets a plain error out of render or encode", async () => {
    const { env } = fakeEnv(4000, 3000, { renderFails: true });
    const e = await shrink(fakeJpeg(4000, 3000), 10000, env).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ImageError);
  });
});

// ---- real libwebp wasm ----

describe("webp wasm encoder", () => {
  beforeAll(async () => {
    const require = createRequire(import.meta.url);
    const dir = dirname(require.resolve("@jsquash/webp/package.json"));
    const bytes = readFileSync(join(dir, "codec/enc/webp_enc_simd.wasm"));
    await initWebpEncoder(await WebAssembly.compile(bytes));
  });

  const gradient = (w: number, h: number): { data: Uint8ClampedArray; width: number; height: number } => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        data[o] = (x * 255) / w;
        data[o + 1] = (y * 255) / h;
        data[o + 2] = (x * y) & 255;
        data[o + 3] = 255;
      }
    }
    return { data, width: w, height: h };
  };

  it("encodes a WebP that sniffImage reads, without metadata chunks", async () => {
    const out = await encodeWebp(gradient(200, 100), 60);
    expect(sniffImage(out)).toMatchObject({ mime: "image/webp", width: 200, height: 100 });
    const text = Buffer.from(out).toString("latin1");
    for (const chunk of ["EXIF", "XMP ", "ICCP"]) expect(text).not.toContain(chunk);
  });

  it("drops EXIF and GPS from the input end to end, also for a small file", async () => {
    const px = gradient(320, 240);
    const marker = "GPS-52.5200N-13.4050E-Canon";
    const file = new Blob([jpegHead(320, 240), Uint8Array.from(Buffer.from(`Exif\0\0${marker}`))], { type: "image/jpeg" });
    expect(file.size).toBeLessThan(IMAGE_SIZES.small);
    const env: ShrinkEnv = {
      open: () =>
        Promise.resolve({
          width: 320,
          height: 240,
          render: (w, h): Raster => {
            // nearest-neighbour from the gradient: enough to feed real pixels to the real encoder
            const data = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y++) {
              for (let x = 0; x < w; x++) {
                const s = (Math.floor((y * 240) / h) * 320 + Math.floor((x * 320) / w)) * 4;
                data.set(px.data.subarray(s, s + 4), (y * w + x) * 4);
              }
            }
            return {
              encode: async (_mime, q) => ({ data: await encodeWebp({ data, width: w, height: h }, q), mime: "image/webp" }),
              flatten: () => undefined,
              close: () => undefined,
            };
          },
          close: () => undefined,
        }),
    };
    const r = await shrink(file, IMAGE_SIZES.small, env);
    expect(r.data.length).toBeLessThanOrEqual(IMAGE_SIZES.small);
    const text = Buffer.from(r.data).toString("latin1");
    expect(text).not.toContain(marker);
    expect(text).not.toContain("Exif");
    expect(text).not.toContain("EXIF");
    expect(sniffImage(r.data)).toMatchObject({ width: r.width, height: r.height });
  });
});
