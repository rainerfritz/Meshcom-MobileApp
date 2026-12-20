import type { MutableRefObject } from 'react';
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

// check if timestamps of two text messages have midnight in between to show date
// (lastMsgTime is updated as a side effect, the caller owns the ref)
export const checkMidnight = (msg: MsgType, lastMsgTime: MutableRefObject<number>) => {

  const day_msg = new Date(msg.timestamp);
  const day_last = new Date(lastMsgTime.current);

  if(day_msg.getDate() !== day_last.getDate()){
    lastMsgTime.current = msg.timestamp;
    return true;
  } else {
    return false;
  }
}

// return the date panel
export const getLocalDate = (msg: MsgType): string => {
  const localDateString: string = new Date(msg.timestamp).toLocaleDateString();
  return localDateString;
}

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
