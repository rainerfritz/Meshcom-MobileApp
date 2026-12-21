import { beforeEach, describe, expect, it, vi } from "vitest";

const encodeModule = vi.fn();
const init = vi.fn();
vi.mock("@jsquash/webp/encode.js", () => ({ default: encodeModule, init }));

const px = { data: new Uint8ClampedArray(4), width: 1, height: 1 };
type Encoder = typeof import("./webpEncoder");
let enc: Encoder;

beforeEach(async () => {
  vi.resetModules();
  encodeModule.mockReset();
  init.mockReset().mockResolvedValue(undefined);
  enc = await import("./webpEncoder");
});

describe("webp encoder restart", () => {
  it("starts a fresh instance after a failed encode and goes on", async () => {
    encodeModule.mockRejectedValueOnce(new Error("Encoding error.")).mockResolvedValueOnce(new Uint8Array([1, 2, 3]).buffer);
    await expect(enc.encodeWebp(px, 50)).resolves.toEqual(new Uint8Array([1, 2, 3]));
    expect(init).toHaveBeenCalledTimes(1);
    expect(enc.webpEncoderBroken()).toBe(false);
    encodeModule.mockResolvedValueOnce(new Uint8Array([4]).buffer);
    await expect(enc.encodeWebp(px, 50)).resolves.toEqual(new Uint8Array([4]));
  });

  it("restarts with the module it was given", async () => {
    const mod = {} as WebAssembly.Module;
    await enc.initWebpEncoder(mod);
    encodeModule.mockRejectedValueOnce(new Error("trap")).mockResolvedValueOnce(new Uint8Array([9]).buffer);
    await enc.encodeWebp(px, 50);
    expect(init).toHaveBeenLastCalledWith(mod);
  });

  it("gives up only when the fresh instance fails too", async () => {
    encodeModule.mockRejectedValue(new Error("trap"));
    await expect(enc.encodeWebp(px, 50)).rejects.toThrow("trap");
    expect(enc.webpEncoderBroken()).toBe(true);
    encodeModule.mockClear();
    await expect(enc.encodeWebp(px, 50)).rejects.toThrow("not available");
    expect(encodeModule).not.toHaveBeenCalled();
  });

  it("is tried again with the next picture", async () => {
    encodeModule.mockRejectedValue(new Error("trap"));
    await expect(enc.encodeWebp(px, 50)).rejects.toThrow("trap");
    enc.retryWebpEncoder();
    expect(enc.webpEncoderBroken()).toBe(false);
    encodeModule.mockReset().mockRejectedValueOnce(new Error("dead instance")).mockResolvedValueOnce(new Uint8Array([5]).buffer);
    await expect(enc.encodeWebp(px, 50)).resolves.toEqual(new Uint8Array([5]));
  });

  it("gives up when the restart itself fails", async () => {
    encodeModule.mockRejectedValue(new Error("trap"));
    init.mockRejectedValue(new Error("no wasm"));
    await expect(enc.encodeWebp(px, 50)).rejects.toThrow("no wasm");
    expect(enc.webpEncoderBroken()).toBe(true);
  });

  it("latches broken when the first load fails", async () => {
    init.mockRejectedValue(new Error("no wasm"));
    await expect(enc.initWebpEncoder()).rejects.toThrow("no wasm");
    expect(enc.webpEncoderBroken()).toBe(true);
  });
});
