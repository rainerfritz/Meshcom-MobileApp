// The wiring of the MeshCom 5 part: session, database (real SQLite) and store together.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bytes, feed, obj, rig } from "../DBservices/mc5/testKit";
import BLEconnStore from "../store/BLEconnected";
import BleConfigFinish from "../store/BLEConfFin";
import Mc5Store, { initialMc5State } from "../store/Mc5Store";
import DatabaseService from "../DBservices/DataBaseService";
import { Mc5App, mc5Frame, mc5HelloSent, resetMc5ForTests, startMc5 } from "./app";
import { flush, nodeBytes } from "./sessionKit";
import { Feature, Kind } from "./types";
import type { NodeFrame } from "./types";

const STATE: NodeFrame = {
  op: "state", apiVersion: 1, txXid: 0, rxXid: 0, listen: 5, features: Object.values(Feature).reduce((a, b) => a | b, 0), blockLength: 180, textMax: 200,
  imageLimit: 25_000, voiceLimit: 25_000, fileLimit: 25_000, call: "DK5EN-97",
};

function make(r = rig()) {
  const sent: Uint8Array[] = [];
  const awake = { keepAwake: vi.fn(async () => undefined), allowSleep: vi.fn(async () => undefined) };
  const app = new Mc5App({
    db: r.db, send: async (f) => { sent.push(f); return true; }, isBlocked: () => false, awake, log: () => undefined, now: r.clk.now,
  });
  return { ...r, app, sent, awake };
}
const ops = (sent: Uint8Array[]): number[] => sent.map((f) => f[2]);
const store = () => Mc5Store.getRawState();

beforeEach(() => Mc5Store.replace(initialMc5State()));
afterEach(() => vi.useRealTimers());

describe("Mc5App", () => {
  it("shows the state of the node and stores an own object with its callsign before TX_START", async () => {
    const { app, db, sent, awake } = make();
    app.start();
    await app.whenLoaded();
    app.link(true);
    app.session.onFrame(nodeBytes(STATE));
    expect(store().status).toMatchObject({ available: true, call: "DK5EN-97" });
    const { objectId } = await app.session.startObject({ dest: "DL1ABC-2", kind: Kind.image, format: 1, name: "a.jpg", data: bytes(400) });
    await vi.waitFor(() => expect(ops(sent)).toContain(0x03));
    await vi.waitFor(() => expect(store().objects).toHaveLength(1));
    expect(store().objects[0]).toMatchObject({ id: objectId, ownCall: "DK5EN-97", direction: 0, state: "waiting" });
    expect(await db.objects.data(objectId as number)).toEqual(bytes(400));
    await vi.waitFor(() => expect(awake.keepAwake).toHaveBeenCalled());
    app.stop();
    await vi.waitFor(() => expect(awake.allowSleep).toHaveBeenCalled());
  });

  it("after a restart an unfinished own object has failed and an unanswered text is not confirmed", async () => {
    const first = make();
    first.app.start();
    await first.app.whenLoaded();
    first.app.link(true);
    first.app.session.onFrame(nodeBytes(STATE));
    await first.app.session.startObject({ dest: "DL1ABC-2", kind: Kind.image, format: 1, name: "a.jpg", data: bytes(400) });
    await first.app.session.sendText({ text: "help", dst: "*", priority: 1, sign: false });
    await vi.waitFor(async () => expect(await first.db.texts.list()).toHaveLength(1));
    first.app.stop();
    Mc5Store.replace(initialMc5State());
    const second = make({ db: first.db, drv: first.drv, clk: first.clk });
    second.app.start();
    await second.app.whenLoaded();
    expect(store().objects[0]).toMatchObject({ state: "failed" });
    expect(store().texts).toMatchObject([{ text: "help", state: "not_confirmed" }]);
    second.app.stop();
  });

  it("removes texts and objects from the store and the database, a broken database does not stop the start", async () => {
    const { app, db, drv } = make();
    app.start();
    await app.whenLoaded();
    app.link(true);
    app.session.onFrame(nodeBytes(STATE));
    const t = await app.session.sendText({ text: "x", dst: "*", priority: 0, sign: false });
    await app.removeText(t.id);
    expect(store().texts).toEqual([]);
    await vi.waitFor(async () => expect(await db.texts.list()).toEqual([]));
    app.stop();
    drv.raw.close();
    const broken = make({ db, drv, clk: { t: 0, now: () => 0 } });
    broken.app.start();
    await broken.app.whenLoaded();
    broken.app.stop();
  });
});

