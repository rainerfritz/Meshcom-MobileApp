import { describe, expect, it } from "vitest";
import type { MsgType } from "../utils/AppInterfaces";
import { mergeChat, mergePreviews, mergeUnseen } from "./chatMerge";
import type { StoredObject } from "./types";

const msg = (nr: number, ts: number, from = "DK5EN-1", to = "DL1ABC-2"): MsgType => ({
    timestamp: ts, msgNr: nr, msgTime: "", fromCall: from, toCall: to, msgTXT: "t", via: "", ack: 0, ackCall: "",
    isDM: 1, isGrpMsg: 0, grpNum: 0, notify: 0
});
const obj = (id: number, at: number, over: Partial<StoredObject> = {}): StoredObject => ({
    id, direction: 1, peer: "DL1ABC-2", ownCall: "DK5EN-1", kind: 1, format: 1, name: "a.jpg", size: 10, at, seen: false, state: "done", reason: 0, ...over
});
const none = (): boolean => false;

describe("mergeChat", () => {
    it("without objects returns the messages in unchanged order", () => {
        const m = [msg(2, 20), msg(1, 10)];
        expect(mergeChat(m, [], none).map(r => (r.kind === "msg" ? r.msg : null))).toEqual(m);
    });
    it("orders by time, messages first on equal time, objects of all peers", () => {
        const rows = mergeChat([msg(1, 10), msg(2, 30)], [obj(1, 30), obj(2, 20, { peer: "dl1abc-2" }), obj(3, 5, { peer: "DL1ABC" })],
            none);
        expect(rows.map(r => r.key)).toEqual(["o:3", "m:1:10:DK5EN-1", "o:2", "m:2:30:DK5EN-1", "o:1"]);
    });
    it("hides incoming of a blocked station in any case, keeps own and the other stations", () => {
        const b = (c: string): boolean => c === "DL1ABC-2";
        const rows = mergeChat([], [obj(1, 1, { peer: "dl1abc-2" }), obj(2, 2, { direction: 0 }), obj(3, 3, { peer: "DL1ABC" })], b);
        expect(rows.map(r => r.key)).toEqual(["o:2", "o:3"]);
    });
    it("keys are unique for equal messages", () => {
        const rows = mergeChat([msg(1, 5), msg(1, 5)], [obj(1, 5)], none);
        expect(new Set(rows.map(r => r.key)).size).toBe(3);
    });
    it("is fast for 2000 messages and 500 objects", () => {
        const m = Array.from({ length: 2000 }, (_, i) => msg(i, i * 10));
        const o = Array.from({ length: 500 }, (_, i) => obj(i, i * 40 + 3));
        const t = Date.now();
        const rows = mergeChat(m, o, none);
        expect(rows).toHaveLength(2500);
        expect(Date.now() - t).toBeLessThan(200);
        for (let i = 1; i < rows.length; i++) expect(rows[i].at).toBeGreaterThanOrEqual(rows[i - 1].at);
    });
});

describe("previews", () => {
    it("uses the newest object as DM preview", () => {
        const p = mergePreviews({ DM: msg(1, 10) }, [obj(1, 20, { kind: 3, name: "x.pdf" })], none);
        expect(p.DM?.msgTXT).toBe("File: x.pdf");
        expect(p.DM?.fromCall).toBe("DL1ABC-2");
    });
    it("keeps the same object when the message is newer or objects are own/blocked", () => {
        const base = { DM: msg(1, 30) };
        expect(mergePreviews(base, [obj(1, 30)], none)).toBe(base); // equal time: the message stays
        expect(mergePreviews(base, [obj(1, 40)], () => true)).toBe(base);
        expect(mergePreviews(base, [obj(1, 20)], none)).toBe(base);
        expect(mergePreviews({}, [obj(1, 20, { direction: 0 })], none)).toEqual({});
    });
    it("names voice and image", () => {
        expect(mergePreviews({}, [obj(1, 1, { kind: 2 })], none).DM?.msgTXT).toBe("Voice message");
        expect(mergePreviews({}, [obj(1, 1)], none).DM?.msgTXT).toBe("Image");
    });
    it("adds unseen", () => {
        const o = [obj(1, 1), obj(2, 2, { seen: true }), obj(3, 3, { peer: "XX1XX" })];
        expect(mergeUnseen({ DM: 2 }, o, none)).toEqual({ DM: 4 });
        expect(mergeUnseen({ DM: 2 }, o, (call) => call === "XX1XX")).toEqual({ DM: 3 });
        const c = { ALL: 1 };
        expect(mergeUnseen(c, [obj(1, 1, { seen: true })], none)).toBe(c);
    });
});
