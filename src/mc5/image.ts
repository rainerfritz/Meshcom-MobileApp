// Image resizer for MeshCom 5: a photo becomes a WebP (or JPEG) of at most 5, 10 or 25 kB.
// Search: the largest side that still fits at a minimum quality, then the best quality that fits at
// that side. Re-encoding always happens, so EXIF/GPS never leave the phone.
//   imageSniff.ts   what a file is and how big it claims to be, before any decoder sees it
//   imageCanvas.ts  decode once, one work copy, canvas scaling and encoding (the browser environment)
//   image.ts        the search, ImageJob and the one-at-a-time rule
import { browserEnv, WORK_SIDE, type DecodedImage, type Raster, type ShrinkEnv } from "./imageCanvas";
import { ImageError, MAX_PIXELS, sniffInputBlob } from "./imageSniff";
import { Format } from "./types";

export { ImageError, MAX_PIXELS, sniffImage, sniffInput, sniffInputBlob } from "./imageSniff";
export type { InputMime, InputSniffed, Sniffed } from "./imageSniff";
export type { DecodedImage, Encoded, Raster, ShrinkEnv } from "./imageCanvas";

export const IMAGE_SIZES = { small: 5000, normal: 10000, large: 25000 } as const;

/** Candidate longest sides, largest first. Nothing is upscaled. */
export const SIDES = [WORK_SIDE, 1280, 1024, 896, 768, 640, 512, 448, 384, 320, 256, 192, 160, 128, 96, 64, 48, 32, 16] as const;
const MAX_QUALITY = 90;
const QUALITY_STEP = 2; // bisection stops when the bracket is this narrow
// A decoder or encoder that has not answered by then never will; generous for an old phone.
export const DECODE_LIMIT_MS = 30000;
export const ENCODE_LIMIT_MS = 20000;

export interface ShrinkResult {
  data: Uint8Array;
  mime: string;
  format: number;
  width: number;
  height: number;
  /** Encoder quality 1..100 */
  quality: number;
  attempts: number;
}

/** Lowest quality worth sending: below it a smaller picture looks better than blocks. */
export function minQualityFor(limitBytes: number): number {
  if (limitBytes <= 6000) return 30;
  if (limitBytes <= 12000) return 40;
  return 50;
}

const aborted = (): ImageError => new ImageError("aborted", "The job was aborted");
const noop = (): void => undefined;

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw aborted();
}

/** Lets timers, rendering and Bluetooth handling run between two encodes. */
const yieldToUi = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(aborted());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(e instanceof Error ? e : new Error("failed"));
      },
    );
  });
}

/** Rejects when `p` has not settled after `ms`. */
function withLimit<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ImageError("cannot_shrink", "The device did not answer in time"));
    }, ms);
    p.then(resolve, reject).finally(() => {
      clearTimeout(timer);
    });
  });
}

/** One signal that fires when any of the given ones does. */
function linkSignals(user: AbortSignal | undefined, own: AbortSignal): { signal: AbortSignal; dispose(): void } {
  const c = new AbortController();
  const fire = (): void => {
    c.abort();
  };
  if (own.aborted || user?.aborted) c.abort();
  own.addEventListener("abort", fire);
  user?.addEventListener("abort", fire);
  return {
    signal: c.signal,
    dispose: () => {
      own.removeEventListener("abort", fire);
      user?.removeEventListener("abort", fire);
    },
  };
}

// Only one job decodes and encodes at a time: a 48 megapixel decode is about 195 MB.
let lockTail: Promise<void> = Promise.resolve();

/**
 * Work of the engine that cannot be cancelled. An abort ends the waiting at once, but the lock stays until
 * the engine is done (or past its limit), because the memory is in use until then.
 */
type Hold = <T>(work: Promise<T>, limitMs: number) => Promise<T>;

async function exclusive<T>(signal: AbortSignal, fn: (hold: Hold) => Promise<T>): Promise<T> {
  const prev = lockTail;
  let done: () => void = noop;
  const mine = new Promise<void>((resolve) => {
    done = resolve;
  });
  // The next job starts when the previous one has ended and this one has ended or given up.
  lockTail = prev.then(() => mine);
  let busy: Promise<unknown> = Promise.resolve();
  const hold: Hold = (work, limitMs) => {
    const limited = withLimit(work, limitMs);
    busy = limited.catch(noop);
    return raceAbort(limited, signal);
  };
  try {
    await raceAbort(prev, signal);
    throwIfAborted(signal);
    return await fn(hold);
  } finally {
    void busy.then(done);
  }
}

/** The engine cannot encode WebP: the search starts again in JPEG. */
class FormatSwitch extends Error {}

