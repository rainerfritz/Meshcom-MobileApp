// AppLink transport: the node link over the LAN (WebSocket, firmware contract v1.1). One LanLink is one
// node the user connected to. It logs in, keeps the session alive, reconnects after a lost link and
// fetches the missed data frames with resume. The app sends the hello and parses the frames, as over BLE.
//
// Session ends:
//  - soft (onDown): the link is gone for now and the LanLink gets it back by itself (lost network, node
//    reboot, heartbeat timeout) or the app paused it (background). The app keeps its node state.
//  - final (onEnd): no more tries (user, wrong password, AppLink off, taken over, node not reachable at the
//    first connect, retries gave up). The app tears its node state down.

import {
  appLinkUrl, computeAuthMac, parseControl, closeAction, ResumeCounter, authMsg, hbMsg, resumeMsg,
  APPLINK_SUBPROTOCOL, APPLINK_HB_TIMEOUT_MS, APPLINK_LOGIN_TIMEOUT_MS, APPLINK_MAX_APP_FRAME, CloseAction, CtlBye,
} from "./AppLinkProtocol";
import { NodeTransport } from "../NodeTransport";

export type LanState = "idle" | "connecting" | "login" | "up" | "waiting" | "paused";

// why a LanLink ended for good
export type LanEndAction = CloseAction | "user" | "unreachable" | "gaveUp" | "nodeGone" | "badHost";

export interface LanEnd {
  action: LanEndAction;
  code?: number;
  bye?: CtlBye;
}

export interface LanNodeInfo { call?: string, fw?: string, hw?: string, caps?: string[], boot?: number, mtu?: number }

export interface LanLinkEvents {
  onState?: (s: LanState) => void;
  onNode?: (info: LanNodeInfo) => void;
  // session up after the login (and the resume request); first = first session of this LanLink
  onUp: (first: boolean) => void;
  // soft drop: the session is gone, the LanLink reconnects (or waits for resume() after pause())
  onDown: () => void;
  // final end, no more tries
  onEnd: (end: LanEnd) => void;
  onFrame: (frame: DataView) => void;
  onLog?: (line: string) => void;
  // a reconnect is scheduled: next try at `at` (ms epoch), `attempt` counts from 1; null: no try pending
  onRetry?: (at: number | null, attempt: number) => void;
}

// the subset of the browser WebSocket the link uses (tests inject a fake)
export interface WsLike {
  binaryType: string;
  readonly protocol: string;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number, reason: string, wasClean: boolean }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}
export type WsFactory = (url: string, protocol: string) => WsLike;

const defaultWsFactory: WsFactory = (url, protocol) => new WebSocket(url, protocol) as unknown as WsLike;

// reconnect delays after a lost link; the node's own "back" estimate from "bye" wins when it is longer
export const LAN_BACKOFF_S = [2, 5, 10, 15];
// give up when the node stays away this long (app in the foreground; the time starts again when the app comes back)
export const LAN_GIVE_UP_MS = 3 * 60 * 1000;
// a connect to a node that is off hangs in the TCP connect for minutes: count it as failed after this time
export const LAN_OPEN_TIMEOUT_MS = 8000;
// node gone on purpose: no reconnect (contract 3.3)
const FINAL_BYE = ["ota", "deepsleep", "off", "passwd"];

export class LanLink implements NodeTransport {
  readonly kind = "lan" as const;

  private ws: WsLike | null = null;
  private wantUp = false;
  private paused = false;
  private sessionUp = false;       // the current session got its "ok"
  private sessions = 0;            // sessions that got their "ok"
  private retry = 0;
  private downSince: number | null = null;
  private lastBye: CtlBye | null = null;
  private pendingSeq: number | null = null;
  private useResume = false;
  private loginTimer: ReturnType<typeof setTimeout> | null = null;
  private hbTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryNotBefore = 0;      // a scheduled reconnect must not start before (lockout, the node's "back" hint)
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private autoReconnect = true;
  readonly resume = new ResumeCounter();
  state: LanState = "idle";

  constructor(readonly id: string, private password: string, private ev: LanLinkEvents,
    private wsFactory: WsFactory = defaultWsFactory) {}

  get isUp(): boolean { return this.sessionUp; }

  // off: a lost link ends the LanLink ("reconnect") instead of trying again. Coming back from the background
  // still reconnects: the app closed that link itself.
  setAutoReconnect(on: boolean): void {
    this.autoReconnect = on;
    if (!on && this.wantUp && !this.paused && this.state === "waiting") {
      this.finish({ action: "reconnect" });
    }
  }
  get active(): boolean { return this.wantUp; }

  connect(): void {
    if (this.wantUp) return;
    this.wantUp = true;
    this.paused = false;
    this.retry = 0;
    this.downSince = null;
    this.open();
  }

  // the user ends the link: close 1000, final end "user"
  disconnect(): void {
    if (!this.wantUp) return;
    this.wantUp = false;
    this.paused = false;
    this.clearRetry();
    this.drop(1000, "user");
    this.setState("idle");
    this.ev.onEnd({ action: "user" });
  }

