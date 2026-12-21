import { describe, expect, it } from "vitest";
import {
    addObject, canUse, dropText, emcomAvailable, EMPTY_STATUS, initialMc5State, markOf, markSeen, MARKS_MAX, putMark, dropNotice, putNotice, putText, putTransfer,
    reasonText, removeObject, setObjects, setStatus, textsOf, tick, transfersOf, unseenOf, visibleObjects
} from "./Mc5Store";
import type { Mc5State } from "./Mc5Store";
import { Feature } from "../mc5/types";
import type { KeyInfo, ProofMark, StoredObject, TextEntry, TransferProgress } from "../mc5/types";

const prog = (over: Partial<TransferProgress> = {}): TransferProgress => ({
    direction: 1, xid: 1, peer: "DL1ABC-2", state: "in_progress", reason: 0, done: 1, total: 4, meta: null, ...over
});
const obj = (id: number, at: number, over: Partial<StoredObject> = {}): StoredObject => ({
    id, direction: 1, peer: "DL1ABC-2", ownCall: "DK5EN-1", kind: 1, format: 1, name: "a", size: 1, at, seen: false, state: "done", reason: 0, ...over
});
const text = (id: number): TextEntry => ({
    id, ref: 1, state: "waiting", reason: null, dst: "DL1ABC-2", text: "x", priority: 0, sign: false, at: 1, msgId: null
});

describe("Mc5Store updaters", () => {
    it("status: same content keeps the state", () => {
        const s = initialMc5State();
        expect(setStatus(s, { ...EMPTY_STATUS })).toBe(s);
        const s2 = setStatus(s, { ...EMPTY_STATUS, available: true, features: Feature.prio | Feature.image });
        expect(s2).not.toBe(s);
        expect(canUse(s2.status, Feature.image)).toBe(true);
        expect(canUse(s2.status, Feature.voice)).toBe(false);
        expect(emcomAvailable(s2.status)).toBe(true);
        expect(canUse({ ...s2.status, available: false }, Feature.image)).toBe(false);
    });
    it("transfer: identical progress keeps the state, objectId survives", () => {
        const s1 = putTransfer(initialMc5State(), prog(), 100);
        expect(putTransfer(s1, prog(), 200)).toBe(s1);
        const s2 = putTransfer(s1, prog({ state: "done", done: 4 }), 300, 7);
        const s3 = putTransfer(s2, prog({ state: "done", done: 4 }), 400);
        expect(s3).toBe(s2);
        expect(s3.transfers[0].objectId).toBe(7);
        expect(transfersOf(s3, "dl1abc-2")).toHaveLength(1);
        expect(putTransfer(s3, prog({ direction: 0 }), 5).transfers).toHaveLength(2);
    });
    it("transfer: a number used again does not show the object of the old transfer", () => {
        const s = putTransfer(initialMc5State(), prog({ state: "done" }), 100, 10);
        expect(putTransfer(s, prog({ peer: "OE1XYZ" }), 200).transfers[0]).toMatchObject({ objectId: null, endedAt: null });
        expect(putTransfer(s, prog({ peer: "OE1XYZ", state: "done" }), 200).transfers[0]).toMatchObject({ objectId: null, endedAt: 200 });
        expect(putTransfer(s, prog(), 200).transfers[0].objectId).toBeNull();
    });
    it("lastStored: only a new incoming object, not one that is known already", () => {
        const s = addObject(initialMc5State(), obj(1, 1));
        const t = addObject(addObject(s, obj(2, 2)), obj(1, 1, { seen: true }));
        expect(t.lastStored?.id).toBe(2);
        expect(addObject(t, obj(3, 3, { direction: 0 })).lastStored?.id).toBe(2);
    });
    it("tick: ended vanish after 10 minutes, at most 20 ended, running stay", () => {
        let s = putTransfer(initialMc5State(), prog({ xid: 99 }), 0);
        for (let i = 0; i < 25; i++) s = putTransfer(s, prog({ xid: i, state: "done" }), 1000 + i);
        const t = tick(s, 2000);
        expect(t.transfers.filter(x => x.endedAt !== null)).toHaveLength(20);
        expect(t.transfers.some(x => x.xid === 99)).toBe(true);
        expect(t.transfers.some(x => x.xid === 24)).toBe(true);
        expect(tick(t, 2000)).toBe(t);
        const late = tick(t, 1000 + 24 + 10 * 60 * 1000);
        expect(late.transfers.map(x => x.xid)).toEqual([99]);
    });
    it("texts: put, same, drop, textsOf", () => {
        const s1 = putText(initialMc5State(), text(1));
        expect(putText(s1, text(1))).toBe(s1);
        expect(putText(s1, { ...text(1), state: "sent" }).texts[0].state).toBe("sent");
        expect(textsOf(s1, "dl1abc-2")).toHaveLength(1);
        expect(dropText(s1, 5)).toBe(s1);
        expect(dropText(s1, 1).texts).toEqual([]);
    });
    it("objects: newest first, cap 500, lastStored, remove, markSeen", () => {
        const s0 = setObjects(initialMc5State(), Array.from({ length: 600 }, (_, i) => obj(i, i)));
        expect(s0.objects).toHaveLength(500);
        expect(s0.objects[0].id).toBe(599);
        expect(setObjects(s0, s0.objects)).toBe(s0);
        const s1 = addObject(s0, obj(1000, 5000));
        expect(s1.objects[0].id).toBe(1000);
        expect(s1.lastStored?.id).toBe(1000);
        expect(addObject(s1, obj(1000, 5000))).toBe(s1);
        expect(addObject(s1, obj(1001, 6000, { direction: 0 })).lastStored?.id).toBe(1000);
        expect(removeObject(s1, 4242)).toBe(s1);
        expect(removeObject(s1, 1000).objects).toHaveLength(499);
        expect(unseenOf(s1, "dl1abc-2")).toBe(500);
        expect(unseenOf(markSeen(s1, 999), "DL1ABC-2")).toBe(1); // the one after the last shown object
        const m = markSeen(s1, 1000);
        expect(unseenOf(m, "DL1ABC-2")).toBe(0);
        expect(markSeen(m, 1000)).toBe(m);
    });
    it("visibleObjects hides incoming of blocked, keeps own", () => {
        const o = [obj(1, 1), obj(2, 2, { direction: 0 })];
        expect(visibleObjects(o, c => c === "DL1ABC-2").map(x => x.id)).toEqual([2]);
    });
    it("reasonText", () => {
        for (let r = 0; r <= 12; r++) expect(reasonText(r)).not.toMatch(/^unknown/);
        expect(reasonText(77)).toBe("unknown (77)");
    });
});

