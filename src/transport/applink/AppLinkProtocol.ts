// AppLink: the BLE phone protocol over a WebSocket on the LAN (firmware contract v1.1,
// docs/applink-api-contract.md in the firmware repo). This file holds the transport-free parts:
// URL, login MAC, control messages, the reaction to close codes and the resume counter.
// Text messages carry control JSON, binary messages carry the same phone frames as BLE.

export const APPLINK_PORT = 8002;
export const APPLINK_PATH = "/applink";
export const APPLINK_SUBPROTOCOL = "meshcom-applink.1";
export const APPLINK_MAC_LABEL = "MCAPPLINK1";

// the node sends "hb" every 15 s; either side closes after 45 s without any message
export const APPLINK_HB_TIMEOUT_MS = 45000;
// the node closes with 4408 when the login does not come within 10 s of "chal"
export const APPLINK_LOGIN_TIMEOUT_MS = 10000;
// app to node: at most 300 bytes per binary message (MAX_MSG_LEN_PHONE), longer ones close the session
export const APPLINK_MAX_APP_FRAME = 300;

// "192.168.1.20", "192.168.1.20:8002", "dk5en-1.local" or "[fe80::1]" -> ws://<host>:<port>/applink
export const appLinkUrl = (host: string): string | null => {
  const h = host.trim();
  if (h === "" || /[\s/?#@]/.test(h)) return null;
  // a bare IPv6 address gets brackets, a host with its own port keeps it
  if (h.includes(":") && !h.startsWith("[") && (h.match(/:/g) || []).length > 1) {
    return "ws://[" + h + "]:" + APPLINK_PORT + APPLINK_PATH;
  }
  const hasPort = /:\d+$/.test(h);
  return "ws://" + h + (hasPort ? "" : ":" + APPLINK_PORT) + APPLINK_PATH;
};

const hexToBytes = (hex: string): Uint8Array | null => {
  if (!/^([0-9a-fA-F]{2})+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
};

const bytesToHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

// mac = HMAC-SHA256(key = node password, message = "MCAPPLINK1" + 16 raw nonce bytes), lower-case hex.
// The node strips trailing spaces from the password, so the app does the same. null = no usable input.
export const computeAuthMac = async (password: string, nonceHex: string): Promise<string | null> => {
  const key = password.replace(/ +$/, "");
  const nonce = hexToBytes(nonceHex);
  if (key === "" || nonce === null || nonce.length !== 16) return null;
  const label = new TextEncoder().encode(APPLINK_MAC_LABEL);
  const msg = new Uint8Array(label.length + nonce.length);
  msg.set(label, 0);
  msg.set(nonce, label.length);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("crypto.subtle is not available (no secure context?)");
  const k = await subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await subtle.sign("HMAC", k, msg)));
};

export interface CtlChal { t: "chal", v: number, nonce: string, call?: string, fw?: string, hw?: string }
export interface CtlOk { t: "ok", mtu?: number, caps?: string[], boot?: number }
export interface CtlErr { t: "err", code?: string }
export interface CtlHb { t: "hb" }
export interface CtlBye { t: "bye", reason?: string, back?: number, by?: string, ip?: string }
export interface CtlSq { t: "sq", n: number }
export interface CtlGap { t: "gap", from: number, to: number }
export type CtlMsg = CtlChal | CtlOk | CtlErr | CtlHb | CtlBye | CtlSq | CtlGap;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const optStr = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);

// One text message from the node -> a known control message, or null (bad JSON, unknown "t":
// ignored for forward compatibility). Unknown fields are dropped.
export const parseControl = (text: string): CtlMsg | null => {
  let o: unknown;
  try { o = JSON.parse(text); } catch { return null; }
  if (typeof o !== "object" || o === null) return null;
  const m = o as Record<string, unknown>;
  switch (m.t) {
    case "chal":
      if (!isNum(m.v) || typeof m.nonce !== "string") return null;
      return { t: "chal", v: m.v, nonce: m.nonce, call: optStr(m.call), fw: optStr(m.fw), hw: optStr(m.hw) };
    case "ok":
      return {
        t: "ok",
        mtu: isNum(m.mtu) ? m.mtu : undefined,
        caps: Array.isArray(m.caps) ? m.caps.filter((c): c is string => typeof c === "string") : undefined,
        boot: isNum(m.boot) ? m.boot : undefined,
      };
    case "err": return { t: "err", code: optStr(m.code) };
    case "hb": return { t: "hb" };
    case "bye":
      return { t: "bye", reason: optStr(m.reason), back: isNum(m.back) ? m.back : undefined, by: optStr(m.by), ip: optStr(m.ip) };
    case "sq": return isNum(m.n) ? { t: "sq", n: m.n } : null;
    case "gap": return isNum(m.from) && isNum(m.to) ? { t: "gap", from: m.from, to: m.to } : null;
    default: return null;
  }
};

export const authMsg = (mac: string): string => JSON.stringify({ t: "auth", mac });
export const hbMsg = (): string => JSON.stringify({ t: "hb" });
export const resumeMsg = (boot: number, last: number): string => JSON.stringify({ t: "resume", boot, last });

// What the app does after a close (contract section 7). Unknown codes (and 1006, the socket just
// died: network loss, no bye) count as a lost link and reconnect.
export type CloseAction = "none" | "reconnect" | "password" | "disabled" | "takenOver" | "lockedOut";

export const closeAction = (code: number): CloseAction => {
  switch (code) {
    case 1000: return "none";
    case 4401: return "password";
    case 4403: return "disabled";
    case 4409: return "takenOver";
    case 4429: return "lockedOut";
    default: return "reconnect";   // 1001, 1009, 4408, 1006 and anything new
  }
};

// Resume (cap "resume"): the node numbers its data frames from 1 per boot. The app keeps the boot id
// and the highest number it has received without a hole, and sends both after the next "ok".
export type SeqResult = "new" | "dup" | "hole";

export class ResumeCounter {
  boot = 0;
  last = 0;

  // "ok" of a new session: a different boot means the node rebooted and its numbers start over
  onOk(boot: number | undefined): void {
    const b = boot ?? 0;
    if (b !== this.boot) {
      this.boot = b;
      this.last = 0;
    }
  }

  // number announced by {"t":"sq"} in front of a data frame
  onSeq(n: number): SeqResult {
    if (n <= this.last) return "dup";
    if (n === this.last + 1) {
      this.last = n;
      return "new";
    }
    return "hole";   // a frame was lost on the link without a gap notice: send resume again
  }

  // frames the node no longer has: nothing to wait for below "to"
  onGap(_from: number, to: number): void {
    if (to > this.last) this.last = to;
  }
}

// The hello after "ok": the same 4-byte hello as over BLE (the PIN hash does not apply to AppLink)
export const helloFrame = (): DataView => new DataView(new Uint8Array([4, 0x10, 0x20, 0x30]).buffer);