  // app to background: close the link cleanly, keep the will to be connected
  pause(): void {
    if (!this.wantUp || this.paused) return;
    this.paused = true;
    this.clearRetry();
    this.ev.onRetry?.(null, 0);
    const wasUp = this.sessionUp;
    this.drop(1000, "background");
    this.setState("paused");
    if (wasUp) this.ev.onDown();
  }

  // app back in the foreground: reconnect, resume fetches what was missed
  resumeLink(): void {
    if (!this.wantUp || !this.paused) return;
    this.paused = false;
    this.retry = 0;
    // a fresh give-up window from now on (the time in the background does not count)
    this.downSince = this.sessions > 0 ? Date.now() : null;
    this.open();
  }

  // the phone lost its network: the session cannot survive that, drop it now instead of after 45 s without heartbeat
  networkLost(): void {
    if (!this.wantUp || this.paused || !this.ws) return;
    this.log("network lost");
    const wasUp = this.drop(1000, "network lost");
    this.onClosed(1006, wasUp);
  }

  // the phone has a network again: a waiting reconnect starts now instead of at the end of its backoff
  // (not before a lockout or the node's "back" hint is over)
  networkBack(): void {
    if (!this.wantUp || this.paused || this.state !== "waiting") return;
    const now = Date.now();
    const at = Math.max(now, this.retryNotBefore);
    this.log("network back, next try " + (at > now ? "in " + Math.ceil((at - now) / 1000) + " s" : "now"));
    this.clearRetry();
    if (at <= now) {
      this.ev.onRetry?.(null, this.retry);
      this.open();
      return;
    }
    this.ev.onRetry?.(at, this.retry);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.wantUp && !this.paused) this.open();
    }, at - now);
  }

  send(frame: DataView): Promise<void> {
    if (!this.sessionUp || !this.ws) return Promise.reject(new Error("LAN link not up"));
    if (frame.byteLength > APPLINK_MAX_APP_FRAME) return Promise.reject(new Error("frame too long for AppLink: " + frame.byteLength));
    try {
      this.ws.send(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer);
    } catch (e) {
      return Promise.reject(e);
    }
    return Promise.resolve();
  }

  private log(s: string): void { this.ev.onLog?.(s); }

  private setState(s: LanState): void {
    this.state = s;
    this.ev.onState?.(s);
  }

  private open(): void {
    const url = appLinkUrl(this.id);
    if (!url) {
      this.finish({ action: "badHost" });
      return;
    }
    this.log("open " + url);
    this.setState("connecting");
    let ws: WsLike;
    try {
      ws = this.wsFactory(url, APPLINK_SUBPROTOCOL);
    } catch (e) {
      this.log("WebSocket failed: " + e);
      this.onClosed(1006, false);
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.pendingSeq = null;
    this.useResume = false;
    this.lastBye = null;

    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      if (ws !== this.ws) return;
      this.log("no connection within " + LAN_OPEN_TIMEOUT_MS / 1000 + " s");
      this.onClosed(1006, this.drop(1006, "open timeout"));
    }, LAN_OPEN_TIMEOUT_MS);

    ws.onopen = () => {
      if (ws !== this.ws) return;
      if (this.openTimer) clearTimeout(this.openTimer);
      this.openTimer = null;
      this.setState("login");
      // the node closes with 4408 after 10 s; this catches a node that does not even do that
      this.loginTimer = setTimeout(() => {
        this.log("login timeout");
        this.onClosed(4408, this.drop(4408, "login timeout"));
      }, APPLINK_LOGIN_TIMEOUT_MS + 2000);
      this.kickWatchdog();
    };
    ws.onerror = () => { /* the close event follows */ };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      this.log("closed " + e.code + (e.reason ? " " + e.reason : ""));
      this.onClosed(e.code, this.drop(e.code, ""));
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.kickWatchdog();
      if (typeof e.data === "string") void this.onText(ws, e.data);
      else if (e.data instanceof ArrayBuffer) this.onBinary(new DataView(e.data));
    };
  }

  // Close the socket without waiting for its close event: on a dead link close() can take half a minute
  // (seen on Android after a node power loss). Its handlers are detached first. Returns whether a session was up.
  private drop(code: number, reason: string): boolean {
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    const wasUp = this.sessionUp;
    this.sessionUp = false;
    if (wasUp && this.downSince === null) this.downSince = Date.now();
    if (!ws) return wasUp;
    ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
    // a close code from the node (1001, 1006 ...) must not be sent back: only 1000 and 3000-4999 are allowed
    const sendCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    try { ws.close(sendCode, reason); } catch { /* already closing */ }
    return wasUp;
  }

  private onClosed(code: number, wasUp: boolean): void {
    if (!this.wantUp || this.paused) return;

    const action = closeAction(code);
    const bye = this.lastBye;
    if (bye?.reason && FINAL_BYE.includes(bye.reason)) {
      this.finish({ action: "nodeGone", code, bye });
      return;
    }
    if (this.sessions === 0 && action === "lockedOut") {
      // locked out before the first login: the password is likely wrong, no retry with it
      this.finish({ action, code });
      return;
    }
    if ((action === "reconnect" || action === "lockedOut") && !this.autoReconnect) {
      this.finish({ action: "reconnect", code });
      return;
    }
    if (action === "reconnect" || action === "lockedOut") {
      if (this.sessions === 0) {
        // the first connect did not reach the node: wrong address or AppLink not running
        this.finish({ action: "unreachable", code });
        return;
      }
      if (this.downSince !== null && Date.now() - this.downSince > LAN_GIVE_UP_MS) {
        this.finish({ action: "gaveUp", code });
        return;
      }
      if (wasUp) this.ev.onDown();
      const minS = action === "lockedOut" ? 60 : (bye?.back ?? 0);
      this.scheduleReconnect(minS);
      return;
    }
    // password, disabled, takenOver, none (node closed 1000)
    this.finish({ action, code, bye: bye ?? undefined });
  }

  private finish(end: LanEnd): void {
    this.wantUp = false;
    this.clearRetry();
    this.ev.onRetry?.(null, 0);
    this.drop(1000, "end");
    this.setState("idle");
    this.log("end: " + end.action + (end.code !== undefined ? " (" + end.code + ")" : ""));
    this.ev.onEnd(end);
  }

  private async onText(ws: WsLike, text: string): Promise<void> {
    const m = parseControl(text);
    if (!m) return;
    if (m.t !== "hb" && m.t !== "sq") this.log("ctl " + text.slice(0, 160));
    switch (m.t) {
      case "chal": {
        this.ev.onNode?.({ call: m.call, fw: m.fw, hw: m.hw });
        let mac: string | null = null;
        try {
          mac = await computeAuthMac(this.password, m.nonce);
        } catch (e) {
          this.log("HMAC failed: " + e);
        }
        if (ws !== this.ws) return;
        if (mac === null) {
          this.drop(1000, "no password");
          this.finish({ action: "password" });
          return;
        }
        ws.send(authMsg(mac));
        break;
      }
      case "ok": {
        if (this.loginTimer) clearTimeout(this.loginTimer);
        this.loginTimer = null;
        this.retry = 0;
        this.downSince = null;
        this.sessionUp = true;
        this.sessions++;
        this.ev.onRetry?.(null, 0);
        this.ev.onNode?.({ caps: m.caps, boot: m.boot, mtu: m.mtu });
        this.resume.onOk(m.boot);
        this.useResume = !!m.caps?.includes("resume");
        // resume goes after "ok" and before the hello (the app sends the hello in onUp)
        if (this.useResume) ws.send(resumeMsg(this.resume.boot, this.resume.last));
        this.setState("up");
        this.ev.onUp(this.sessions === 1);
        break;
      }
      case "hb":
        ws.send(hbMsg());
        break;
      case "bye":
        this.lastBye = m;
        break;
      case "sq":
        this.pendingSeq = m.n;
        break;
      case "gap":
        this.log("frames " + m.from + ".." + m.to + " no longer on the node");
        this.resume.onGap(m.from, m.to);
        break;
      case "err":
        break;
    }
  }

  private onBinary(frame: DataView): void {
    const seq = this.pendingSeq;
    this.pendingSeq = null;
    if (seq !== null && this.useResume) {
      const r = this.resume.onSeq(seq);
      if (r === "dup") return;
      if (r === "hole") {
        // a frame was lost on the link without a gap notice: ask again from the last number without a hole
        this.log("hole before #" + seq + ", resume again from " + this.resume.last);
        this.ws?.send(resumeMsg(this.resume.boot, this.resume.last));
        return;
      }
    }
    this.ev.onFrame(frame);
  }

  // 45 s without any message from the node: the link is dead (no close frame on a network loss)
  private kickWatchdog(): void {
    if (this.hbTimer) clearTimeout(this.hbTimer);
    this.hbTimer = setTimeout(() => {
      this.log("heartbeat timeout");
      this.onClosed(4408, this.drop(4408, "heartbeat timeout"));
    }, APPLINK_HB_TIMEOUT_MS);
  }

  private scheduleReconnect(minS: number): void {
    const s = Math.max(LAN_BACKOFF_S[Math.min(this.retry, LAN_BACKOFF_S.length - 1)], minS);
    this.retry++;
    this.retryNotBefore = Date.now() + minS * 1000;
    this.log("reconnect in " + s + " s");
    this.setState("waiting");
    this.clearRetry();
    this.ev.onRetry?.(Date.now() + s * 1000, this.retry);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.wantUp && !this.paused) this.open();
    }, s * 1000);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private clearTimers(): void {
    if (this.loginTimer) clearTimeout(this.loginTimer);
    if (this.hbTimer) clearTimeout(this.hbTimer);
    if (this.openTimer) clearTimeout(this.openTimer);
    this.loginTimer = null;
    this.hbTimer = null;
    this.openTimer = null;
  }
}
