// What MeshCom 5 adds to the chat page: objects between the messages, their unseen marks and notification, texts that are
// not sent yet, and the actions on them. The page itself knows only this hook.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DatabaseService from '../../DBservices/DataBaseService';
import { mc5App } from '../../mc5/app';
import { mergeChat, mergePreviews, mergeUnseen, objectLine } from '../../mc5/chatMerge';
import type { ChatRow } from '../../mc5/chatMerge';
import { errorText } from '../../mc5/errorText';
import type { StartObjectParams } from '../../mc5/sessionTypes';
import { shareObject, shownName } from '../../mc5/shareObject';
import { stripEmcom } from '../../mc5/rawText';
import { rowHash } from '../../mc5/rowHash';
import { Feature } from '../../mc5/types';
import type { ShownMark, StoredObject, TextEntry } from '../../mc5/types';
import { channelOfText } from '../../mc5/uiRules';
import ChatSettingsStore from '../../store/ChatSettingsStore';
import Mc5Store, { canUse, markOf } from '../../store/Mc5Store';
import type { TransferRow } from '../../store/Mc5Store';
import type { MsgType } from '../../utils/AppInterfaces';

// the end of the direct messages is on the screen: their objects were seen too
export const markObjectsSeen = (channel: string): void => {
  if (channel === "DM") mc5App().markSeen().catch(() => undefined);
};

// a row of the chat does not change; its hash is worked out once
const rowHashes = new WeakMap<MsgType, string>();
const hashOfRow = (m: MsgType): string => {
  let h = rowHashes.get(m);
  if (h === undefined) {
    h = rowHash(m.toCall, m.msgTXT);
    rowHashes.set(m, h);
  }
  return h;
};

interface Options {
  msgArr: MsgType[];
  activeChatFilter: string | null;
  // the groups of the node, each has a chat
  groups: string[];
  // the end of this channel is on the screen right now
  isSeen: (channel: string) => boolean;
  notify: (title: string, body: string, sound: boolean) => void;
  // an object came in while the open chat is scrolled up
  onUnseenObject: (at: number) => void;
  onError: (header: string, text: string) => void;
}

