// Small rules the user interface of MeshCom 5 shares. Pure functions, no React.
import { Format, Kind } from "./types";
import type { StoredObject, TextEntry } from "./types";

/** Measured over a direct link at SF10: 25,000 bytes in 7 min 35 s, 2,880 bytes in 58 s. Every relay makes it longer. */
const BYTES_PER_S = 52;

/** "about 3 min" over a direct link. The caller adds that relays make it longer. */
export function durationText(bytes: number): string {
  const s = bytes / BYTES_PER_S;
  if (s < 50) return `about ${Math.max(5, Math.ceil(s / 10) * 10)} s`;
  return `about ${Math.max(1, Math.round(s / 60))} min`;
}

export function sizeText(bytes: number): string {
  return bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(1)} kB`;
}

const CALL_RE = /^(?=[A-Z0-9/]*[A-Z])(?=[A-Z0-9/]*\d)[A-Z0-9/]{3,9}(-\d{1,2})?$/;
const CALL_MAX_BYTES = 12;

/** Objects go to one station. Returns the callsign as it is sent, null for a group, "*", an empty field or anything else. */
export function objectPeer(input: string | null | undefined): string | null {
  const call = (input ?? "").trim().toUpperCase();
  return call.length <= CALL_MAX_BYTES && CALL_RE.test(call) ? call : null;
}

/** Destination of SEND_TEXT for a chat destination ("" is everybody). */
export const textDest = (chatDest: string): string => chatDest === "" ? "*" : chatDest;

/** The chat a text belongs to: "ALL", "DM" or the group number, as in activeChatFilter. */
export const channelOfText = (t: Pick<TextEntry, "dst">): string => t.dst === "*" ? "ALL" : /^\d+$/.test(t.dst) ? t.dst : "DM";

export const kindText = (kind: Kind): string => kind === Kind.image ? "Image" : kind === Kind.voice ? "Voice message" : "File";

const MIME: Record<number, string> = {
  [Format.jpeg]: "image/jpeg", [Format.webp]: "image/webp", [Format.avif]: "image/avif", [Format.png]: "image/png",
};
/** Only for an image whose bytes were checked with sniffImage(); everything else is shared as plain bytes. */
export const mimeOf = (o: Pick<StoredObject, "kind" | "format">): string =>
  (o.kind === Kind.image ? MIME[o.format] : undefined) ?? "application/octet-stream";
