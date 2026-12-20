// Image type and pixel size from the magic bytes and headers; nothing is decoded. Used before a
// picture reaches the decoder (a header can claim 60000 px per side and kill the web view) and for
// received objects. Two views of the same reader:
//   sniffImage      types that may be shown (JPEG, PNG, WebP, AVIF), for received data
//   sniffInput      the same plus the types only a decoder on this phone may read (GIF, BMP, HEIC)
//   sniffInputBlob  as sniffInput for a file, reads slices (a JPEG can carry its SOF far behind 256 kB)
import { Format } from "./types";

/** Longest accepted picture before decoding: 60 megapixels. */
export const MAX_PIXELS = 60_000_000;

export class ImageError extends Error {
  reason: "not_an_image" | "too_large" | "cannot_shrink" | "aborted" | "no_memory";
  constructor(reason: ImageError["reason"], message: string) {
    super(message);
    this.name = "ImageError";
    this.reason = reason;
  }
}

/** A type that may be shown to the user and sent on. */
export interface Sniffed {
  mime: string;
  format: number;
  width: number;
  height: number;
}

export type InputMime = "image/jpeg" | "image/webp" | "image/png" | "image/avif" | "image/gif" | "image/bmp" | "image/heic";

/** Any type the resizer accepts as input; GIF, BMP and HEIC are never sent as they are. */
export interface InputSniffed {
  mime: InputMime;
  format: number;
  width: number;
  height: number;
}

/** FileReader works on every engine in the support range (Blob.arrayBuffer is missing in jsdom). */
export function readBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      resolve(new Uint8Array(r.result as ArrayBuffer));
    };
    r.onerror = () => {
      reject(new Error("Cannot read the file"));
    };
    r.readAsArrayBuffer(blob);
  });
}

const u16 = (d: Uint8Array, p: number): number => (d[p] << 8) | d[p + 1];
const u32 = (d: Uint8Array, p: number): number => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
const u16le = (d: Uint8Array, p: number): number => d[p] | (d[p + 1] << 8);
const i32le = (d: Uint8Array, p: number): number => d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24);
const tag = (d: Uint8Array, p: number, s: string): boolean => {
  if (p < 0 || p + s.length > d.length) return false;
  for (let i = 0; i < s.length; i++) if (d[p + i] !== s.charCodeAt(i)) return false;
  return true;
};

type Dim = [number, number];

// ---- JPEG ----

/** One marker segment at `p`: the size (SOF), where the next marker starts, or null for damage. */
type JpegStep = { dim: Dim } | { at: number } | null;

/**
 * `at` below d.length that equals `p` means "the window ends inside this segment header"; an `at` at
 * or beyond d.length is a jump over a segment. Every step moves forward by at least two bytes.
 */
function jpegStep(d: Uint8Array, p: number): JpegStep {
  if (p + 2 > d.length) return { at: p };
  if (d[p] !== 0xff) return null;
  let q = p;
  while (q < d.length && d[q] === 0xff) q++;
  if (q >= d.length) return { at: p };
  const m = d[q++];
  if (m === 0x00) return null;
  if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) return { at: q };
  if (m === 0xd9 || m === 0xda) return null; // end or scan before any frame header
  if (q + 2 > d.length) return { at: p };
  const len = u16(d, q);
  if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
    if (q + 7 > d.length) return { at: p };
    return { dim: [u16(d, q + 5), u16(d, q + 3)] };
  }
  if (len < 2) return null;
  return { at: q + len };
}

function sniffJpeg(d: Uint8Array): Dim | null {
  let p = 2;
  for (;;) {
    const step = jpegStep(d, p);
    if (!step) return null;
    if ("dim" in step) return step.dim;
    if (step.at <= p || step.at >= d.length) return null;
    p = step.at;
  }
}

const JPEG_WINDOW = 65536;
const JPEG_MAX_SEGMENTS = 20000;

/** Walks the segments of a JPEG file in slices, however far behind the start the SOF is. */
async function sniffJpegBlob(blob: Blob): Promise<Dim | null> {
  let pos = 2;
  let base = 0;
  let win: Uint8Array = new Uint8Array(0);
  for (let n = 0; n < JPEG_MAX_SEGMENTS; n++) {
    let fresh = false;
    if (pos < base || pos + 16 > base + win.length) {
      if (pos >= blob.size) return null;
      base = pos;
      win = await readBytes(blob.slice(pos, pos + JPEG_WINDOW));
      fresh = true;
    }
    const step = jpegStep(win, pos - base);
    if (!step) return null;
    if ("dim" in step) return step.dim;
    const next = base + step.at;
    if (next === pos) {
      if (fresh) return null; // a header longer than a window, or the file ends
      base = pos; // reload at pos
      win = new Uint8Array(0);
      continue;
    }
    pos = next;
  }
  return null;
}

// ---- WebP, PNG, GIF, BMP ----

function sniffWebp(d: Uint8Array): Dim | null {
  if (d.length < 30) return null;
  if (tag(d, 12, "VP8X")) {
    return [(d[24] | (d[25] << 8) | (d[26] << 16)) + 1, (d[27] | (d[28] << 8) | (d[29] << 16)) + 1];
  }
  if (tag(d, 12, "VP8L") && d[20] === 0x2f) {
    const b = d[21] | (d[22] << 8) | (d[23] << 16) | (d[24] << 24);
    return [(b & 0x3fff) + 1, ((b >>> 14) & 0x3fff) + 1];
  }
  if (tag(d, 12, "VP8 ") && d[23] === 0x9d && d[24] === 0x01 && d[25] === 0x2a) {
    return [(d[26] | (d[27] << 8)) & 0x3fff, (d[28] | (d[29] << 8)) & 0x3fff];
  }
  return null;
}

