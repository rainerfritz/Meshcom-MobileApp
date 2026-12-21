import { describe, expect, it } from "vitest";
import { Kind } from "./types";
import type { TransferEffect } from "./types";
import { TransferError, cleanName } from "./transfer";
import { MemXids, beginOut, err, need, opOf, opsOf, rig, sample, sends, seq, states, txState, xidOf } from "./transferFake";

describe("start", () => {
  it("sends TX_START and shows waiting", async () => {
    const s = await beginOut();
    expect(opsOf(s.first)).toEqual([0x03]);
    expect(states(s.first)).toEqual(["waiting/0"]);
    expect(s.tr.active()).toHaveLength(1);
  });

  it("transfer number: 1 to 65535, not used in the last 10 minutes, also not before an app restart", async () => {
    const xids = new MemXids();
    const a = await beginOut({ random: seq([0]), xids });
    expect(a.xid).toBe(1);
    const b = await beginOut({ random: seq([0, 0.5]), xids }); // restart: same XidStore, 1 is taken
    expect(b.xid).toBe(1 + Math.floor(0.5 * 65535));
    const c = await beginOut({ random: seq([0.99999999]), xids });
    expect(c.xid).toBe(65535);
    const again = new MemXids();
    await again.add(1, 1_000_000 - 601_000); // the number is free again after 10 minutes
    expect((await beginOut({ random: seq([0]), xids: again })).xid).toBe(1);
  });

  it("refuses with a named reason", async () => {
    const s = await beginOut();
    const p = { dest: "DL1ABC", kind: Kind.file as Kind, format: 0, name: "a.bin", data: sample(10) };
    const reason = async (over: Partial<typeof p>): Promise<string> => {
      try {
        await s.tr.start({ ...p, ...over });
      } catch (e) {
        return e instanceof TransferError ? e.reason : "other";
      }
      return "none";
    };
    expect(await reason({})).toBe("busy");
    const f = await beginOut();
    await f.tr.cancel(0, f.xid);
    const r = async (over: Partial<typeof p>): Promise<string> => {
      try {
        await f.tr.start({ ...p, ...over });
        await f.tr.cancel(0, f.tr.active()[0].xid);
      } catch (e) {
        return e instanceof TransferError ? e.reason : "other";
      }
      return "none";
    };
    expect(await r({ data: new Uint8Array(0) })).toBe("empty");
    expect(await r({ data: sample(25_001) })).toBe("too_big");
    expect(await r({ kind: Kind.voice, data: sample(9_001) })).toBe("too_big");
    expect(await r({ data: sample(50 * 256) })).toBe("too_big"); // more than 255 blocks
    expect(await r({ dest: "*" })).toBe("bad_dest");
    expect(await r({ dest: "" })).toBe("bad_dest");
    expect(await r({ dest: "DL1ABC-123456" })).toBe("bad_dest");
    expect(await r({ name: "a/b" })).toBe("bad_name");
    expect(await r({ name: "x".repeat(41) })).toBe("bad_name");
    expect(await r({ name: "a\u0007" })).toBe("bad_name");
    expect(await r({})).toBe("none");
  });
});

describe("running transfer", () => {
  it("ERROR reason 10 on TX_DATA does not cancel; only TX_STATE ends a transfer", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 2));
    expect(await s.tr.onFrame(err(0x04, s.xid, 10))).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    expect(opsOf(await s.tr.onFrame(need(s.xid, 2, 1)))).toEqual([0x04]);
    expect(states(await s.tr.onFrame(txState(s.xid, 3, 0, 3)))).toEqual(["done/0"]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("other ERRORs for TX_START or TX_DATA end it and keep the reason number", async () => {
    const s = await beginOut();
    expect(states(await s.tr.onFrame(err(0x04, s.xid, 9)))).toEqual(["failed/9"]);
    const t = await beginOut();
    expect(states(await t.tr.onFrame(err(0x03, t.xid, 99)))).toEqual(["failed/99"]);
    const u = await beginOut();
    expect(await u.tr.onFrame(err(0x03, u.xid + 1, 3))).toEqual([]); // other transfer
    expect(await u.tr.onFrame(err(0x05, u.xid, 11))).toEqual([]); // the answer to a CANCEL does not end anything
    expect(u.tr.active()).toHaveLength(1);
  });

  it("TX_NEED may ask for any block, several, and again", async () => {
    const s = await beginOut();
    const blocks = (e: TransferEffect[]): number[] => sends(e).map((f) => f[5]);
    const e1 = await s.tr.onFrame(need(s.xid, 2, 1));
    expect(blocks(e1)).toEqual([2]);
    expect(sends(e1)[0].slice(6)).toEqual(s.data.slice(100, 120));
    const e2 = await s.tr.onFrame(need(s.xid, 0, 3));
    expect(blocks(e2)).toEqual([0, 1, 2]);
    expect(blocks(await s.tr.onFrame(need(s.xid, 1, 1)))).toEqual([1]);
    expect(blocks(await s.tr.onFrame(need(s.xid, 1, 200)))).toEqual([1, 2]);
    expect(sends(e2)[1].slice(6)).toEqual(s.data.slice(50, 100));
    expect(await s.tr.onFrame(need(s.xid, 9, 2))).toEqual([]);
  });

  it("TX_NEED for an object this app does not have gets CANCEL; TX_STATE for it is ignored", async () => {
    const s = await beginOut();
    const e = sends(await s.tr.onFrame(need(s.xid + 5, 0, 1)));
    expect(e.map(opOf)).toEqual([0x05]);
    expect([xidOf(e[0]), e[0][5]]).toEqual([s.xid + 5, 0]);
    expect(await s.tr.onFrame(txState(s.xid + 5, 5, 7))).toEqual([]);
    expect(await s.tr.onFrame(need(0, 0, 1))).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    const idle = rig();
    expect(opsOf(await idle.tr.onFrame(need(9, 0, 1)))).toEqual([0x05]);
  });

  it("unknown reason keeps its number, unknown state is ignored", async () => {
    const s = await beginOut();
    expect(await s.tr.onFrame(txState(s.xid, 9))).toEqual([]);
    expect(await s.tr.onFrame(txState(s.xid, 0))).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    const e = await s.tr.onFrame(txState(s.xid, 4, 200));
    expect(states(e)).toEqual(["refused/200"]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("cancel sends CANCEL direction 0 and shows cancelled by the user", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    const e = await s.tr.cancel(0, s.xid);
    expect([opsOf(e), sends(e)[0][5]]).toEqual([[0x05], 0]);
    expect(states(e)).toEqual(["cancelled/7"]);
    expect(await s.tr.cancel(0, s.xid)).toEqual([]);
  });
});

describe("cleanName", () => {
  it("cuts at 40 bytes on a character, removes controls, no slash or backslash", () => {
    expect(cleanName("é".repeat(30))).toBe("é".repeat(20));
    expect(cleanName("a" + "😀".repeat(10))).toBe("a" + "😀".repeat(9));
    expect(cleanName("x".repeat(41))).toBe("x".repeat(40));
    expect(cleanName("a/b\\c")).toBe("a_b_c");
    expect(cleanName("a\u0000b\u0007c\u009fd\n")).toBe("abcd");
    expect(cleanName("ok\ud800")).toBe("ok");
    expect(new TextEncoder().encode(cleanName("ä".repeat(100))).length).toBeLessThanOrEqual(40);
  });
});
