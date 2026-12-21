// WebP encoder: libwebp as wasm through @jsquash/webp. Only the encoder is imported (no decoder), so
// only webp_enc.wasm (~275 kB) and webp_enc_simd.wasm (~340 kB) end up in the build; the package picks
// one at runtime (SIMD where the web view has it, iOS 16.4+/Chrome 91+). The wasm files are found
// through `new URL("...wasm", import.meta.url)` inside the package: Vite emits them as assets in the
// build, so they work on capacitor://localhost too. The dev server needs optimizeDeps.exclude for
// '@jsquash/webp' (pre-bundling would move the glue away from its wasm files).
import encodeModule, { init } from "@jsquash/webp/encode.js";

export interface RgbaPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

let broken = false;
let givenModule: WebAssembly.Module | undefined;

/** The next picture may use the wasm again: a failure for lack of memory is not for ever. */
export function retryWebpEncoder(): void {
  broken = false;
}

/** True once the wasm failed to load and failed again after a fresh start; the caller then uses the canvas. */
export function webpEncoderBroken(): boolean {
  return broken;
}

async function start(module: WebAssembly.Module | undefined): Promise<void> {
  await (module ? init(module) : init());
}

/**
 * Loads the wasm now. A precompiled module (the file's bytes for the SIMD build in a node test, or
 * a module the app compiled itself) can be given; without one the package fetches its own.
 */
export async function initWebpEncoder(module?: WebAssembly.Module): Promise<void> {
  givenModule = module;
  try {
    await start(module);
  } catch (e) {
    broken = true;
    throw e;
  }
}

async function encodeOnce(pixels: RgbaPixels, quality: number): Promise<Uint8Array> {
  // The package types want an ImageData; it only reads data, width and height.
  const out = await encodeModule(pixels as unknown as ImageData, { quality, method: 4 });
  return new Uint8Array(out);
}

/**
 * Encodes RGBA pixels as lossy WebP, quality 1..100. Output holds no EXIF, XMP or ICC data. A failed
 * encode (a wasm out of memory, a trapped instance) starts a fresh instance and tries once more;
 * only when that fails too the encoder is given up, until retryWebpEncoder().
 */
export async function encodeWebp(pixels: RgbaPixels, quality: number): Promise<Uint8Array> {
  if (broken) throw new Error("WebP encoder is not available");
  try {
    return await encodeOnce(pixels, quality);
  } catch {
    // fall through to one restart
  }
  try {
    await start(givenModule);
    return await encodeOnce(pixels, quality);
  } catch (e) {
    broken = true;
    throw e;
  }
}
