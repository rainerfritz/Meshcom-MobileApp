import { Store } from "pullstate";
import { judgeAll, replaces } from "../mc5/judge";
import { NO_KEYS } from "../mc5/keyService";
import type { KeysView } from "../mc5/keyService";
import { maskId } from "../mc5/proof";
import type { SignNotice } from "../mc5/signing";
import { Feature, Reason } from "../mc5/types";
import type { Direction, Mc5Status, ProofMark, ShownMark, StoredObject, TextEntry, TransferProgress } from "../mc5/types";

// State of the MeshCom 5 functions for the user interface. All updaters are pure: (state, ...) => state, and they
// return the SAME state object when nothing changes (progress frames come several times a second).

export const ENDED_KEEP_MS = 10 * 60 * 1000;
export const ENDED_MAX = 20;
export const OBJECTS_MAX = 500;
export const MARKS_MAX = 2000;

export interface TransferRow extends TransferProgress {
    key: string; // `${direction}:${xid}`
    objectId: number | null;
    endedAt: number | null; // ms, set when the transfer reached an end state
}

export interface Mc5State {
    status: Mc5Status;
    transfers: TransferRow[];
    texts: TextEntry[];
    objects: StoredObject[]; // newest first, at most OBJECTS_MAX, no data
    lastStored: StoredObject | null; // newest incoming object, for the notification
    keys: KeysView;
    marks: Record<string, ProofMark[]>; // `${call}|${id}` -> the marks of the rows with this id (ids repeat)
    notices: (SignNotice & { id: number })[]; // what the user must know about the signature, oldest first
    noticeSeq: number;
    sign: boolean; // the switch "sign messages"
}

export const EMPTY_STATUS: Mc5Status = {
    available: false, listen: null, features: 0, blockLength: 0, textMax: 0, imageLimit: 0, voiceLimit: 0,
    fileLimit: 0, call: ""
};

export const initialMc5State = (): Mc5State => ({
    status: EMPTY_STATUS, transfers: [], texts: [], objects: [], lastStored: null,
    keys: NO_KEYS, marks: {}, notices: [], noticeSeq: 0, sign: false
});

const Mc5Store = new Store<Mc5State>(initialMc5State());
export default Mc5Store;

// apply a pure updater to the store; no replace when it returned the same object
export function updateMc5(fn: (s: Mc5State) => Mc5State): void {
    const cur = Mc5Store.getRawState();
    const next = fn(cur);
    if (next !== cur) Mc5Store.replace(next);
}

const same = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();
const shallowEqual = <T extends object>(a: T, b: T): boolean => {
    const ka = Object.keys(a) as (keyof T)[];
    return ka.length === Object.keys(b).length && ka.every(k => a[k] === b[k]);
};
const ended = (st: string): boolean =>
    st === "done" || st === "refused" || st === "cancelled" || st === "failed";

export const transferKey = (direction: Direction, xid: number): string => `${direction}:${xid}`;

// ---- updaters ----

export function setStatus(s: Mc5State, status: Mc5Status): Mc5State {
    return shallowEqual(s.status, status) ? s : { ...s, status };
}

export function putTransfer(s: Mc5State, p: TransferProgress, now: number, objectId: number | null = null): Mc5State {
    const key = transferKey(p.direction, p.xid);
    const old = s.transfers.find(t => t.key === key);
    const isEnd = ended(p.state);
    // the node uses a number again: a new transfer must not show the object of the old one
    const sameOne = old !== undefined && same(old.peer, p.peer) && (old.endedAt === null || isEnd);
    const row: TransferRow = {
        ...p, key, objectId: objectId ?? (sameOne ? old.objectId : null),
        endedAt: isEnd ? ((sameOne ? old.endedAt : null) ?? now) : null
    };
    if (old && shallowEqual(old, row)) return s;
    const rest = s.transfers.filter(t => t.key !== key);
    return { ...s, transfers: old ? s.transfers.map(t => (t.key === key ? row : t)) : [...rest, row] };
}

export function putText(s: Mc5State, t: TextEntry): Mc5State {
    const i = s.texts.findIndex(x => x.id === t.id);
    if (i < 0) return { ...s, texts: [...s.texts, t] };
    if (shallowEqual(s.texts[i], t)) return s;
    const texts = s.texts.slice();
    texts[i] = t;
    return { ...s, texts };
}

export function dropText(s: Mc5State, id: number): Mc5State {
    return s.texts.some(x => x.id === id) ? { ...s, texts: s.texts.filter(x => x.id !== id) } : s;
}

const newestFirst = (a: StoredObject, b: StoredObject): number => b.at - a.at || b.id - a.id;

export function setObjects(s: Mc5State, objects: StoredObject[]): Mc5State {
    const list = objects.slice().sort(newestFirst).slice(0, OBJECTS_MAX);
    if (list.length === s.objects.length && list.every((o, i) => shallowEqual(o, s.objects[i]))) return s;
    return { ...s, objects: list };
}

export function addObject(s: Mc5State, o: StoredObject): Mc5State {
    const old = s.objects.find(x => x.id === o.id);
    if (old && shallowEqual(old, o)) return s;
    const objects = [o, ...s.objects.filter(x => x.id !== o.id)].sort(newestFirst).slice(0, OBJECTS_MAX);
    return { ...s, objects, lastStored: !old && o.direction === 1 ? o : s.lastStored };
}

