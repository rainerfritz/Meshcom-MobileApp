// A decoder or encoder that never answers must not block the pictures after it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DECODE_LIMIT_MS, ENCODE_LIMIT_MS, ImageJob, shrinkImage } from "./image";
import { fakeEnv, fakeJpeg } from "./imageFake";

const never = new Promise<void>(() => undefined);
// FileReader of jsdom needs real time, so only setTimeout of the limits is moved on by hand
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  await vi.advanceTimersByTimeAsync(5);
};
afterEach(() => {
  vi.useRealTimers();
});
const fake = (): void => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
};

describe("stuck engine", () => {
  it.each(["abort", "close"])("a stuck encode ends on %s, and the next picture works", async (how) => {
    fake();
    const c = new AbortController();
    const job = new ImageJob(fakeJpeg(4000, 3000), fakeEnv(4000, 3000, { encodeGate: never }).env);
    const p = job.shrink(5000, c.signal);
    const stuck = expect(p).rejects.toMatchObject({ reason: "aborted" });
    for (let i = 0; i < 5; i++) await settle();
    if (how === "abort") c.abort();
    else job.close();
    await stuck;
    const next = shrinkImage(fakeJpeg(100, 100), 5000, { env: fakeEnv(100, 100).env });
    await vi.advanceTimersByTimeAsync(ENCODE_LIMIT_MS);
    for (let i = 0; i < 60; i++) await settle();
    await expect(next).resolves.toMatchObject({ width: 100 });
  });

  it.each(["decode", "encode"])("a stuck %s ends by itself after the limit", async (what) => {
    fake();
    const opts = what === "decode" ? { gate: never } : { encodeGate: never };
    const p = shrinkImage(fakeJpeg(4000, 3000), 5000, { env: fakeEnv(4000, 3000, opts).env });
    const ended = expect(p).rejects.toMatchObject({ reason: "cannot_shrink" });
    for (let i = 0; i < 5; i++) await settle();
    await vi.advanceTimersByTimeAsync(Math.max(DECODE_LIMIT_MS, ENCODE_LIMIT_MS));
    await ended;
    const next = shrinkImage(fakeJpeg(100, 100), 5000, { env: fakeEnv(100, 100).env });
    for (let i = 0; i < 60; i++) await settle();
    await expect(next).resolves.toMatchObject({ width: 100 });
  });

  it("picking and cancelling in a row never decodes two pictures at once", async () => {
    let open = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    const jobs: Promise<unknown>[] = [];
    for (let i = 0; i < 5; i++) {
      const f = fakeEnv(4000, 3000);
      const env = {
        open: async (file: Blob) => {
          most = Math.max(most, ++open);
          await new Promise<void>((r) => gates.push(r));
          open--;
          return f.env.open(file);
        },
      };
      const c = new AbortController();
      jobs.push(shrinkImage(fakeJpeg(4000, 3000), 5000, { env, signal: c.signal }).catch(() => undefined));
      await new Promise((r) => setTimeout(r, 20));
      c.abort();
      await jobs[i];
    }
    expect(most).toBe(1);
    for (const g of gates) g();
  });
});