describe("the screen guard in the app", () => {
  it("a link lost for 60 s lets the screen sleep although the transfer is noted; after stop() a failed allowSleep() is tried again", async () => {
    vi.useFakeTimers();
    const { app, awake, clk } = make();
    app.start();
    await app.whenLoaded();
    app.link(true);
    app.session.onFrame(nodeBytes(STATE));
    await app.session.startObject({ dest: "DL1ABC-2", kind: Kind.image, format: 1, name: "a.jpg", data: bytes(400) });
    await vi.waitFor(() => expect(awake.keepAwake).toHaveBeenCalledTimes(1));
    app.link(false);
    clk.t += 61_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(awake.allowSleep).toHaveBeenCalledTimes(1);
    app.link(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(awake.keepAwake).toHaveBeenCalledTimes(2);
    awake.allowSleep.mockRejectedValueOnce(new Error("no"));
    app.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(awake.allowSleep).toHaveBeenCalledTimes(2);
    clk.t += 6_000;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(awake.allowSleep).toHaveBeenCalledTimes(3);
  });
});

describe("start with a database that hangs", () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  it("housekeeping that never answers: start() returns, the link works, QUERY goes out", async () => {
    const { app, db, sent } = make();
    db.housekeeping = never;
    app.start(); // returns at once; the link works while the database hangs
    app.link(true);
    await flush();
    expect(ops(sent)).toContain(0x01);
    app.session.onFrame(nodeBytes(STATE));
    expect(store().status).toMatchObject({ available: true });
    app.stop();
  });

  it("the texts and the objects of the database that hangs: start() returns and frames are handled", async () => {
    const { app, db, sent } = make();
    db.texts.list = never;
    db.objects.closeInterrupted = never;
    db.objects.list = never;
    app.start(); // returns at once; the link works while the database hangs
    app.link(true);
    await flush();
    expect(ops(sent)).toContain(0x01);
    expect(app.session.onFrame(nodeBytes(STATE))).toBe(true);
    expect(store().status).toMatchObject({ available: true });
    app.stop();
  });

  it("the database calls keep their order: housekeeping, then the texts, then the objects; objects show as soon as they are read", async () => {
    const { app, db } = make();
    const order: string[] = [];
    const hk = db.housekeeping.bind(db);
    const tl = db.texts.list.bind(db.texts);
    const ol = db.objects.list.bind(db.objects);
    db.housekeeping = () => { order.push("housekeeping"); return hk(); };
    db.texts.list = () => { order.push("texts"); return tl(); };
    db.objects.list = () => { order.push("objects"); return ol(); };
    app.start();
    await app.whenLoaded();
    await vi.waitFor(() => expect(order).toEqual(["housekeeping", "texts", "objects"]));
    app.stop();
  });
});

describe("text filter", () => {
  it("never hides an EMCOM text, but hides the same text without the marker", () => {
    const db = DatabaseService as unknown as { textFilterCache: Record<string, unknown[]> };
    const old = db.textFilterCache;
    db.textFilterCache = { GLOBAL: [{ id: "1", text: "fire", matchType: "contains" }] };
    try {
      expect(DatabaseService.isTextFiltered("fire at the hut", "ALL")).toBe(true);
      expect(DatabaseService.isTextFiltered("[EMCOM] fire at the hut", "ALL")).toBe(false);
      expect(DatabaseService.isTextFiltered("[EMCOM!] (1/2) fire", "DM")).toBe(false);
      expect(DatabaseService.isTextFiltered("a [EMCOM] fire", "ALL")).toBe(true);
    } finally {
      db.textFilterCache = old;
    }
  });
});

// ------------------------------------------------------------------ the link, the frames and the objects, on the real stores

const QUERY = 0x01;
const count = (sent: Uint8Array[], op: number): number => ops(sent).filter((o) => o === op).length;
const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
const bleUp = (up: boolean): void => BLEconnStore.update((s) => { s.ble_connected = up; });

