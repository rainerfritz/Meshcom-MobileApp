import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageError } from "./image";
import { browserEnv, WORK_SIDE } from "./imageCanvas";
import { encodeWebp, retryWebpEncoder, webpEncoderBroken } from "./webpEncoder";

vi.mock("./webpEncoder", () => ({ encodeWebp: vi.fn(), retryWebpEncoder: vi.fn(), webpEncoderBroken: vi.fn(() => false) }));

// ---- faked DOM objects ----

interface FakeCtx {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: string;
  globalCompositeOperation: string;
  fillStyle: string;
  drawImage: ReturnType<typeof vi.fn>;
  getImageData: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
}

interface FakeCanvas {
  width: number;
  height: number;
  ctx: FakeCtx;
  usable: boolean;
  getContext: () => FakeCtx | null;
  toBlob: (cb: (b: Blob | null) => void, mime: string, q: number) => void;
}

let canvases: FakeCanvas[] = [];
let budget = Infinity; // canvases that may still get a context (iOS memory budget)
let blobAnswer: { type: string } | null = { type: "" };
let blobCalls: { mime: string; q: number }[] = [];
const ops: string[] = [];

function makeCanvas(): FakeCanvas {
  const ctx: FakeCtx = {
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "low",
    globalCompositeOperation: "source-over",
    fillStyle: "",
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 })),
    fillRect: vi.fn(() => {
      ops.push(`fill ${ctx.globalCompositeOperation} ${ctx.fillStyle}`);
    }),
  };
  const c: FakeCanvas = {
    width: 300,
    height: 150,
    ctx,
    usable: budget-- > 0,
    getContext: () => (c.usable ? ctx : null),
    toBlob: (cb, mime, q) => {
      blobCalls.push({ mime, q });
      cb(blobAnswer ? new Blob([new Uint8Array(7)], { type: blobAnswer.type || mime }) : null);
    },
  };
  canvases.push(c);
  return c;
}

interface FakeBitmap {
  width: number;
  height: number;
  close: ReturnType<typeof vi.fn>;
}
const bitmap = (width: number, height: number): FakeBitmap => ({ width, height, close: vi.fn() });

const file = new Blob(["x"], { type: "image/jpeg" });
const released = (c: FakeCanvas): boolean => c.width === 0 && c.height === 0;

const realCreate = URL.createObjectURL as unknown;
const realRevoke = URL.revokeObjectURL as unknown;

beforeEach(() => {
  canvases = [];
  budget = Infinity;
  blobAnswer = { type: "" };
  blobCalls = [];
  ops.length = 0;
  const orig = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => (tag === "canvas" ? makeCanvas() : orig(tag))) as typeof document.createElement);
  vi.mocked(encodeWebp).mockReset();
  vi.mocked(webpEncoderBroken).mockReset().mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.assign(URL, { createObjectURL: realCreate, revokeObjectURL: realRevoke });
});

describe("browserEnv decode", () => {
  it("asks for the EXIF orientation and uses the bitmap", async () => {
    const bm = bitmap(800, 600);
    const create = vi.fn(() => Promise.resolve(bm));
    vi.stubGlobal("createImageBitmap", create);
    vi.mocked(retryWebpEncoder).mockClear();
    const img = await browserEnv.open(file);
    expect(retryWebpEncoder).toHaveBeenCalledTimes(1); // a new picture gives the wasm encoder a new chance
    expect(create).toHaveBeenCalledWith(file, { imageOrientation: "from-image" });
    expect([img.width, img.height]).toEqual([800, 600]);
    expect(bm.close).not.toHaveBeenCalled();
    img.close();
    expect(bm.close).toHaveBeenCalledTimes(1);
  });

  it("falls back to <img> when the engine rejects the option, and revokes the URL", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(() => Promise.reject(new TypeError("imageOrientation"))));
    const decoded: string[] = [];
    class FakeImage {
      src = "";
      naturalWidth = 640;
      naturalHeight = 480;
      decode(): Promise<void> {
        decoded.push(this.src);
        return Promise.resolve();
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const create = vi.fn(() => "blob:fake-1");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const img = await browserEnv.open(file);
    expect(create).toHaveBeenCalledWith(file);
    expect(decoded).toEqual(["blob:fake-1"]);
    expect(revoke).toHaveBeenCalledWith("blob:fake-1");
    expect([img.width, img.height]).toEqual([640, 480]);
  });

  it("uses <img> when there is no createImageBitmap, and revokes the URL when decoding fails", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    class BadImage {
      src = "";
      naturalWidth = 0;
      naturalHeight = 0;
      decode(): Promise<void> {
        return Promise.reject(new Error("broken"));
      }
    }
    vi.stubGlobal("Image", BadImage);
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: () => "blob:fake-2", revokeObjectURL: revoke });
    await expect(browserEnv.open(file)).rejects.toThrow("broken");
    expect(revoke).toHaveBeenCalledWith("blob:fake-2");
  });

  it("refuses more than 60 megapixels after decoding and frees the bitmap", async () => {
    const bm = bitmap(9000, 9000);
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bm));
    await expect(browserEnv.open(file)).rejects.toMatchObject({ reason: "too_large" });
    expect(bm.close).toHaveBeenCalledTimes(1);
    expect(canvases.length).toBe(0);
    const empty = bitmap(0, 10);
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(empty));
    await expect(browserEnv.open(file)).rejects.toMatchObject({ reason: "not_an_image" });
    expect(empty.close).toHaveBeenCalledTimes(1);
  });
});

