import { describe, expect, it } from "vitest";
import { IMAGE_SIZES, ImageJob, shrinkImage } from "./image";
import { fakeEnv, fakeJpeg } from "./imageFake";

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const settle = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("abort", () => {
  it("does nothing when the signal is already aborted", async () => {
    const { env, log } = fakeEnv(4000, 3000);
    const c = new AbortController();
    c.abort();
    await expect(shrinkImage(fakeJpeg(4000, 3000), 10000, { env, signal: c.signal })).rejects.toMatchObject({ reason: "aborted" });
    expect(log.opened).toBe(0);
  });

  it("ends at once during the decode and frees the image that arrives later", async () => {
    const gate = deferred();
    const { env, log } = fakeEnv(4000, 3000, { gate: gate.promise });
    const c = new AbortController();
    const p = shrinkImage(fakeJpeg(4000, 3000), 10000, { env, signal: c.signal });
    await settle();
    expect(log.opened).toBe(1);
    c.abort();
    await expect(p).rejects.toMatchObject({ reason: "aborted" });
    gate.resolve();
    await settle();
    expect(log.closedImages).toBe(1);
    expect(log.encodes.length).toBe(0);
  });

  it("stops between encodes and releases rasters and image", async () => {
    const c = new AbortController();
    const { env, log } = fakeEnv(4000, 3000, {
      onEncode: (n) => {
        if (n === 2) c.abort();
      },
    });
    await expect(shrinkImage(fakeJpeg(4000, 3000), 5000, { env, signal: c.signal })).rejects.toMatchObject({ reason: "aborted" });
    expect(log.encodes.length).toBe(3);
    expect(log.closedRasters).toBe(log.rendered);
    expect(log.closedImages).toBe(1);
  });
});

describe("one job at a time", () => {
  it("lets the second job start after the first has ended", async () => {
    const { env, log } = fakeEnv(4000, 3000);
    const a = shrinkImage(fakeJpeg(4000, 3000), 5000, { env });
    const b = shrinkImage(fakeJpeg(4000, 3000), 25000, { env });
    await Promise.all([a, b]);
    expect(log.events).toEqual(["open", "close", "open", "close"]);
  });

  it("lets a waiting job give up at once while the first one goes on", async () => {
    const gate = deferred();
    const first = fakeEnv(4000, 3000, { gate: gate.promise });
    const second = fakeEnv(4000, 3000);
    const a = shrinkImage(fakeJpeg(4000, 3000), 5000, { env: first.env });
    await settle();
    const c = new AbortController();
    const b = shrinkImage(fakeJpeg(4000, 3000), 5000, { env: second.env, signal: c.signal });
    const third = shrinkImage(fakeJpeg(4000, 3000), 5000, { env: second.env });
    await settle();
    expect(second.log.opened).toBe(0);
    c.abort();
    await expect(b).rejects.toMatchObject({ reason: "aborted" });
    await settle();
    expect(second.log.opened).toBe(0); // the third still waits for the first
    gate.resolve();
    await a;
    await third;
    expect(second.log.opened).toBe(1);
    expect(first.log.closedImages).toBe(1);
  });

  it("starts the next job when the previous one was aborted", async () => {
    const c = new AbortController();
    const first = fakeEnv(4000, 3000, {
      onEncode: () => {
        c.abort();
      },
    });
    const second = fakeEnv(100, 100);
    const a = shrinkImage(fakeJpeg(4000, 3000), 5000, { env: first.env, signal: c.signal });
    const b = shrinkImage(fakeJpeg(100, 100), 5000, { env: second.env });
    await expect(a).rejects.toMatchObject({ reason: "aborted" });
    await expect(b).resolves.toMatchObject({ width: 100 });
    expect(first.log.closedImages).toBe(1);
  });
});

describe("ImageJob", () => {
  it("decodes once for all three sizes and releases on close", async () => {
    const { env, log } = fakeEnv(4000, 3000);
    const job = new ImageJob(fakeJpeg(4000, 3000), env);
    const sizes = [];
    for (const limit of Object.values(IMAGE_SIZES)) sizes.push(await job.shrink(limit));
    expect(log.opened).toBe(1);
    expect(log.closedImages).toBe(0);
    expect(sizes.map((s) => s.data.length <= 25000)).toEqual([true, true, true]);
    expect(sizes[2].width).toBeGreaterThan(sizes[0].width);
    job.close();
    expect(log.closedImages).toBe(1);
    expect(log.closedRasters).toBe(log.rendered);
    await expect(job.shrink(5000)).rejects.toMatchObject({ reason: "aborted" });
    job.close();
    expect(log.closedImages).toBe(1);
  });

  it("ends a running shrink with aborted when closed, and releases the image", async () => {
    const { env, log } = fakeEnv(4000, 3000, {
      onEncode: (n) => {
        if (n === 2) job.close();
      },
    });
    const job = new ImageJob(fakeJpeg(4000, 3000), env);
    await expect(job.shrink(5000)).rejects.toMatchObject({ reason: "aborted" });
    expect(log.closedImages).toBe(1);
    expect(log.closedRasters).toBe(log.rendered);
  });

  it("frees the image when closed during the decode", async () => {
    const gate = deferred();
    const { env, log } = fakeEnv(4000, 3000, { gate: gate.promise });
    const job = new ImageJob(fakeJpeg(4000, 3000), env);
    const p = job.shrink(5000);
    await settle();
    job.close();
    await expect(p).rejects.toMatchObject({ reason: "aborted" });
    gate.resolve();
    await settle();
    expect(log.closedImages).toBe(1);
  });

  it("stays usable after one shrink was aborted", async () => {
    const { env, log } = fakeEnv(4000, 3000);
    const job = new ImageJob(fakeJpeg(4000, 3000), env);
    const c = new AbortController();
    const first = job.shrink(5000, c.signal);
    c.abort();
    await expect(first).rejects.toMatchObject({ reason: "aborted" });
    const r = await job.shrink(10000);
    expect(r.data.length).toBeLessThanOrEqual(10000);
    expect(log.opened).toBeLessThanOrEqual(1);
    job.close();
  });
});
