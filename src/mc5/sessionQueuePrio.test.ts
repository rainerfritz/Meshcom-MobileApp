// The send queue, second part: emergency texts, TX_DATA that waits twice, a clock that goes back, a queue that is closed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WRITE_LIMIT_MS } from "./sessionQueue";
import { flush, fr, queueRig as rig } from "./sessionKit";

const CANCEL = 0x05, ACK = 0x06, DATA = 0x04, TEXT = 0x02;
const EMERGENCY = 1, TX = 2, NORMAL = 3;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("an emergency text", () => {
  it("goes before TX_START and TX_DATA and before a text of priority 0; CANCEL still goes first", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1)], NORMAL); // in flight
    r.q.push([fr(TEXT, 2), fr(TEXT, 3)], NORMAL);
    r.q.push([fr(DATA, 4)], TX);
    r.q.push([fr(TEXT, 5)], EMERGENCY);
    r.q.push([fr(CANCEL, 6)], 0);
    for (let i = 0; i < 6; i += 1) await r.finish();
    expect(r.order()).toEqual(["2.1", "5.6", "2.5", "4.4", "2.2", "2.3"]);
  });

  it("a text that is half written is finished first, also by an emergency text", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1), fr(TEXT, 2), fr(TEXT, 3)], NORMAL);
    r.q.push([fr(TEXT, 9)], EMERGENCY);
    for (let i = 0; i < 4; i += 1) await r.finish();
    expect(r.order()).toEqual(["2.1", "2.2", "2.3", "2.9"]);
  });

  it("is never evicted from a full queue; a frame that has no room is refused", async () => {
    const r = rig(3);
    r.q.push([fr(TEXT, 0)], NORMAL); // in flight
    expect(r.q.push([fr(TEXT, 1)], EMERGENCY)).toBe(true);
    expect(r.q.push([fr(TEXT, 2)], EMERGENCY)).toBe(true);
    expect(r.q.push([fr(DATA, 3)], TX)).toBe(true);
    expect(r.q.push([fr(CANCEL, 4)], 0)).toBe(true); // makes room from TX_DATA
    expect(r.q.push([fr(CANCEL, 5)], 0)).toBe(false); // only emergency texts are left
    expect(r.q.push([fr(TEXT, 6)], EMERGENCY)).toBe(false);
    for (let i = 0; i < 4; i += 1) await r.finish();
    expect(r.order()).toEqual(["2.0", "5.4", "2.1", "2.2"]);
  });
});

describe("TX_DATA that waits", () => {
  it("the same number and index is queued once; another index or number is not the same", async () => {
    const r = rig();
    r.q.push([fr(ACK, 0)], 0); // in flight
    expect(r.q.push([fr(DATA, 3, 7)], TX)).toBe(true);
    expect(r.q.push([fr(DATA, 3, 7)], TX)).toBe(true); // already waits: nothing new
    expect(r.q.length).toBe(1);
    r.q.push([fr(DATA, 4, 7)], TX);
    r.q.push([fr(DATA, 3, 8)], TX);
    expect(r.q.length).toBe(3);
    await r.finish(); // the first TX_DATA is in flight now: it does not wait any more
    r.q.push([fr(DATA, 3, 7)], TX);
    expect(r.q.length).toBe(3);
    for (let i = 0; i < 4; i += 1) await r.finish();
    expect(r.order()).toEqual(["6.0", "4.3", "4.4", "4.3", "4.3"]);
  });
});

describe("a clock that goes back", () => {
  it("the limit of a hanging write starts anew, the lane is freed 10 s later", async () => {
    const r = rig();
    r.q.push([fr(TEXT, 1)], NORMAL); // hangs
    r.q.push([fr(TEXT, 2)], NORMAL);
    vi.setSystemTime(Date.now() - 3_600_000);
    r.q.tick();
    await vi.advanceTimersByTimeAsync(WRITE_LIMIT_MS - 1);
    r.q.tick();
    expect(r.writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    r.q.tick();
    await flush();
    expect(r.writes).toHaveLength(2);
  });
});

describe("a queue that is closed", () => {
  it("takes nothing until it is opened again", async () => {
    const r = rig();
    r.q.close();
    expect(r.q.push([fr(TEXT, 1)], NORMAL)).toBe(false);
    expect(r.writes).toHaveLength(0);
    r.q.open();
    expect(r.q.push([fr(TEXT, 2)], NORMAL)).toBe(true);
    expect(r.writes).toHaveLength(1);
  });
});