async function search(img: DecodedImage, limit: number, signal: AbortSignal, hold: Hold): Promise<ShrinkResult> {
  const longest = Math.max(img.width, img.height);
  const sides = [...new Set([Math.min(longest, SIDES[0]), ...SIDES.filter((s) => s < longest)])];
  const minQ = minQualityFor(limit);
  let attempts = 0;
  let flat = false;
  const state: { cur: { side: number; raster: Raster } | null } = { cur: null };

  const dims = (side: number): [number, number] => {
    const k = Math.min(1, side / longest);
    return [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))];
  };
  const rasterFor = (side: number): Raster => {
    const held = state.cur;
    if (held && held.side === side) return held.raster;
    held?.raster.close();
    state.cur = null;
    const [w, h] = dims(side);
    const raster = img.render(w, h);
    if (flat) raster.flatten();
    state.cur = { side, raster };
    return raster;
  };

  const run = async (mime: "image/webp" | "image/jpeg"): Promise<ShrinkResult> => {
    const probe = async (side: number, q: number): Promise<Uint8Array> => {
      await yieldToUi();
      throwIfAborted(signal);
      const raster = rasterFor(side);
      attempts++;
      const out = await hold(raster.encode(mime, q), ENCODE_LIMIT_MS);
      throwIfAborted(signal);
      // iOS answers PNG when asked for WebP: JPEG from the start, whatever was found so far.
      if (mime === "image/webp" && (!out || out.mime !== mime)) throw new FormatSwitch();
      if (!out || out.mime !== mime) throw new ImageError("cannot_shrink", "The device could not encode the image");
      return out.data;
    };
    const fits = async (i: number): Promise<Uint8Array | null> => {
      const d = await probe(sides[i], minQ);
      return d.length <= limit ? d : null;
    };

    // 1. Largest side that fits at the minimum quality.
    let best = await fits(0);
    let idx = 0;
    if (!best) {
      let lo = 0; // does not fit
      let hi = sides.length - 1; // assumed to fit; verified below
      let hiData = await fits(hi);
      if (!hiData) throw new ImageError("cannot_shrink", "The image cannot be made small enough");
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const d = await fits(mid);
        if (d) {
          hi = mid;
          hiData = d;
        } else {
          lo = mid;
        }
      }
      idx = hi;
      best = hiData;
    }
    // 2. Best quality that fits at that side.
    let bestQ = minQ;
    const side = sides[idx];
    const top = await probe(side, MAX_QUALITY);
    if (top.length <= limit) {
      best = top;
      bestQ = MAX_QUALITY;
    } else {
      let lo = minQ;
      let hi = MAX_QUALITY;
      while (hi - lo > QUALITY_STEP) {
        const mid = (lo + hi) >> 1;
        const d = await probe(side, mid);
        if (d.length <= limit) {
          lo = mid;
          best = d;
          bestQ = mid;
        } else {
          hi = mid;
        }
      }
    }
    const [width, height] = dims(side);
    const isWebp = mime === "image/webp";
    return { data: best, mime, format: isWebp ? Format.webp : Format.jpeg, width, height, quality: bestQ, attempts };
  };

  try {
    try {
      return await run("image/webp");
    } catch (e) {
      if (!(e instanceof FormatSwitch)) throw e;
    }
    flat = true;
    state.cur?.raster.flatten();
    return await run("image/jpeg");
  } finally {
    state.cur?.raster.close();
  }
}

/**
 * One picture to be shrunk, possibly to several sizes. The file is decoded once and one work copy of
 * at most 1600 px is kept for all sizes until close(). Jobs run one at a time, in the order asked.
 */
export class ImageJob {
  private readonly closer = new AbortController();
  private checked: Promise<void> | null = null;
  private opening: Promise<DecodedImage> | null = null;
  private img: DecodedImage | null = null;

  constructor(
    private readonly file: Blob,
    private readonly env: ShrinkEnv = browserEnv,
  ) {}

  /**
   * Re-encodes the file to at most `limitBytes`: WebP through the wasm encoder, canvas WebP when that
   * fails, canvas JPEG when the engine cannot encode WebP. Rejects with ImageError only.
   */
  async shrink(limitBytes: number, signal?: AbortSignal): Promise<ShrinkResult> {
    const link = linkSignals(signal, this.closer.signal);
    try {
      const s = link.signal;
      throwIfAborted(s);
      await raceAbort(this.verify(), s);
      return await exclusive(s, async (hold) => {
        const img = await hold(this.image(), DECODE_LIMIT_MS);
        if (img.width < 1 || img.height < 1) throw new ImageError("not_an_image", "The image has no pixels");
        if (img.width * img.height > MAX_PIXELS) throw new ImageError("too_large", "The image has too many pixels");
        return await search(img, limitBytes, s, hold);
      });
    } catch (e) {
      throw e instanceof ImageError ? e : new ImageError("cannot_shrink", "The device could not encode the image");
    } finally {
      link.dispose();
    }
  }

  /** Releases the decoded picture, also while a shrink runs; that shrink then ends with "aborted". */
  close(): void {
    this.closer.abort();
    this.img?.close();
    this.img = null;
  }

  /** Header check before any decoder sees the file; the answer is kept. */
  private verify(): Promise<void> {
    if (!this.checked) {
      this.checked = (async () => {
        if (this.file.type === "image/svg+xml") throw new ImageError("not_an_image", "SVG is not supported");
        const sniffed = await sniffInputBlob(this.file);
        if (!sniffed) throw new ImageError("not_an_image", "The file is not an image this device can read");
        if (sniffed.width * sniffed.height > MAX_PIXELS) throw new ImageError("too_large", "The image has too many pixels");
      })();
      this.checked.catch(noop);
    }
    return this.checked;
  }

  private image(): Promise<DecodedImage> {
    if (!this.opening) {
      const p = (async () => {
        let img: DecodedImage;
        try {
          img = await this.env.open(this.file);
        } catch (e) {
          this.opening = null;
          throw e instanceof ImageError ? e : new ImageError("not_an_image", "The file is not an image this device can read");
        }
        if (this.closer.signal.aborted) {
          img.close();
          throw aborted();
        }
        this.img = img;
        return img;
      })();
      p.catch(noop);
      this.opening = p;
    }
    return this.opening;
  }
}

export interface ShrinkOptions {
  signal?: AbortSignal;
  env?: ShrinkEnv;
}

/** Shrinks one file once; see ImageJob for several sizes of the same file. */
export async function shrinkImage(file: Blob, limitBytes: number, opts: ShrinkOptions = {}): Promise<ShrinkResult> {
  const job = new ImageJob(file, opts.env);
  try {
    return await job.shrink(limitBytes, opts.signal);
  } finally {
    job.close();
  }
}
