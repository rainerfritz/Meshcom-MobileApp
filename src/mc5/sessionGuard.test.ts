// The time limit for calls to the outside, and calls that must never throw.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALL_LIMIT_MS, guarded, reasonOf, safe, TimeoutError } from "./sessionGuard";
import { flush } from "./sessionKit";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("guarded", () => {
  it("a call that does not answer in 10 s is a TimeoutError, not a second earlier", async () => {
    expect(CALL_LIMIT_MS).toBe(10_000);
    let state = "pending";
    void guarded(() => new Promise<void>(() => undefined)).then(() => { state = "value"; }, (e: unknown) => { state = e instanceof TimeoutError ? "timeout" : "other"; });
    await vi.advanceTimersByTimeAsync(9_999);
    await flush();
    expect(state).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(state).toBe("timeout");
  });

  it("a late result is thrown away; a result in time and a throw come through", async () => {
    let late: (v: number) => void = () => undefined;
    const slow = guarded(() => new Promise<number>((res) => { late = res; }), 100).catch(() => -1);
    await vi.advanceTimersByTimeAsync(101);
    late(5);
    expect(await slow).toBe(-1);
    await expect(guarded(async () => 7)).resolves.toBe(7);
    await expect(guarded(() => { throw new Error("sync"); })).rejects.toThrow("sync");
    await expect(guarded(async () => { throw new Error("async"); })).rejects.toThrow("async");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("safe and reasonOf", () => {
  it("a throw and a rejection are logged with the kind of the error only", async () => {
    const logs: string[] = [];
    const log = (l: number, m: string): void => { logs.push(`${l} ${m}`); };
    safe(log, "hook", () => { throw new TypeError("SECRET"); });
    safe(log, "hook", () => Promise.reject(new RangeError("SECRET")));
    await flush();
    expect(logs).toEqual(["4 hook failed: TypeError", "4 hook failed: RangeError"]);
    expect(reasonOf("text")).toBe("error");
  });
});
