// Dev only: run in the browser console or from a dev page to time the image resizer on a real photo.
import { IMAGE_SIZES, shrinkImage } from "../mc5/image";

export interface BenchRow {
  size: keyof typeof IMAGE_SIZES;
  limit: number;
  bytes: number;
  width: number;
  height: number;
  mime: string;
  quality: number;
  attempts: number;
  ms: number;
}

/** Loads the image at `url` and shrinks it to all three sizes. */
export async function imageBench(url: string): Promise<BenchRow[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Cannot load ${url}: ${res.status}`);
  const file = await res.blob();
  const rows: BenchRow[] = [];
  for (const size of Object.keys(IMAGE_SIZES) as (keyof typeof IMAGE_SIZES)[]) {
    const limit = IMAGE_SIZES[size];
    const t0 = performance.now();
    const r = await shrinkImage(file, limit);
    const ms = Math.round(performance.now() - t0);
    rows.push({ size, limit, bytes: r.data.length, width: r.width, height: r.height, mime: r.mime, quality: r.quality, attempts: r.attempts, ms });
  }
  return rows;
}