describe("the link through the stores", () => {
  afterEach(() => { resetMc5ForTests(); bleUp(false); BleConfigFinish.update((s) => { s.BleConfFin = 0; }); });

  function wired() {
    const m = make();
    resetMc5ForTests(m.app);
    return m;
  }

  it("up only after mc5HelloSent(); down through ble_connected = false", async () => {
    const { app, sent } = wired();
    bleUp(true);
    await startMc5();
    await app.whenLoaded();
    expect(count(sent, QUERY)).toBe(0); // the link is up, the hello is not sent: the node would drop our frames
    mc5HelloSent();
    await flush();
    const first = count(sent, QUERY);
    expect(first).toBeGreaterThan(0);
    app.session.onFrame(nodeBytes(STATE));
    expect(store().status.available).toBe(true);
    bleUp(false);
    expect(store().status.available).toBe(false);
    bleUp(true); // up again, no hello yet
    await flush();
    expect(count(sent, QUERY)).toBe(first);
    mc5HelloSent();
    await flush();
    expect(count(sent, QUERY)).toBeGreaterThan(first);
  });

  it("mc5HelloSent() before startMc5() is remembered; twice for one link does no harm", async () => {
    const { app, sent } = wired();
    bleUp(true);
    mc5HelloSent();
    await startMc5();
    await app.whenLoaded();
    await flush();
    const first = count(sent, QUERY);
    expect(first).toBeGreaterThan(0);
    mc5HelloSent();
    mc5HelloSent();
    await flush();
    expect(count(sent, QUERY)).toBe(first);
  });

  it("a hello of a link that is gone before startMc5() does not count", async () => {
    const { app, sent } = wired();
    mc5HelloSent();
    bleUp(false);
    await startMc5();
    bleUp(true);
    await app.whenLoaded();
    await flush();
    expect(count(sent, QUERY)).toBe(0);
  });

  it("a hello that finishes after the link has dropped does not count", async () => {
    const { app, sent } = wired();
    bleUp(true);
    await startMc5();
    await app.whenLoaded();
    bleUp(false);
    mc5HelloSent();
    await flush();
    expect(count(sent, QUERY)).toBe(0);
  });

  it("the end of the config sync asks the node again, only with the link up", async () => {
    const { app, sent } = wired();
    bleUp(true);
    await startMc5();
    await app.whenLoaded();
    BleConfigFinish.update((s) => { s.BleConfFin = 1; });
    await flush();
    expect(count(sent, QUERY)).toBe(0);
    mc5HelloSent();
    await flush();
    app.session.onFrame(nodeBytes(STATE));
    const before = count(sent, QUERY);
    BleConfigFinish.update((s) => { s.BleConfFin = 2; });
    await flush();
    expect(count(sent, QUERY)).toBe(before + 1);
  });
});

describe("mc5Frame", () => {
  afterEach(() => resetMc5ForTests());
  const link = (first: number): DataView => view(Uint8Array.of(first, 0, 0x30, 1, 0));

  it("a 0x4D frame never reaches the old parser: before the start, after the start, when the session throws", () => {
    const { app } = make();
    resetMc5ForTests(app);
    expect(mc5Frame(view(nodeBytes(STATE)))).toBe(true); // the session is not started and does not handle it
    const spy = vi.spyOn(app.session, "onFrame").mockImplementation(() => { throw new Error("boom"); });
    expect(mc5Frame(link(0x4d))).toBe(true);
    spy.mockReturnValue(false);
    expect(mc5Frame(link(0x4d))).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("a 0x40 frame always goes on to the old parser, whatever the session says", () => {
    const { app } = make();
    resetMc5ForTests(app);
    const spy = vi.spyOn(app.session, "onFrame").mockReturnValue(true);
    expect(mc5Frame(link(0x40))).toBe(false);
    spy.mockImplementation(() => { throw new Error("boom"); });
    expect(mc5Frame(link(0x40))).toBe(false);
    expect(mc5Frame(view(new Uint8Array(0)))).toBe(false);
  });
});

describe("objects of the database in the store", () => {
  it("lastStored is set for an object that came in and not for an own one", async () => {
    const { app, db } = make();
    app.start();
    await app.whenLoaded();
    const own = await db.objects.addSent({ peer: "DL1ABC-2", ownCall: "DK5EN-97", kind: Kind.image, format: 1, name: "a.jpg", data: bytes(40) });
    await app.refresh(own);
    expect(store().objects).toHaveLength(1);
    expect(store().lastStored).toBeNull();
    const o = obj(300);
    await feed(db, o);
    const id = await db.blocks.finish(o.key);
    await app.refresh(id);
    expect(store().lastStored).toMatchObject({ id, direction: 1 });
    app.stop();
  });

  it("markSeen() marks what was on the screen and leaves a newer object unseen, in the store and in the database", async () => {
    const { app, db } = make();
    app.start();
    await app.whenLoaded();
    const first = obj(300, { xid: 1, seed: 1 });
    await feed(db, first);
    const firstId = await db.blocks.finish(first.key);
    await app.refresh(firstId);
    const newer = obj(300, { xid: 2, seed: 2 });
    await feed(db, newer);
    const newerId = (await db.blocks.finish(newer.key)) as number; // in the database, not on the screen yet
    await app.markSeen();
    expect(store().objects.map((x) => [x.id, x.seen])).toEqual([[firstId, true]]);
    await app.refresh(null);
    expect(store().objects.find((x) => x.id === newerId)?.seen).toBe(false);
    expect(store().objects.find((x) => x.id === firstId)?.seen).toBe(true);
    app.stop();
  });
});
