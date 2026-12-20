// KeepAwakeGuard: on while a transfer runs, no double calls, the last wish wins, errors are swallowed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeepAwakeGuard } from "./keepAwake";
import { flush } from "./sessionKit";
import type { TransferProgress } from "./types";

function plugin() {
  const calls: string[] = [];
  const gates: (() => void)[] = [];
  let hold = false;
  let fail = false;
  const call = (name: string): Promise<void> => {
    calls.push(name);
    if (fail) return Promise.reject(new Error("unimplemented"));
    return hold ? new Promise<void>((res) => { gates.push(res); }) : Promise.resolve();
  };
  return {
    calls, gates, hold: (v: boolean) => { hold = v; }, fail: (v: boolean) => { fail = v; },
    p: { keepAwake: () => call("on"), allowSleep: () => call("off") },
  };
}
const prog = (xid: number, state: TransferProgress["state"], direction: 0 | 1 = 0): TransferProgress =>
  ({ direction, xid, peer: "DL1ABC", state, reason: 0, done: 0, total: 1, meta: null });

describe("KeepAwakeGuard", () => {
  it("on for the first transfer of either direction, off after the last one", async () => {
    const g = plugin();
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "waiting"));
    k.onTransfer(prog(2, "in_progress", 1));
    k.onTransfer(prog(1, "in_progress"));
    await flush();
    expect(g.calls).toEqual(["on"]);
    k.onTransfer(prog(1, "done"));
    await flush();
    expect(g.calls).toEqual(["on"]);
    k.onTransfer(prog(2, "failed", 1));
    await flush();
    expect(g.calls).toEqual(["on", "off"]);
  });

  it("no double calls; stop() switches off", async () => {
    const g = plugin();
    const k = new KeepAwakeGuard(g.p);
    await k.set(false);
    await k.set(true);
    await k.set(true);
    k.stop();
    k.stop();
    await flush();
    expect(g.calls).toEqual(["on", "off"]);
  });

  it("the last wish wins when calls overlap", async () => {
    const g = plugin();
    g.hold(true);
    const k = new KeepAwakeGuard(g.p);
    const done = k.set(true);
    void k.set(false);
    void k.set(true);
    void k.set(false);
    await flush();
    expect(g.calls).toEqual(["on"]);
    g.hold(false);
    g.gates.shift()?.();
    await done;
    expect(g.calls).toEqual(["on", "off"]);
  });

  it("plugin errors and missing support are swallowed, the next change tries again", async () => {
    const g = plugin();
    g.fail(true);
    const k = new KeepAwakeGuard(g.p);
    await expect(k.set(true)).resolves.toBeUndefined();
    g.fail(false);
    await k.set(true); // same wish, the distance of 5 s has not passed: no call
    expect(g.calls).toEqual(["on"]);
    vi.useFakeTimers({ now: Date.now() + 5_000 });
    k.tick();
    await flush();
    vi.useRealTimers();
    expect(g.calls).toEqual(["on", "on"]);
    await expect(new KeepAwakeGuard(undefined).set(true)).resolves.toBeUndefined();
    const broken = new KeepAwakeGuard({ keepAwake: () => { throw new Error("sync"); }, allowSleep: () => Promise.resolve() });
    await expect(broken.set(true)).resolves.toBeUndefined();
  });
});

// ------------------------------------------------------------------ time: link loss, silence, retries (fake time)

const SEC = 1000;
/** Advances the fake clock second by second and calls tick() like app.ts does. */
async function run(k: KeepAwakeGuard, seconds: number): Promise<void> {
  for (let i = 0; i < seconds; i += 1) {
    await vi.advanceTimersByTimeAsync(SEC);
    k.tick();
    await flush();
  }
}
const timed = () => {
  const calls: string[] = [];
  const at: number[] = [];
  let failOff = 0;
  let hangOn = false;
  const note = (n: string) => { calls.push(n); at.push(Date.now()); };
  return {
    calls, at, failOff: (n: number) => { failOff = n; }, hangOn: (v: boolean) => { hangOn = v; },
    p: {
      keepAwake: (): Promise<void> => { note("on"); return hangOn ? new Promise<void>(() => undefined) : Promise.resolve(); },
      allowSleep: (): Promise<void> => {
        note("off");
        if (failOff > 0) { failOff -= 1; return Promise.reject(new Error("no")); }
        return Promise.resolve();
      },
    },
  };
};

