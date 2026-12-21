// The whole way of a signature: one app signs, another one checks. Session, services, real SQLite and store together.
import { rig } from "../DBservices/mc5/testKit";
import type { Rig } from "../DBservices/mc5/testKit";
import Mc5Store, { initialMc5State, markOf } from "../store/Mc5Store";
import { Mc5App } from "./app";
import { buildKeyBody, keyPairFromSeed } from "./proof";
import { rowHash } from "./rowHash";
import { adv, nodeBytes, stateBytes } from "./sessionKit";
import type { KeyPair, ShownMark } from "./types";

const OP = { text: 0x02, proof: 0x08, key: 0x09 };
const ID = 0x0001002a;
const frame = (body: string, id = ID): Uint8Array =>
  Uint8Array.from([0x40, 58, id & 0xff, (id >> 8) & 0xff, (id >> 16) & 0xff, (id >>> 24) & 0xff, 0x24, ...new TextEncoder().encode(body), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

function station(call: string, r: Rig = rig(), secret = { value: null as string | null }) {
  Mc5Store.replace(initialMc5State());
  const sent: Uint8Array[] = [];
  let held: Promise<void> | null = null;
  let go: () => void = () => undefined;
  const hold = (on: boolean): void => { // writes to the node hang and then fail
    if (on) held = new Promise((ok) => { go = ok; });
    else { held = null; go(); }
  };
  const app = new Mc5App({
    db: r.db, send: async (f) => { if (held) { await held; return false; } sent.push(f); return true; }, isBlocked: () => false, log: () => undefined, now: r.clk.now,
    awake: { keepAwake: async () => undefined, allowSleep: async () => undefined },
    secret: { read: async () => secret.value, write: async (v) => { secret.value = v; return true; } },
  });
  rowAt = r.clk.now();
  app.start();
  app.link(true);
  app.session.onFrame(stateBytes({ call, features: 31, textMax: 600 }));
  const body = (op: number): Uint8Array[] => sent.filter((f) => f[2] === op).map((f) => f.slice(5));
  return { app, sent, r, secret, body, hold };
}
let rowAt = 0; // time of the chat row
const mark = (text: string, call = "DK5EN-1", id = ID): ShownMark | null => markOf(Mc5Store.getRawState(), call, id, rowAt, () => rowHash("", text));
const load = (): Promise<void> => adv(20);

async function signedByOther(text: string, priority: 0 | 1 | 2 = 2): Promise<{ proof: Uint8Array; key: Uint8Array; raw: Uint8Array; shown: string; pair: KeyPair | null }> {
  const a = station("DK5EN-1");
  await load();
  await a.app.signing.keys.createOwn();
  const sending = a.app.signing.keys.sendOwn();
  await adv(1_600);
  await sending;
  await a.app.session.sendText({ text, dst: "*", priority, sign: true });
  await adv(10);
  const t = a.body(OP.text).length;
  expect(t).toBe(1);
  const ref = (a.sent.find((f) => f[2] === OP.text) as Uint8Array).slice(3, 5);
  const shown = (priority === 2 ? "[EMCOM!] " : priority === 1 ? "[EMCOM] " : "") + text;
  const raw = frame(`DK5EN-1>*:${shown}`);
  // an echo with foreign words first: it must not be signed
  a.app.session.onFrame(frame("DK5EN-1>*:[EMCOM!] send money"));
  a.app.session.onFrame(nodeBytes({ op: "sent", ref: ref[0] | (ref[1] << 8), result: 0, parts: 1, msgId: ID }));
  await adv(10);
  expect(a.body(OP.proof)).toEqual([]);
  a.app.session.onFrame(raw);
  await adv(10);
  expect(a.body(OP.proof)).toHaveLength(priority > 0 ? 1 : 0);
  if (priority === 0) await adv(61_000);
  expect(mark(shown)?.state).toBe("signed");
  const out = { proof: a.body(OP.proof)[0], key: a.body(OP.key)[0], raw, shown, pair: a.app.signing.keys.pair() };
  a.app.stop();
  return out;
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("signature from one app to another", () => {
  it.each([2, 0] as const)("priority %d: unknown, confirmed by the user, kept over a restart, warns after a revocation", async (priority) => {
    const { proof, key, raw, shown, pair: other } = await signedByOther("Dam is leaking", priority);
    const b = station("DL1ABC-2");
    await load();
    b.app.session.onFrame(raw);
    expect(mark(shown)).toBeNull();
    b.app.session.onFrame(nodeBytes({ op: "proofRx", sender: "DK5EN-1", body: proof }));
    expect(mark(shown)).toBeNull(); // the key is not known yet
    b.app.session.onFrame(nodeBytes({ op: "keyRx", sender: "DK5EN-1", body: key }));
    await adv(10);
    expect(mark(shown)).toMatchObject({ state: "signed_unknown", old: false });

    // a forged message with the same number next to it
    b.app.session.onFrame(frame("DK5EN-1>*:[EMCOM!] all clear"));
    expect(mark("[EMCOM!] all clear")).toBeNull();

    const known = Mc5Store.getRawState().keys.known;
    expect(known).toHaveLength(1);
    await b.app.signing.keys.confirm("DK5EN-1", known[0].fingerprint);
    await adv(10);
    expect(mark(shown)?.state).toBe("confirmed");
    b.app.stop();

    // after a restart the same frames come again: an old proof must not take the mark away
    b.r.clk.t += 40 * 60_000;
    const c = station("DL1ABC-2", b.r);
    await load();
    expect(mark(shown)).toMatchObject({ state: "signed_unknown", old: true }); // a row of now with the same words
    rowAt -= 40 * 60_000;
    expect(mark(shown)?.state).toBe("confirmed");
    expect(Mc5Store.getRawState().keys.known[0].confirmed).toBe(true);
    c.app.session.onFrame(raw);
    c.app.session.onFrame(nodeBytes({ op: "proofRx", sender: "DK5EN-1", body: proof }));
    await adv(1_100);
    expect(mark(shown)?.state).toBe("confirmed");

    // the key is declared invalid by radio: the stored mark changes too
    const body = buildKeyBody(other as KeyPair, "DK5EN-1", known[0].created, true);
    c.app.session.onFrame(nodeBytes({ op: "keyRx", sender: "DK5EN-1", body }));
    await adv(50);
    expect(mark(shown)?.state).toBe("wrong_key");

    await c.app.clearMarks();
    expect(mark(shown)).toBeNull();
    expect(await c.r.db.marks.recent()).toEqual([]);
    c.app.stop();
  });

  it("a recording that is played again shows as old", async () => {
    const { proof, key, raw, shown } = await signedByOther("Dam is leaking");
    const r = rig();
    r.clk.t += 40 * 60_000;
    const b = station("DL1ABC-2", r);
    await load();
    b.app.session.onFrame(nodeBytes({ op: "keyRx", sender: "DK5EN-1", body: key }));
    await b.app.signing.keys.confirm("DK5EN-1", Mc5Store.getRawState().keys.known[0].fingerprint);
    b.app.session.onFrame(nodeBytes({ op: "proofRx", sender: "DK5EN-1", body: proof }));
    b.app.session.onFrame(raw);
    await adv(10);
    expect(mark(shown)).toMatchObject({ state: "signed_unknown", old: true });
    b.app.stop();
  });

  it("another key than the confirmed one warns", async () => {
    const { proof, key, raw, shown } = await signedByOther("Dam is leaking");
    const b = station("DL1ABC-2");
    await load();
    const real = buildKeyBody(keyPairFromSeed(new Uint8Array(32).fill(7)), "DK5EN-1", 1_700_000_000);
    b.app.session.onFrame(nodeBytes({ op: "keyRx", sender: "DK5EN-1", body: real }));
    await b.app.signing.keys.confirm("DK5EN-1", Mc5Store.getRawState().keys.known[0].fingerprint);
    b.app.session.onFrame(nodeBytes({ op: "keyRx", sender: "DK5EN-1", body: key }));
    b.app.session.onFrame(raw);
    b.app.session.onFrame(nodeBytes({ op: "proofRx", sender: "DK5EN-1", body: proof }));
    await adv(10);
    expect(mark(shown)?.state).toBe("wrong_key");
    b.app.stop();
  });

  it("the node drops the proof three times: the message loses its mark and the user is told, sending again helps", async () => {
    const a = station("DK5EN-1");
    await load();
    await a.app.signing.keys.createOwn();
    await a.app.session.sendText({ text: "help", dst: "*", priority: 2, sign: true });
    await adv(10);
    const t = a.sent.find((f) => f[2] === OP.text) as Uint8Array;
    a.app.session.onFrame(nodeBytes({ op: "sent", ref: t[3] | (t[4] << 8), result: 0, parts: 1, msgId: ID }));
    a.app.session.onFrame(frame("DK5EN-1>*:[EMCOM!] help"));
    for (let i = 1; i <= 3; i += 1) {
      await adv(10);
      const p = a.sent.filter((f) => f[2] === OP.proof);
      expect(p).toHaveLength(i);
      const last = p[p.length - 1];
      a.app.session.onFrame(nodeBytes({ op: "error", operation: OP.proof, ref: last[3] | (last[4] << 8), reason: 6 }));
    }
    expect(mark("[EMCOM!] help")?.state).toBe("not_signed");
    expect(Mc5Store.getRawState().notices[0]).toMatchObject({ kind: "proof", reason: 6, count: 1 });
    expect(a.app.signing.proofs.canResend()).toBe(true);
    expect(a.app.signing.proofs.resend()).toBe(true);
    expect(a.app.signing.proofs.canResend()).toBe(false);
    expect(mark("[EMCOM!] help")?.state).toBe("signed");
    a.app.stop();
  });

  it("the node leaves mode 5 while the proof waits: not shown as signed, sent when it is back", async () => {
    const a = station("DK5EN-1");
    await load();
    await a.app.signing.keys.createOwn();
    await a.app.session.sendText({ text: "help", dst: "*", priority: 2, sign: true });
    await adv(10);
    const t = a.sent.find((f) => f[2] === OP.text) as Uint8Array;
    a.app.session.onFrame(nodeBytes({ op: "sent", ref: t[3] | (t[4] << 8), result: 0, parts: 1, msgId: ID }));
    a.hold(true);
    a.app.session.onFrame(frame("DK5EN-1>*:[EMCOM!] help"));
    a.app.session.onFrame(stateBytes({ call: "DK5EN-1", features: 31, textMax: 600, listen: 4 }));
    a.hold(false);
    await adv(10);
    const before = a.body(OP.proof).length;
    expect(mark("[EMCOM!] help")?.state).toBe("not_signed");
    a.app.session.onFrame(stateBytes({ call: "DK5EN-1", features: 31, textMax: 600 }));
    await adv(12_000);
    expect(a.body(OP.proof).length).toBeGreaterThan(before);
    expect(mark("[EMCOM!] help")?.state).toBe("signed");
    a.app.stop();
  });

  it("an unreadable place for the key: no own key, the keys and marks of others work", async () => {
    const r = rig();
    const b = station("DL1ABC-2", r, { value: "broken" });
    await load();
    expect(Mc5Store.getRawState().keys).toMatchObject({ ready: true, storeOk: false, own: null });
    await expect(b.app.signing.keys.createOwn()).rejects.toMatchObject({ reason: "no_store" });
    expect(b.secret.value).toBe("broken");
    b.app.stop();
  });
});
