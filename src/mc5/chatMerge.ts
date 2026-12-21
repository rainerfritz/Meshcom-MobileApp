import type { MsgType } from "../utils/AppInterfaces";
import { shownName } from "./shareObject";
import { Kind } from "./types";
import type { StoredObject } from "./types";

// Merge of stored objects (image, voice, file) into the list of personal messages. The app has one such list ("DM") for
// all peers together, so the objects of all peers go into it. Never call it for a group, broadcast or "all" view.
// Time: MsgType.timestamp is the phone time in ms (the list sorts by it, the date panels use it); StoredObject.at is ms too.
// Callsigns: upper case and WITH the SSID, like the app does for messages (fromCall === ownCall).

export type ChatRow =
    | { kind: "msg"; key: string; at: number; msg: MsgType }
    | { kind: "object"; key: string; at: number; object: StoredObject };

const up = (c: string): string => c.toUpperCase();

export function mergeChat(
    msgs: MsgType[], objects: StoredObject[], blocked: (call: string) => boolean
): ChatRow[] {
    const seen = new Map<string, number>();
    const rows: ChatRow[] = msgs.map(msg => {
        // msgNr repeats, so the key also carries time and sender, plus a counter for exact repeats
        const base = `m:${msg.msgNr}:${msg.timestamp}:${msg.fromCall}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        return { kind: "msg", key: n ? `${base}:${n}` : base, at: msg.timestamp, msg };
    });
    // own objects stay for a blocked peer; the app does not split messages by own call, so neither do we
    const shown = objects.filter(o => o.direction === 0 || !blocked(up(o.peer)));
    if (shown.length === 0) return rows;

    const objs = shown.sort((a, b) => a.at - b.at || a.id - b.id);
    const out: ChatRow[] = [];
    let i = 0;
    for (const o of objs) {
        // messages up to and including the object time stay in front of it
        while (i < rows.length && rows[i].at <= o.at) out.push(rows[i++]);
        out.push({ kind: "object", key: `o:${o.id}`, at: o.at, object: o });
    }
    while (i < rows.length) out.push(rows[i++]);
    return out;
}

export const objectLine = (o: StoredObject): string =>
    o.kind === Kind.image ? "Image" : o.kind === Kind.voice ? "Voice message" : `File: ${shownName(o.name)}`;

// same shape as ChatPreviewStore.previews. updateChatPreviews skips own messages, so only incoming
// objects count. When the newest is an object, the "DM" preview becomes a synthetic MsgType.
export function mergePreviews(
    previews: Record<string, MsgType | null>, objects: StoredObject[], blocked: (call: string) => boolean
): Record<string, MsgType | null> {
    let best: StoredObject | null = null;
    for (const o of objects) {
        if (o.direction !== 1 || blocked(up(o.peer))) continue;
        if (!best || o.at > best.at) best = o;
    }
    const cur = previews["DM"];
    if (!best || (cur && cur.timestamp >= best.at)) return previews;
    const msg: MsgType = {
        timestamp: best.at, msgNr: 0, msgTime: "", fromCall: up(shownName(best.peer)), toCall: up(best.ownCall),
        msgTXT: objectLine(best), via: "", ack: 0, ackCall: "", isDM: 1, isGrpMsg: 0, grpNum: 0, notify: 0
    };
    return { ...previews, DM: msg };
}

// unseenCounts (ChatUnseenStore shape) with the unseen incoming objects added to "DM"
export function mergeUnseen(
    counts: Record<string, number>, objects: StoredObject[], blocked: (call: string) => boolean
): Record<string, number> {
    const n = objects.reduce((k, o) => (o.direction === 1 && !o.seen && !blocked(up(o.peer)) ? k + 1 : k), 0);
    return n === 0 ? counts : { ...counts, DM: (counts["DM"] ?? 0) + n };
}