function sniffGif(d: Uint8Array): Dim | null {
  return d.length >= 10 ? [u16le(d, 6), u16le(d, 8)] : null;
}

function sniffBmp(d: Uint8Array): Dim | null {
  if (d.length < 26) return null;
  const dib = i32le(d, 14) >>> 0;
  if (dib === 12) return u16le(d, 22) === 1 ? [u16le(d, 18), u16le(d, 20)] : null;
  if (d.length < 28 || dib < 40 || dib > 124 || u16le(d, 26) !== 1) return null; // planes is always 1
  return [i32le(d, 18), Math.abs(i32le(d, 22))]; // a negative height means top-down
}

// ---- ISO base media (AVIF, HEIC) ----

const better = (a: Dim | null, b: Dim | null): Dim | null => (a && b ? (b[0] * b[1] > a[0] * a[1] ? b : a) : (a ?? b));

/** Walks ISO boxes for 'ispe' (image spatial extents); returns the largest one found. */
function findIspe(d: Uint8Array, start: number, end: number, depth: number): Dim | null {
  let best: Dim | null = null;
  let p = start;
  while (p + 8 <= end) {
    let size = u32(d, p);
    if (size === 0) size = end - p;
    if (size < 8 || p + size > end) break;
    const body = p + 8;
    if (tag(d, p + 4, "ispe") && p + 20 <= end) {
      best = better(best, [u32(d, p + 12), u32(d, p + 16)]);
    } else if (depth < 4 && (tag(d, p + 4, "iprp") || tag(d, p + 4, "ipco"))) {
      best = better(best, findIspe(d, body, p + size, depth + 1));
    } else if (depth < 4 && tag(d, p + 4, "meta")) {
      best = better(best, findIspe(d, body + 4, p + size, depth + 1));
    }
    p += size;
  }
  return best;
}

const AVIF_BRANDS = ["avif", "avis"];
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"];

/** Major brand and compatible brands of the ftyp box (the minor version at byte 12 is skipped). */
function hasBrand(d: Uint8Array, brands: readonly string[]): boolean {
  const size = Math.min(u32(d, 0), d.length);
  for (let p = 8; p + 4 <= size; p += p === 8 ? 8 : 4) {
    if (brands.some((b) => tag(d, p, b))) return true;
  }
  return false;
}

// ---- entry points ----

interface Identified {
  mime: InputMime;
  format: number;
  /** Null when the header is truncated or damaged. */
  dim: Dim | null;
}

function identify(d: Uint8Array): Identified | null {
  if (d.length >= 4 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) {
    return { mime: "image/jpeg", format: Format.jpeg, dim: sniffJpeg(d) };
  }
  if (tag(d, 0, "RIFF") && tag(d, 8, "WEBP")) return { mime: "image/webp", format: Format.webp, dim: sniffWebp(d) };
  if (d.length >= 24 && tag(d, 1, "PNG\r\n") && d[0] === 0x89 && tag(d, 12, "IHDR")) {
    return { mime: "image/png", format: Format.png, dim: [u32(d, 16), u32(d, 20)] };
  }
  if (tag(d, 0, "GIF87a") || tag(d, 0, "GIF89a")) return { mime: "image/gif", format: Format.other, dim: sniffGif(d) };
  if (tag(d, 0, "BM")) return { mime: "image/bmp", format: Format.other, dim: sniffBmp(d) };
  if (tag(d, 4, "ftyp")) {
    if (hasBrand(d, AVIF_BRANDS)) return { mime: "image/avif", format: Format.avif, dim: findIspe(d, 0, d.length, 0) };
    if (hasBrand(d, HEIC_BRANDS)) return { mime: "image/heic", format: Format.other, dim: findIspe(d, 0, d.length, 0) };
  }
  return null;
}

function finish(hit: Identified | null, dim: Dim | null): InputSniffed | null {
  if (!hit || !dim || dim[0] < 1 || dim[1] < 1) return null;
  return { mime: hit.mime, format: hit.format, width: dim[0], height: dim[1] };
}

/**
 * Type and pixel size of any accepted input from its first bytes. Null for anything else and for
 * truncated or damaged headers (a JPEG whose SOF lies behind the data given as well). Never throws.
 */
export function sniffInput(data: Uint8Array): InputSniffed | null {
  try {
    const hit = identify(data);
    return finish(hit, hit?.dim ?? null);
  } catch {
    return null;
  }
}

/** Format and pixel size of data that may be shown (JPEG, PNG, WebP, AVIF). Never throws. */
export function sniffImage(data: Uint8Array): Sniffed | null {
  const s = sniffInput(data);
  if (!s || s.format === Format.other) return null;
  return { mime: s.mime, format: s.format, width: s.width, height: s.height };
}

const HEAD_BYTES = 262144;

/** As sniffInput for a file; a JPEG is walked in slices to its SOF. Null if not identifiable; never throws. */
export async function sniffInputBlob(blob: Blob): Promise<InputSniffed | null> {
  try {
    const head = await readBytes(blob.slice(0, HEAD_BYTES));
    const hit = identify(head);
    let dim = hit?.dim ?? null;
    if (hit && !dim && hit.mime === "image/jpeg" && blob.size > head.length) dim = await sniffJpegBlob(blob);
    return finish(hit, dim);
  } catch {
    return null;
  }
}