describe("KeepAwakeGuard in time", () => {
  afterEach(() => vi.useRealTimers());

  it("a link down for 60 s allows sleep although a transfer is noted; up again holds the screen while it runs", async () => {
    vi.useFakeTimers();
    const g = timed();
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    await flush();
    k.linkChanged(false);
    await run(k, 59);
    expect(g.calls).toEqual(["on"]);
    await run(k, 1);
    expect(g.calls).toEqual(["on", "off"]);
    k.linkChanged(true);
    await flush();
    expect(g.calls).toEqual(["on", "off", "on"]);
    k.linkChanged(false);
    k.linkChanged(true);
    await run(k, 120);
    expect(g.calls).toEqual(["on", "off", "on"]);
  });

  it("a link that was down for a long time and comes back holds the screen again; the time down is not silence", async () => {
    vi.useFakeTimers();
    const g = timed();
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    k.linkChanged(false);
    await run(k, 15 * 60);
    expect(g.calls).toEqual(["on", "off"]);
    k.linkChanged(true);
    await run(k, 5);
    expect(g.calls).toEqual(["on", "off", "on"]);
  });

  it("a link that is back within 60 s never lets the screen sleep", async () => {
    vi.useFakeTimers();
    const g = timed();
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    k.linkChanged(false);
    await run(k, 59);
    k.linkChanged(true);
    await run(k, 300);
    expect(g.calls).toEqual(["on"]);
  });

  it("a transfer not heard from for 10 minutes while the link is up does not hold the screen; a progress report renews it", async () => {
    vi.useFakeTimers();
    const g = timed();
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    await run(k, 9 * 60);
    k.onTransfer(prog(1, "in_progress"));
    await run(k, 9 * 60);
    expect(g.calls).toEqual(["on"]);
    await run(k, 60 + 1);
    expect(g.calls).toEqual(["on", "off"]);
  });

  it("a failed allowSleep() is tried again after 5, 10, 20, 40 and then every 60 s", async () => {
    vi.useFakeTimers();
    const g = timed();
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    await flush();
    g.failOff(6);
    const t0 = Date.now();
    k.onTransfer(prog(1, "done"));
    await run(k, 400);
    expect(g.calls).toEqual(["on", "off", "off", "off", "off", "off", "off", "off"]);
    expect(g.at.slice(1).map((t, i, a) => (i === 0 ? t - t0 : t - a[i - 1]) / SEC)).toEqual([0, 5, 10, 20, 40, 60, 60]);
  });

  it("a keepAwake() that does not answer within 10 s leaves the state unknown: allowSleep is sent when the wish is off", async () => {
    vi.useFakeTimers();
    const g = timed();
    g.hangOn(true);
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    await run(k, 3);
    k.onTransfer(prog(1, "done"));
    await run(k, 30);
    expect(g.calls).toEqual(["on", "off"]);
  });

  it("after a timeout the wish is sent again while it is still on", async () => {
    vi.useFakeTimers();
    const g = timed();
    g.hangOn(true);
    const k = new KeepAwakeGuard(g.p);
    k.onTransfer(prog(1, "in_progress"));
    await run(k, 30);
    expect(g.calls.slice(0, 2)).toEqual(["on", "on"]);
  });

  it("stop() ends in sleep allowed: after a failed allowSleep() and after a hanging keepAwake()", async () => {
    vi.useFakeTimers();
    const a = timed();
    const k = new KeepAwakeGuard(a.p);
    k.onTransfer(prog(1, "in_progress"));
    await flush();
    a.failOff(2);
    k.stop();
    await run(k, 40);
    expect(a.calls).toEqual(["on", "off", "off", "off"]);
    expect(k.settled).toBe(true);
    const b = timed();
    b.hangOn(true);
    const h = new KeepAwakeGuard(b.p);
    h.onTransfer(prog(1, "in_progress"));
    await run(h, 2);
    h.stop();
    await run(h, 30);
    expect(b.calls).toEqual(["on", "off"]);
    expect(h.settled).toBe(true);
  });
});
