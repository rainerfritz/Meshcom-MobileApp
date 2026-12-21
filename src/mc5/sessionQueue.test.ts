// The send queue: one write at a time, order of importance, bounded, a hanging write, link down.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QUEUE_MAX, SendQueue, WRITE_LIMIT_MS, classOf } from "./sessionQueue";
import { flush, fr, queueRig as rig } from "./sessionKit";

const CANCEL = 0x05, ACK = 0x06, DATA = 0x04, START = 0x03, TEXT = 0x02;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("send queue", () => {
  it("classes", () => {
    expect([CANCEL, ACK, START, DATA, TEXT].map((op) => classOf(fr(op)))).toEqual([0, 0, 2, 2, 3]);
  });

  it("one write at a time, the most important first, the order inside a class kept", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1)], 3); // goes out at once: nothing else waits
    r.q.push([fr(TEXT, 2)], 3);
    r.q.push([fr(DATA, 3)], 2);
    r.q.push([fr(DATA, 4)], 2);
    r.q.push([fr(ACK, 5)], 0);
    r.q.push([fr(CANCEL, 6)], 0);
    expect(r.writes.length).toBe(1);
    for (let i = 0; i < 6; i += 1) await r.finish();
    expect(r.order()).toEqual(["2.1", "6.5", "5.6", "4.3", "4.4", "2.2"]);
    expect(r.overlap()).toBe(1);
  });

  it("the pieces of one text stay together, a frame of a higher class may go between", async () => {
    const r = rig();
    r.q.push([fr(0x09, 0)], 3);
    r.q.push([fr(TEXT, 1), fr(TEXT, 2), fr(TEXT, 3)], 3);
    r.q.push([fr(TEXT, 4)], 3);
    await r.finish();
    r.q.push([fr(ACK, 9)], 0);
    for (let i = 0; i < 6; i += 1) await r.finish();
    expect(r.order()).toEqual(["9.0", "2.1", "6.9", "2.2", "2.3", "2.4"]);
  });

  it("a piece that is not sent drops the rest of its text, a rejected write is the same", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1), fr(TEXT, 2)], 3);
    r.q.push([fr(TEXT, 3), fr(TEXT, 4)], 3);
    await r.finish(false);
    await r.finish();
    await r.finish();
    expect(r.order()).toEqual(["2.1", "2.3", "2.4"]);
    expect(r.q.length).toBe(0);
    r.q.push([fr(TEXT, 5), fr(TEXT, 6)], 3);
    await r.finish(new Error("ble"));
    expect(r.order()).toEqual(["2.1", "2.3", "2.4", "2.5"]);
    expect(r.q.length).toBe(0);
  });

  it("bounded: room is made from the lowest class, a full queue of the same class refuses", async () => {
    const r = rig(4);
    r.q.push([fr(TEXT, 0)], 3); // in flight
    for (let i = 1; i <= 4; i += 1) expect(r.q.push([fr(TEXT, i)], 3)).toBe(true);
    expect(r.q.push([fr(TEXT, 5)], 3)).toBe(false);
    expect(r.q.push([fr(DATA, 6)], 2)).toBe(true); // evicts the newest text
    expect(r.q.length).toBe(4);
    expect(QUEUE_MAX).toBeGreaterThan(100);
  });

  it("dropIf: TX_DATA of a cancelled transfer is dropped, others stay", async () => {
    const r = rig();
    r.q.push([fr(ACK, 0)], 0);
    r.q.push([fr(DATA, 1, 7)], 2);
    r.q.push([fr(DATA, 2, 8)], 2);
    expect(r.q.dropIf((f) => f[2] === DATA && f[3] === 7)).toBe(1);
    for (let i = 0; i < 3; i += 1) await r.finish();
    expect(r.order()).toEqual(["6.0", "4.2"]);
  });

  it("a write that hangs frees the lane after 10 s; its late result is ignored", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1), fr(TEXT, 2)], 3);
    r.q.push([fr(TEXT, 3)], 3);
    r.q.tick();
    await vi.advanceTimersByTimeAsync(WRITE_LIMIT_MS - 1);
    r.q.tick();
    expect(r.writes.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    r.q.tick();
    expect(r.order()).toEqual(["2.1", "2.3"]); // the rest of the hanging text is dropped
    r.writes[0]?.done(false); // late: logged, nothing else
    await flush();
    expect(r.writes.length).toBe(2);
    await r.finish();
    expect(r.logs.some((l) => l.includes("late write"))).toBe(true);
    expect(r.overlap()).toBeLessThanOrEqual(2); // only the hung write and its successor were ever open together
  });

  it("clear (link down) empties the queue but the write in flight still holds the lane", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1)], 3);
    r.q.push([fr(TEXT, 2)], 3);
    r.q.clear();
    r.q.push([fr(TEXT, 3)], 3);
    expect(r.writes.length).toBe(1);
    await r.finish();
    expect(r.order()).toEqual(["2.1", "2.3"]);
  });

  it("a send that throws is a failed write", async () => {
    const logs: string[] = [];
    const q = new SendQueue(() => { throw new Error("sync"); }, () => 0, (l, m) => logs.push(`${l} ${m}`));
    q.push([fr(TEXT, 1)], 3);
    q.push([fr(TEXT, 2)], 3);
    await flush();
    expect(q.length).toBe(0);
    expect(logs.length).toBeGreaterThan(0);
  });

  it("tells of every frame it took and did not write: dropped, refused, pushed out, hanging, link down", async () => {
    const r = rig(3);
    r.q.push([fr(0x08, 1)], 3);
    r.q.push([fr(0x08, 2)], 3);
    r.q.push([fr(0x09, 3)], 3);
    r.q.dropIf((f) => f[5] === 2);
    expect(r.lost).toEqual(["8.2"]);
    await r.finish(false);
    expect(r.lost).toEqual(["8.2", "8.1?"]);
    for (const n of [4, 5, 6]) r.q.push([fr(0x08, n)], 3); // 3 is being written
    r.q.push([fr(DATA, 7)], 2);
    expect(r.lost).toEqual(["8.2", "8.1?", "8.6"]);
    await vi.advanceTimersByTimeAsync(WRITE_LIMIT_MS);
    r.q.tick();
    expect(r.lost).toEqual(["8.2", "8.1?", "8.6", "9.3?"]);
    r.q.clear(); // 7 is being written, its result still comes
    expect(r.lost).toEqual(["8.2", "8.1?", "8.6", "9.3?", "8.4", "8.5"]);
  });
});
