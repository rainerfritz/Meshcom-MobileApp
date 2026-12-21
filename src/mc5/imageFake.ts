// Test kit for the image resizer: a fake decoder whose encoded size grows with pixels and quality.
import type { DecodedImage, Encoded, Raster, ShrinkEnv } from "./image";

export interface FakeLog {
  encodes: { w: number; h: number; mime: string; q: number; flat: boolean }[];
  /** env.open calls */
  opened: number;
  rendered: number;
  closedImages: number;
  closedRasters: number;
  flattened: number;
  /** order of events, for serialising tests */
  events: string[];
}

export interface FakeOpts {
  /** false: the engine answers PNG whenever WebP is asked for */
  webp?: boolean;
  /** WebP works for this many encodes, then the engine answers PNG */
  webpEncodes?: number;
  /** Called at the start of every encode */
  onEncode?: (n: number) => void;
  /** open() waits for this */
  gate?: Promise<void>;
  /** Every encode waits for this */
  encodeGate?: Promise<void>;
  /** JPEG comes out this many times bigger than WebP (as in real life) */
  jpegFactor?: number;
  /** Fails render() */
  renderFails?: boolean;
}

/** Bytes the fake encoder produces. */
export const fakeSize = (w: number, h: number, q: number, factor = 1): number => Math.max(1, Math.round(w * h * 0.02 * (0.2 + q / 100) * factor));
export const WEBP_BYTE = 0x57;
export const JPEG_BYTE = 0x4a;

export function fakeEnv(width: number, height: number, opts: FakeOpts = {}): { env: ShrinkEnv; log: FakeLog } {
  const log: FakeLog = { encodes: [], opened: 0, rendered: 0, closedImages: 0, closedRasters: 0, flattened: 0, events: [] };
  let webpLeft = opts.webp === false ? 0 : (opts.webpEncodes ?? Infinity);
  const env: ShrinkEnv = {
    open: async () => {
      log.opened++;
      log.events.push("open");
      await opts.gate;
      const img: DecodedImage = {
        width,
        height,
        render: (w, h): Raster => {
          if (opts.renderFails) throw new Error("no canvas");
          log.rendered++;
          let flat = false;
          return {
            encode: (mime, q): Promise<Encoded | null> => {
              opts.onEncode?.(log.encodes.length);
              log.encodes.push({ w, h, mime, q, flat });
              let outMime: string = mime;
              if (mime === "image/webp") {
                if (webpLeft <= 0) outMime = "image/png";
                else webpLeft--;
              }
              const data = new Uint8Array(fakeSize(w, h, q, outMime === "image/jpeg" ? (opts.jpegFactor ?? 1) : 1)).fill(outMime === "image/webp" ? WEBP_BYTE : JPEG_BYTE);
              return (opts.encodeGate ?? Promise.resolve()).then(() => ({ data, mime: outMime }));
            },
            flatten: () => {
              flat = true;
              log.flattened++;
            },
            close: () => {
              log.closedRasters++;
            },
          };
        },
        close: () => {
          log.closedImages++;
          log.events.push("close");
        },
      };
      return img;
    },
  };
  return { env, log };
}

export const jpegHead = (w: number, h: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
export const fakeJpeg = (w: number, h: number): Blob => new Blob([jpegHead(w, h)], { type: "image/jpeg" });
