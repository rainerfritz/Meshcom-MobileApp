import type { Priority } from '../../mc5/types';
import type { MsgType } from '../../utils/AppInterfaces';
import type { TextFilter } from '../../DBservices/DataBaseService';

export const MAX_CHAR_TEXTINPUT = 150;
export const MAX_CHAR_CALLSIGN = 11;
export const MIN_CHAR_CALLSIGN = 1;

// human-readable label for a channel key, used in titles and the filter modal
export const getChannelLabel = (channel: string): string => {
  if (channel === "ALL") return "To All Channel";
  if (channel === "DM") return "Direct Messages";
  return "Group " + channel;
}

// whether a channel (or global) currently has any blocked callsigns or text filters, to color the funnel icon
export const hasActiveFilter = (
  channel: string,
  blockedCallsigns: Record<string, string[]>,
  textFilters: Record<string, TextFilter[]>
): boolean => {
  const globalBlocked = blockedCallsigns["GLOBAL"] || [];
  const chBlocked = blockedCallsigns[channel] || [];
  const globalText = textFilters["GLOBAL"] || [];
  const chText = textFilters[channel] || [];
  return globalBlocked.length > 0 || chBlocked.length > 0 || globalText.length > 0 || chText.length > 0;
}

// whether two times are on the same local day; a date panel stands where they are not
export const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

// text of the date panel
export const getLocalDate = (at: number): string => new Date(at).toLocaleDateString();

// switch message type - own vs. received (all channel types look the same when received)
export const msgType = (msg_: MsgType, ownCall: string) => {
  return msg_.fromCall === ownCall ? "own-message" : "received-message";
}

// channel key ("ALL" | "DM" | group number) a notified message belongs to
export const notifyChannel = (isDM: number, isGrpMsg: number, grpNum: number): string => {
  let msgType = "ALL";

  if (isDM === 0 && isGrpMsg === 0) {
    msgType = "ALL";
  }
  else if (isDM === 1 && isGrpMsg === 0) {
    msgType = "DM";
  }
  else if (isGrpMsg === 1 && isDM === 1) {
    msgType = grpNum.toString();
  }
  return msgType;
}

// what keeps a text from being sent, as header and words for the alert; null: send it
export const sendProblem = (p: {
  text: string; dest: string; toField: boolean; priority: Priority; emcomAvailable: boolean;
}): [string, string] | null => {
  const command = p.text.startsWith("--");
  // a direct message without a callsign would go to all stations
  if (p.toField && p.dest === "" && !command)
    return ["No callsign", 'Enter the callsign this message goes to. Use the chat "To All Channel" to write to everybody.'];
  if (p.priority > 0 && command) return ["Not sent as EMCOM", "Commands for the node cannot be sent as EMCOM."];
  // the node has left MeshCom 5 while the message was written: never send it as a normal one without asking
  if (p.priority > 0 && !p.emcomAvailable)
    return ["Not sent as EMCOM", "The node does not listen for MeshCom 5 at the moment. Switch back to a normal message to send it anyway."];
  return null;
}