export function useMc5Chat({ msgArr, activeChatFilter, groups, isSeen, notify, onUnseenObject, onError }: Options) {
  const { status, objects, transfers, texts, lastStored, marks, sign, keys } = Mc5Store.useState(s => s);
  // a blocked callsign: the lists are worked out again when the settings change
  const blockedCallsigns = ChatSettingsStore.useState(s => s.blockedCallsigns);
  const blocked = useCallback((call: string) => DatabaseService.isBlocked(call, "DM"), [blockedCallsigns]);

  const isDM = activeChatFilter === "DM";
  const rows: ChatRow[] = useMemo(() => mergeChat(msgArr, isDM ? objects : [], blocked), [msgArr, objects, isDM, blocked]);

  // running or failed incoming transfers: an object exists only after the last block
  const incoming = isDM ? transfers.filter(t => t.direction === 1 && t.state !== "done" && !blocked(t.peer.toUpperCase())) : [];
  const transferOf = (o: StoredObject): TransferRow | null => transfers.reduce<TransferRow | null>((last, t) => t.objectId === o.id ? t : last, null);
  // a text to a group the node does not follow has no chat of its own: it stands where it was written, in the direct messages
  const chatOf = (t: TextEntry): string => { const c = channelOfText(t); return c === "ALL" || groups.includes(c) ? c : "DM"; };
  const openTexts = texts.filter(t => t.state !== "sent" && chatOf(t) === activeChatFilter);

  // notification for a new object, as for a message. The ref: only a new object counts, not a new render
  const latest = useRef({ isSeen, notify, onUnseenObject, blocked });
  latest.current = { isSeen, notify, onUnseenObject, blocked };
  const notifiedId = useRef(lastStored?.id ?? 0);
  useEffect(() => {
    if (lastStored === null || lastStored.id === notifiedId.current) return;
    notifiedId.current = lastStored.id;
    const l = latest.current;
    if (l.blocked(lastStored.peer.toUpperCase())) return;
    const sound = ChatSettingsStore.getRawState().audioFlags["DM"] !== false;
    l.notify("New Message from " + shownName(lastStored.peer), shownName(objectLine(lastStored)), sound);
    if (l.isSeen("DM")) markObjectsSeen("DM");
    else l.onUnseenObject(lastStored.at);
  }, [lastStored]);

  const failed = (header: string) => (e: unknown) => onError(header, errorText(e));
  const load = useCallback((id: number) => mc5App().objectData(id), []);

  const sendObject = useCallback(async (p: StartObjectParams): Promise<void> => { await mc5App().session.startObject(p); }, []);
  const resendObject = async (o: StoredObject): Promise<void> => {
    try {
      const data = await load(o.id);
      if (data === null) { onError("Not sent", "The content is no longer on this phone."); return; }
      const { objectId } = await mc5App().session.startObject({ dest: o.peer, kind: o.kind, format: o.format, name: o.name, data });
      // the new one takes its place, if it was stored. A failure here must not look like one of the transfer
      if (objectId !== null) mc5App().removeObject(o.id).catch(() => undefined);
    } catch (e) { failed("Not sent")(e); }
  };
  const share = async (o: StoredObject): Promise<void> => {
    try {
      const data = await load(o.id);
      if (data !== null) await shareObject(o, data);
      else onError("Not shared", "The content is no longer on this phone.");
    } catch { onError("Not shared", "The phone could not share this."); }
  };

  const removeObject = (o: StoredObject) => { mc5App().removeObject(o.id).catch(failed("Not deleted")); };
  const cancel = (t: TransferRow) => { mc5App().session.cancelObject(t.direction, t.xid).catch(failed("Not stopped")); };
  // the same functions on every render, so a progress frame renders one bubble and not the whole list
  const now = useRef({ resendObject, share, removeObject, cancel });
  now.current = { resendObject, share, removeObject, cancel };
  const resending = useRef(new Set<number>());
  const [actions] = useState(() => ({
    // a second tap while the first one starts must not send it twice
    onResend: (o: StoredObject) => {
      if (resending.current.has(o.id)) return;
      resending.current.add(o.id);
      void now.current.resendObject(o).finally(() => { resending.current.delete(o.id); });
    },
    onShare: (o: StoredObject) => { void now.current.share(o); },
    onDelete: (o: StoredObject) => now.current.removeObject(o),
    onCancel: (t: TransferRow) => now.current.cancel(t),
  }));

  // "not signed" is worth a word only for a received EMCOM message, while the node can hear signatures
  const hears = canUse(status, Feature.proof);
  const hasKey = keys.own !== null && !keys.own.revoked;

  return {
    actions,
    canSign: hears, hasKey, sign: hears && hasKey && sign,
    markOf: (m: MsgType): ShownMark | null => markOf({ marks, keys }, m.fromCall, m.msgNr, m.timestamp, () => hashOfRow(m)),
    unsignedOf: (m: MsgType): boolean => hears && m.fromCall !== status.call && stripEmcom(m.msgTXT).priority > 0,
    status, rows, incoming, transferOf, openTexts, load, sendObject,
    mergePreviews: (p: Record<string, MsgType | null>) => mergePreviews(p, objects, blocked),
    mergeUnseen: (c: Record<string, number>) => mergeUnseen(c, objects, blocked),
    // time of the first unseen object, for the "New Messages" divider
    firstUnseen: () => Mc5Store.getRawState().objects.filter(o => o.direction === 1 && !o.seen && !blocked(o.peer.toUpperCase()))
      .reduce<number | null>((t, o) => (t === null || o.at < t ? o.at : t), null),
    retryText: (id: number) => { mc5App().session.retryText(id).catch(failed("Not sent")); },
    removeText: (id: number) => { mc5App().removeText(id).catch(failed("Not deleted")); },
  };
}
