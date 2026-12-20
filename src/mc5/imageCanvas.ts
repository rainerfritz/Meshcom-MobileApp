// Browser side of the image resizer: decode once (EXIF orientation applied), keep one work copy of at
// most WORK_SIDE px on the longest side, scale it to each candidate size on a canvas and encode.
// Every canvas and bitmap is released on every path, also when a later step fails: iOS has a low
// total canvas budget and a failed getContext() must not leave pixels behind.
import { ImageError, MAX_PIXELS, readBytes } from "./imageSniff";
import { encodeWebp, retryWebpEncoder, webpEncoderBroken } from "./webpEncoder";

/** Longest side of the work copy, and the largest candidate side of the search. */
export const WORK_SIDE = 1600;

export interface Encoded {
  data: Uint8Array;
  /** What the engine really produced; iOS answers PNG when asked for WebP. */
  mime: string;
}

/** The picture at one size. Owns a canvas (or pixels) until close(). */
export interface Raster {
  encode(mime: "image/webp" | "image/jpeg", quality: number): Promise<Encoded | null>;
  /** Paints white under transparent areas (JPEG has no alpha). */
  flatten(): void;
  /** Idempotent. */
  close(): void;
}

export interface DecodedImage {
  /** Size after EXIF orientation. */
  width: number;
  height: number;
  /** Throws ImageError("no_memory") when the engine cannot give a canvas. */
  render(width: number, height: number): Raster;
  /** Idempotent. */
  close(): void;
}

export interface ShrinkEnv {
  /** Decodes once. Rejects when the file is not an image the engine can decode. */
  open(file: Blob): Promise<DecodedImage>;
}

/** Something drawImage can read, with its size and a way to free it. */
interface Src {
  image: CanvasImageSource;
  width: number;
  height: number;
  dispose(): void;
}

function bitmapSrc(b: ImageBitmap): Src {
  return {
    image: b,
    width: b.width,
    height: b.height,
    dispose: () => {
      b.close();
    },
  };
}

function imgSrc(img: HTMLImageElement): Src {
  return {
    image: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    dispose: () => {
      img.src = "";
    },
  };
}

function canvasSrc(canvas: HTMLCanvasElement): Src {
  return {
    image: canvas,
    width: canvas.width,
    height: canvas.height,
    dispose: () => {
      release(canvas);
    },
  };
}

/** Frees the pixel memory at once. */
function release(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}

function noMemory(): ImageError {
  return new ImageError("no_memory", "The device has no memory left for the image");
}

function newCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    release(canvas);
    throw noMemory();
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

function drawn(w: number, h: number, from: Src): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(w, h);
  try {
    ctx.drawImage(from.image, 0, 0, w, h);
  } catch (e) {
    release(canvas);
    throw e;
  }
  return canvas;
}

/**
 * Scales by halving until at most twice the target, then one last draw: clean results at any ratio.
 * `src` stays the caller's; the intermediate canvases are released on every path.
 */
function scaleDown(src: Src, w: number, h: number): HTMLCanvasElement {
  let cur = src;
  try {
    while (cur.width > w * 2 || cur.height > h * 2) {
      const next = canvasSrc(drawn(Math.max(w, Math.ceil(cur.width / 2)), Math.max(h, Math.ceil(cur.height / 2)), cur));
      if (cur !== src) cur.dispose();
      cur = next;
    }
    return drawn(w, h, cur);
  } finally {
    if (cur !== src) cur.dispose();
  }
}

function toBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, mime, quality);
  });
}

function canvasRaster(canvas: HTMLCanvasElement): Raster {
  return {
    async encode(mime, quality) {
      if (mime === "image/webp" && !webpEncoderBroken()) {
        try {
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas is not available");
          const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
          return { data: await encodeWebp(px, quality), mime: "image/webp" };
        } catch {
          // wasm failed: fall through to the canvas encoder
        }
      }
      const blob = await toBlob(canvas, mime, quality / 100);
      if (!blob) return null;
      return { data: await readBytes(blob), mime: blob.type };
    },
    flatten() {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    },
    close: () => {
      release(canvas);
    },
  };
}

async function decodeSource(file: Blob): Promise<Src> {
  if (typeof createImageBitmap === "function") {
    try {
      // EXIF orientation is applied; the first frame of an animation is used.
      return bitmapSrc(await createImageBitmap(file, { imageOrientation: "from-image" }));
    } catch {
      // older engines reject the option: use <img>
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
    return imgSrc(img);
  } catch (e) {
    img.src = "";
    throw e;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const browserEnv: ShrinkEnv = {
  async open(file) {
    retryWebpEncoder();
    const source = await decodeSource(file);
    const { width, height } = source;
    let work = source;
    try {
      if (width < 1 || height < 1) throw new ImageError("not_an_image", "The image has no pixels");
      if (width * height > MAX_PIXELS) throw new ImageError("too_large", "The image has too many pixels");
      // One work copy for all sizes; the full-size decode is released right away.
      const longest = Math.max(width, height);
      if (longest > WORK_SIDE) {
        const k = WORK_SIDE / longest;
        work = canvasSrc(scaleDown(source, Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))));
        source.dispose();
      }
    } catch (e) {
      source.dispose();
      if (work !== source) work.dispose();
      throw e instanceof ImageError ? e : noMemory();
    }
    const held = work;
    return {
      width,
      height,
      render: (w, h) => {
        try {
          return canvasRaster(scaleDown(held, w, h));
        } catch (e) {
          throw e instanceof ImageError ? e : noMemory();
        }
      },
      close: () => {
        held.dispose();
      },
    };
  },
};
