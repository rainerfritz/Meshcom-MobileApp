// Filters for incoming text frames before they are stored and notified.

import type { InfoData } from "./AppInterfaces";

type NodeGroups = Pick<InfoData, "GCB0" | "GCB1" | "GCB2" | "GCB3" | "GCB4" | "GCB5">;

// Callsign a node reports while it is not configured yet
const UNSET_CALLSIGN = "XX0XXX-00";

const normCall = (call: string) => call.trim().toUpperCase();

/**
 * True for a direct message (not a group) that is neither from nor to the connected node.
 *
 * Over LoRa the firmware only passes DMs addressed to the node to the phone. A gateway however
 * also hands every server frame it relays down to LoRa to the phone unfiltered
 * (udp_functions.cpp / nrf_eth.cpp relay branch), including DMs and :ackNNN between third
 * parties. Those must not show up in the DM chat or raise a notification.
 *
 * Fail-open: with no known own callsign (info JSON not received yet, node unconfigured)
 * nothing is filtered.
 */
export function isForeignDm(fromCall: string, toCall: string, ownCall: string, isDM: number, isGrpMsg: number): boolean {
  if (isDM !== 1 || isGrpMsg !== 0) return false;

  const own = normCall(ownCall);
  if (own === "" || own === UNSET_CALLSIGN) return false;

  return normCall(fromCall) !== own && normCall(toCall) !== own;
}

/**
 * True if the group is one of the groups set on the connected node (--setgrc).
 *
 * A node with at least one group set only passes its own groups to the phone. With no group set at
 * all the firmware passes every group (CheckOwnGroup() in aprs_functions.cpp), gateway or not. Those
 * messages are stored, but the chat page does not list the group, so they must not raise a notification.
 */
export function isSubscribedGroup(grpNum: number, info: NodeGroups): boolean {
  if (!(grpNum > 0)) return false; // 0 marks an empty group slot
  return [info.GCB0, info.GCB1, info.GCB2, info.GCB3, info.GCB4, info.GCB5].some(g => Number(g) === grpNum);
}

/**
 * True for the text acknowledgement ("<our call padded to 9>:ackNNN") of an own DM.
 *
 * Over LoRa the firmware consumes it and only sends the 0x41 ack frame to the phone. When it comes
 * from the server, a gateway sends the 0x41 frame and then the text as well (udp_frame.cpp), which
 * must not show up in the DM chat. The ack state itself is not affected, it comes with the 0x41 frame.
 *
 * Same grammar as ackTextParse() in the firmware (ack_text.h), but the call must be our own, so a
 * chat text that only mentions ":ack" is kept. ":rejNNN" is kept too: the 0x41 frame does not tell
 * a reject from an ack, the text is the only hint.
 */
export function isOwnAckText(text: string, fromCall: string, ownCall: string, isDM: number, isGrpMsg: number): boolean {
  if (isDM !== 1 || isGrpMsg !== 0) return false;

  const own = normCall(ownCall);
  if (own === "" || own === UNSET_CALLSIGN || normCall(fromCall) === own) return false;

  const match = /^:?([^:]{1,9}):ack\d+(.*)$/s.exec(text);
  if (match === null) return false;
  const [, callField, rest] = match;
  if (normCall(callField) !== own.slice(0, 9)) return false;

  // behind a padded call field anything may follow, otherwise only blanks or a "{NNN"
  return callField.length === 9 || /^\s*(\{|$)/.test(rest);
}