export function removeObject(s: Mc5State, id: number): Mc5State {
    return s.objects.some(x => x.id === id) ? { ...s, objects: s.objects.filter(x => x.id !== id) } : s;
}

// the app has one list of personal messages: opening it shows the objects of all peers
export function markSeen(s: Mc5State, upToId: number): Mc5State {
    const unseen = (o: StoredObject): boolean => !o.seen && o.id <= upToId;
    return s.objects.some(unseen) ? { ...s, objects: s.objects.map(o => (unseen(o) ? { ...o, seen: true } : o)) } : s;
}

// ---- signature ----

const markSlot = (call: string, msgId: number): string => `${call.toUpperCase()}|${maskId(msgId)}`;

// the same rule as in the database (judge.ts); force: the marks of this phone
export function putMark(s: Mc5State, m: ProofMark, force = false): Mc5State {
    const slot = markSlot(m.call, m.msgId);
    const have = s.marks[slot] ?? [];
    const old = have.find(x => x.hashHex === m.hashHex && x.keyHex === m.keyHex);
    if (old && !force && !replaces(m, old)) return s;
    const marks = { ...s.marks, [slot]: [...have.filter(x => x !== old), m] };
    const slots = Object.keys(marks);
    for (const k of slots.slice(0, Math.max(0, slots.length - MARKS_MAX))) delete marks[k];
    return { ...s, marks };
}

/** What one chat row shows; `hash` is called only when there is a mark for this id at all. */
export function markOf(s: Pick<Mc5State, "marks" | "keys">, call: string, msgId: number, rowAt: number, hash: () => string): ShownMark | null {
    const have = s.marks[markSlot(call, msgId)];
    if (!have) return null;
    const h = hash();
    return judgeAll(have.filter(x => x.hashHex === h), rowAt, s.keys.known);
}

export const setKeys = (s: Mc5State, keys: KeysView): Mc5State => ({ ...s, keys });
// one notice per kind and reason; messages without a signature are counted together until the user has seen it
export function putNotice(s: Mc5State, n: SignNotice): Mc5State {
    const same = s.notices.find(x => x.kind === n.kind && x.reason === n.reason);
    const id = s.notices.reduce((a, x) => Math.max(a, x.id), s.noticeSeq) + 1;
    const next = { ...n, count: n.count + (same?.count ?? 0), id };
    return { ...s, noticeSeq: id, notices: [...s.notices.filter(x => x !== same), next] };
}
export const dropNotice = (s: Mc5State, id: number): Mc5State => ({ ...s, notices: s.notices.filter(x => x.id !== id) });

// drop ended transfers older than ENDED_KEEP_MS, keep at most ENDED_MAX of the rest (the newest)
export function tick(s: Mc5State, now: number): Mc5State {
    const fresh = s.transfers.filter(t => t.endedAt === null || now - t.endedAt < ENDED_KEEP_MS);
    const ends = fresh.filter(t => t.endedAt !== null).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
    const drop = new Set(ends.slice(ENDED_MAX).map(t => t.key));
    const keep = drop.size ? fresh.filter(t => !drop.has(t.key)) : fresh;
    return keep.length === s.transfers.length ? s : { ...s, transfers: keep };
}

// ---- selectors ----

export const canUse = (status: Mc5Status, feature: number): boolean =>
    status.available && (status.features & feature) !== 0;

export const emcomAvailable = (status: Mc5Status): boolean => canUse(status, Feature.prio);

export const transfersOf = (s: Mc5State, peer: string): TransferRow[] => s.transfers.filter(t => same(t.peer, peer));
export const textsOf = (s: Mc5State, dst: string): TextEntry[] => s.texts.filter(t => same(t.dst, dst));
export const unseenOf = (s: Mc5State, peer: string): number =>
    s.objects.reduce((n, o) => (o.direction === 1 && !o.seen && same(o.peer, peer) ? n + 1 : n), 0);

// objects of blocked stations are hidden when incoming; own objects to them stay
export const visibleObjects = (objects: StoredObject[], isBlocked: (call: string) => boolean): StoredObject[] =>
    objects.filter(o => o.direction === 0 || !isBlocked(o.peer.toUpperCase()));

const REASONS: Record<number, string> = {
    [Reason.none]: "no reason", [Reason.noApp]: "no MeshCom 5 app at the other end", [Reason.busy]: "other side busy",
    [Reason.tooBig]: "too big", [Reason.blocked]: "blocked", [Reason.digestWrong]: "checksum wrong",
    [Reason.timeout]: "timeout", [Reason.stoppedByUser]: "stopped by user", [Reason.noWay]: "no route",
    [Reason.notMc5]: "the node does not listen for MeshCom 5", [Reason.badFrame]: "bad frame",
    [Reason.unknownTransfer]: "transfer not known", [Reason.tooOften]: "too often",
    [Reason.otherNode]: "another node is connected"
};
export const reasonText = (reason: number): string => REASONS[reason] ?? `unknown (${reason})`;

export const isRunning = (t: TransferRow): boolean => t.endedAt === null;
export const isDone = (t: TransferRow): boolean => t.state === "done";
