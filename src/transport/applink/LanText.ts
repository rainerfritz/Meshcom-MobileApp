import { LanEnd, LanState, LAN_GIVE_UP_MS } from "./LanLink";

// status line of the LAN card
export const lanStateText = (s: LanState): string => {
  switch (s) {
    case "idle": return "Not connected";
    case "connecting": return "Connecting...";
    case "login": return "Logging in...";
    case "up": return "Connected over LAN";
    case "waiting": return "Connection lost, trying again...";
    case "paused": return "Paused while the app is in the background";
  }
};

// why the LAN link ended, for the user. null: nothing to tell (the user disconnected)
export const lanEndText = (end: LanEnd | null): string | null => {
  if (!end) return null;
  switch (end.action) {
    case "user": return null;
    case "password": return "Wrong password. Use the node password (--passwd).";
    case "disabled": return "AppLink is off on the node or the node has no password. Turn it on with --applink on.";
    case "takenOver":
      if (end.bye?.by === "ble") return "Another phone took the node over Bluetooth.";
      if (end.bye?.by === "lan") return "Another device took the node over LAN" + (end.bye.ip ? " (" + end.bye.ip + ")." : ".");
      return "Another device took the node.";
    case "lockedOut": return "Too many wrong passwords. The node accepts a new try in 60 s.";
    case "unreachable": return "Node not reachable. Check the address, that AppLink is on and that the phone is in the same network.";
    case "gaveUp": return "The node did not come back for 3 minutes.";
    case "badHost": return "Invalid address.";
    case "nodeGone":
      switch (end.bye?.reason) {
        case "ota": return "The node restarts into the firmware updater.";
        case "deepsleep": return "The node went to deep sleep.";
        case "off": return "AppLink was switched off on the node.";
        case "passwd": return "The node password was cleared, AppLink is off.";
        default: return "The node ended the connection.";
      }
    case "none": return "The node closed the connection.";
    case "reconnect": return "Connection lost.";
  }
};

// banner text while the LAN link reconnects: when the next try comes, or that one runs right now
export const lanRetryText = (label: string, nextTryAt: number | null, attempt: number, now: number): string => {
  const who = "Connection to " + (label || "the node") + " lost. ";
  const tail = " The app stops after " + Math.round(LAN_GIVE_UP_MS / 60000) + " minutes without the node.";
  if (nextTryAt === null || nextTryAt <= now) return who + "Trying to connect..." + tail;
  const s = Math.ceil((nextTryAt - now) / 1000);
  return who + "Next try (" + (attempt) + ") in " + s + " s." + tail;
};

// short label for a found node whose TXT "al" says no login is possible (shown in place of the hardware)
export const alBadgeText = (al: string): string => {
  switch (al) {
    case "off": return "AppLink off";
    case "nopw": return "No password";
    case "down": return "Not ready";
    default: return "AppLink " + al;
  }
};

// why a found node takes no login, and how to change that; who = callsign or address
export const alHintText = (al: string, who: string): string => {
  const n = who || "The node";
  const viaBle = " Connect it over Bluetooth and tap \"Use over LAN\" on the Connect page";
  switch (al) {
    case "off": return n + " has AppLink off." + viaBle + ", or turn it on with --applink on.";
    case "nopw": return n + " has AppLink on but no node password." + viaBle + ", or set one with --passwd.";
    case "down": return n + " has AppLink on but takes no connection right now. Restart the node and search again.";
    default: return n + " reports the AppLink state \"" + al + "\", which this app does not know. Update the app.";
  }
};