describe("browserEnv memory", () => {
  it("keeps one work copy of at most 1600 px, frees the full decode and every canvas", async () => {
    const bm = bitmap(4000, 3000);
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bm));
    const img = await browserEnv.open(file);
    expect([img.width, img.height]).toEqual([4000, 3000]); // the size of the picture, not of the copy
    expect(bm.close).toHaveBeenCalledTimes(1);
    const work = canvases.filter((c) => !released(c));
    expect(work.length).toBe(1);
    expect([work[0].width, work[0].height]).toEqual([WORK_SIDE, 1200]);
    const a = img.render(800, 600);
    const b = img.render(400, 300);
    expect(canvases.filter((c) => !released(c)).length).toBe(3);
    a.close();
    b.close();
    expect(canvases.filter((c) => !released(c)).length).toBe(1);
    img.close();
    expect(canvases.every(released)).toBe(true);
  });

  it("scales by halving for a big ratio and releases the intermediate canvases", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bitmap(1600, 1200)));
    const img = await browserEnv.open(file);
    const r = img.render(100, 75);
    expect(canvases.filter((c) => !released(c)).length).toBe(1);
    expect(canvases.length).toBeGreaterThan(2);
    r.close();
    expect(canvases.every(released)).toBe(true);
  });

  it("answers no_memory, not 'not an image', and frees everything when the work copy cannot be made", async () => {
    const bm = bitmap(4000, 3000);
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bm));
    budget = 1; // the intermediate canvas works, the final one does not
    const e = await browserEnv.open(file).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ImageError);
    expect((e as ImageError).reason).toBe("no_memory");
    expect(bm.close).toHaveBeenCalled();
    expect(canvases.every(released)).toBe(true);
  });

  it("answers no_memory from render() and frees the intermediate canvases", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bitmap(1600, 1200)));
    const img = await browserEnv.open(file);
    budget = 1;
    let e: unknown;
    try {
      img.render(100, 75);
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(ImageError);
    expect((e as ImageError).reason).toBe("no_memory");
    expect(canvases.every(released)).toBe(true);
  });

  it("turns a failing drawImage into no_memory and frees the canvas", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bitmap(800, 600)));
    const img = await browserEnv.open(file);
    const before = canvases.length;
    document.createElement = vi.fn(() => {
      const c = makeCanvas();
      c.ctx.drawImage.mockImplementation(() => {
        throw new Error("InvalidStateError");
      });
      return c as unknown as HTMLCanvasElement;
    });
    expect(() => img.render(400, 300)).toThrow(ImageError);
    expect(canvases.slice(before).every(released)).toBe(true);
  });
});

describe("browserEnv encode", () => {
  const raster = async (): Promise<ReturnType<Awaited<ReturnType<typeof browserEnv.open>>["render"]>> => {
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(bitmap(400, 300)));
    const img = await browserEnv.open(file);
    return img.render(400, 300);
  };

  it("encodes WebP with the wasm encoder first", async () => {
    vi.mocked(encodeWebp).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const out = await (await raster()).encode("image/webp", 73);
    expect(out).toEqual({ data: new Uint8Array([1, 2, 3]), mime: "image/webp" });
    expect(vi.mocked(encodeWebp).mock.calls[0][1]).toBe(73);
    expect(blobCalls).toEqual([]);
  });

  it("uses the canvas with quality divided by 100 when the wasm fails or is latched broken", async () => {
    vi.mocked(encodeWebp).mockRejectedValue(new Error("wasm"));
    const r = await raster();
    const out = await r.encode("image/webp", 85);
    expect(blobCalls).toEqual([{ mime: "image/webp", q: 0.85 }]);
    expect(out).toMatchObject({ mime: "image/webp" });
    expect(out?.data.length).toBe(7);

    vi.mocked(encodeWebp).mockClear();
    vi.mocked(webpEncoderBroken).mockReturnValue(true);
    await r.encode("image/webp", 40);
    expect(vi.mocked(encodeWebp)).not.toHaveBeenCalled();
    expect(blobCalls[1]).toEqual({ mime: "image/webp", q: 0.4 });
  });

  it("encodes JPEG on the canvas and reports what the engine really made", async () => {
    const r = await raster();
    await r.encode("image/jpeg", 50);
    expect(blobCalls).toEqual([{ mime: "image/jpeg", q: 0.5 }]);
    expect(vi.mocked(encodeWebp)).not.toHaveBeenCalled();
    blobAnswer = { type: "image/png" };
    vi.mocked(webpEncoderBroken).mockReturnValue(true);
    expect((await r.encode("image/webp", 50))?.mime).toBe("image/png");
    blobAnswer = null;
    expect(await r.encode("image/jpeg", 50)).toBeNull();
  });

  it("flattens by painting white under the picture", async () => {
    const r = await raster();
    r.flatten();
    expect(ops).toEqual(["fill destination-over #ffffff"]);
    const last = canvases.filter((c) => !released(c)).pop();
    expect(last?.ctx.globalCompositeOperation).toBe("source-over");
  });
});