describe("marks", () => {
    const A = "aa".repeat(32);
    const B = "bb".repeat(32);
    const m = (over: Partial<ProofMark> = {}): ProofMark => ({
        call: "DK5EN-1", msgId: 0x1002a, hashHex: "aa", state: "signed", old: false, keyHex: A, at: 1000, ...over
    });
    const key = (keyHex: string, over: Partial<KeyInfo> = {}): KeyInfo =>
        ({ call: "DK5EN-1", fingerprint: "", keyHex, created: 0, confirmed: false, revoked: false, ...over });
    const trust = (s: Mc5State, ...known: KeyInfo[]): Mc5State => ({ ...s, keys: { ...s.keys, ready: true, known } });
    const of = (s: Mc5State, hash = "aa", id = 0x1002a, at = 1000) => markOf(s, "dk5en-1", id, at, () => hash);

    it("belongs to the words, not to the number alone; a repeat (bits 10 and 11) finds it", () => {
        const s = putMark(initialMc5State(), m());
        expect(of(s)?.state).toBe("signed_unknown");
        expect(of(s, "bb")).toBeNull();
        expect(of(s, "aa", 0x1002a | 0x400)?.state).toBe("signed_unknown");
        const two = trust(putMark(s, m({ hashHex: "bb", keyHex: B })), key(A, { confirmed: true }));
        expect([of(two)?.state, of(two, "bb")?.state]).toEqual(["confirmed", "wrong_key"]);
    });
    it("the verdict follows the keys of now, for every stored mark", () => {
        const s = putMark(initialMc5State(), m());
        expect(of(trust(s, key(A, { confirmed: true })))?.state).toBe("confirmed");
        expect(of(trust(s, key(B, { confirmed: true })))?.state).toBe("wrong_key");
        expect(of(trust(s, key(A, { confirmed: true, revoked: true })))?.state).toBe("wrong_key");
        expect(of(trust(s, key(B, { confirmed: true, revoked: true })))?.state).toBe("signed_unknown");
    });
    it("a stranger cannot take a confirmation away, nor be shown as confirmed", () => {
        const s = trust(putMark(putMark(initialMc5State(), m({ keyHex: B })), m()), key(A, { confirmed: true }));
        expect(of(s)?.state).toBe("confirmed");
        expect(putMark(s, m({ old: true }))).toBe(s);
        expect(putMark(s, m())).toBe(s);
    });
    it("the same words played again much later are old, also those of this phone", () => {
        const s = trust(putMark(initialMc5State(), m()), key(A, { confirmed: true }));
        expect(of(s, "aa", 0x1002a, 1000 + 30 * 60_000)?.state).toBe("confirmed");
        expect(of(s, "aa", 0x1002a, 1001 + 30 * 60_000)).toMatchObject({ state: "signed_unknown", old: true });
        const own = putMark(initialMc5State(), m({ state: "signed_own", keyHex: "" }), true);
        expect(of(own)?.state).toBe("signed");
        expect(of(own, "aa", 0x1002a, 1001 + 30 * 60_000)).toMatchObject({ state: "signed_unknown", old: true });
        expect(of(putMark(own, m({ state: "not_signed", keyHex: "" }), true))?.state).toBe("not_signed");
    });
    it("works out no hash for a message without a mark, and keeps a limited number", () => {
        let s = initialMc5State();
        expect(markOf(s, "DK5EN-1", 1, 0, () => { throw new Error("hashed"); })).toBeNull();
        for (let i = 0; i <= MARKS_MAX; i++) s = putMark(s, m({ call: `X${i}` }));
        expect(Object.keys(s.marks)).toHaveLength(MARKS_MAX);
        expect(markOf(s, "X0", 0x1002a, 1000, () => "aa")).toBeNull();
    });
    it("notices: one kind and reason adds up, another one does not push it out", () => {
        const n = { kind: "proof" as const, reason: 6, count: 1 };
        let s = putNotice(putNotice(initialMc5State(), n), { kind: "key", reason: 12, count: 1 });
        const first = s.notices[0].id;
        s = putNotice(s, { ...n, count: 2 });
        expect(s.notices.map(x => [x.kind, x.count])).toEqual([["key", 1], ["proof", 3]]);
        expect(dropNotice(s, first)).toEqual(s); // the one that was closed has grown since: it stays
        expect(dropNotice(s, s.notices[1].id).notices).toHaveLength(1);
    });
});
