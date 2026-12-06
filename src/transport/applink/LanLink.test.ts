import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LanLink, LanLinkEvents, WsLike, LanEnd } from "./LanLink";

class FakeWs implements WsLike {
  binaryType = "blob";
  protocol = "meshcom-applink.1";
  onopen: WsLike["onopen"] = null;
  onclose: WsLike["onclose"] = null;
  onerror: WsLike["onerror"] = null;
  onmessage: WsLike["onmessage"] = null;
  sent: (string | ArrayBuffer)[] = [];
  closed: number | null = null;
  constructor(readonly url: string) {}
  send(d: string | ArrayBuffer) { this.sent.push(d); }
  close(code?: number) { this.closed = code ?? 1000; }
  // node side
  open() { this.onopen?.({}); }
  text(o: object) { this.onmessage?.({ data: JSON.stringify(o) }); }
  bin(bytes: number[]) { this.onmessage?.({ data: new Uint8Array(bytes).buffer }); }
  nodeClose(code: number) { this.onclose?.({ code, reason: "", wasClean: code !== 1006 }); }
  sentTexts() { return this.sent.filter((x): x is string => typeof x === "string").map((x) => JSON.parse(x)); }
}

const NONCE = "000102030405060708090a0b0c0d0e0f";

const setup = () => {
  const sockets: FakeWs[] = [];
  const ev = {
    onUp: vi.fn(), onDown: vi.fn(), onEnd: vi.fn<(e: LanEnd) => void>(), onFrame: vi.fn<(f: DataView) => void>(),
  } satisfies LanLinkEvents;
  const link = new LanLink("10.0.0.32", "secret", ev, (url) => {
    const ws = new FakeWs(url);
    sockets.push(ws);
    return ws;
  });
  const last = () => sockets[sockets.length - 1];
  // node accepts the login of the newest socket
  const login = async (boot = 7, caps = ["bye", "status", "resume"]) => {
    const ws = last();
    ws.open();
    ws.text({ t: "chal", v: 2, nonce: NONCE, call: "OE1KFR-7", fw: "4.40a", hw: "HELTEC_V3" });
    await vi.waitFor(() => expect(ws.sentTexts().some((m) => m.t === "auth")).toBe(true));
    ws.text({ t: "ok", mtu: 257, caps, boot });
  };
  return { link, ev, sockets, last, login };
};

describe("LanLink", () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it("logs in, asks for resume, reports up and passes frames", async () => {
    const { link, ev, last, login } = setup();
    link.connect();
    expect(last().url).toBe("ws://10.0.0.32:8002/applink");
    await login();
    const auth = last().sentTexts().find((m) => m.t === "auth");
    expect(auth.mac).toBe("d9682ef87ae8fab2245f1e213ad150c0c66f4d4eeae96883339c22f3f1e9a4c0");
    expect(last().sentTexts().find((m) => m.t === "resume")).toEqual({ t: "resume", boot: 7, last: 0 });
    expect(ev.onUp).toHaveBeenCalledWith(true);
    expect(link.isUp).toBe(true);

    last().text({ t: "sq", n: 1 });
    last().bin([0x40, 1, 2]);
    last().bin([0x44, 0x7b]);       // untagged config frame
    last().text({ t: "sq", n: 1 }); // duplicate
    last().bin([0x40, 1, 2]);
    expect(ev.onFrame).toHaveBeenCalledTimes(2);
    expect(link.resume.last).toBe(1);
  });

  it("answers heartbeats and sends frames only while up", async () => {
    const { link, last, login } = setup();
    const f = new DataView(new Uint8Array([4, 0x10, 0x20, 0x30]).buffer);
    link.connect();
    await expect(link.send(f)).rejects.toThrow("not up");
    await login();
    last().text({ t: "hb" });
    expect(last().sentTexts().filter((m) => m.t === "hb").length).toBe(1);
    await link.send(f);
    expect(last().sent.some((x) => x instanceof ArrayBuffer && new Uint8Array(x)[1] === 0x10)).toBe(true);
    await expect(link.send(new DataView(new ArrayBuffer(301)))).rejects.toThrow("too long");
  });

  it("asks again on a hole in the numbers", async () => {
    const { link, ev, last, login } = setup();
    link.connect();
    await login();
    last().text({ t: "sq", n: 1 });
    last().bin([0x40]);
    last().text({ t: "sq", n: 3 });
    last().bin([0x40]);
    expect(ev.onFrame).toHaveBeenCalledTimes(1);
    expect(last().sentTexts().filter((m) => m.t === "resume").pop()).toEqual({ t: "resume", boot: 7, last: 1 });
  });

  it("reconnects after a lost link with resume of the same boot", async () => {
    const { link, ev, sockets, last, login } = setup();
    link.connect();
    await login();
    last().text({ t: "sq", n: 5 });
    last().bin([0x40]);   // hole from 0 -> resume sent, frame dropped
    last().text({ t: "gap", from: 1, to: 4 });
    last().text({ t: "sq", n: 5 });
    last().bin([0x40]);
    expect(link.resume.last).toBe(5);
    last().nodeClose(1006);
    expect(ev.onDown).toHaveBeenCalledTimes(1);
    expect(link.state).toBe("waiting");
    await vi.advanceTimersByTimeAsync(2000);
    expect(sockets.length).toBe(2);
    await login(7);
    expect(last().sentTexts().find((m) => m.t === "resume")).toEqual({ t: "resume", boot: 7, last: 5 });
    expect(ev.onUp).toHaveBeenLastCalledWith(false);
  });

  it("waits for the node's back hint after a reboot bye and starts the numbers over", async () => {
    const { link, sockets, last, login } = setup();
    link.connect();
    await login(7);
    last().text({ t: "sq", n: 1 });
    last().bin([0x40]);
    last().text({ t: "bye", reason: "reboot", back: 15 });
    last().nodeClose(1001);
    await vi.advanceTimersByTimeAsync(14000);
    expect(sockets.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets.length).toBe(2);
    await login(8);
    expect(last().sentTexts().find((m) => m.t === "resume")).toEqual({ t: "resume", boot: 8, last: 0 });
  });

  it("drops a dead link after 45 s without waiting for its close event", async () => {
    const { link, ev, sockets, login } = setup();
    link.connect();
    await login();
    await vi.advanceTimersByTimeAsync(45000);
    expect(sockets[0].closed).toBe(4408);
    expect(ev.onDown).toHaveBeenCalledTimes(1);
    expect(link.state).toBe("waiting");
  });

  it("ends for good on wrong password, takeover and a node going to sleep", async () => {
    for (const [code, bye, action] of [
      [4401, null, "password"], [4409, { t: "bye", reason: "takeover", by: "ble" }, "takenOver"],
      [1001, { t: "bye", reason: "deepsleep" }, "nodeGone"], [4403, null, "disabled"],
    ] as const) {
      const { link, ev, last, login } = setup();
      link.connect();
      await login();
      if (bye) last().text(bye);
      last().nodeClose(code);
      expect(ev.onEnd).toHaveBeenCalledTimes(1);
      expect(ev.onEnd.mock.calls[0][0].action).toBe(action);
      expect(ev.onDown).not.toHaveBeenCalled();
      expect(link.active).toBe(false);
    }
  });

  it("does not retry when the first connect fails", async () => {
    const { link, ev, sockets, last } = setup();
    link.connect();
    last().nodeClose(1006);
    expect(ev.onEnd.mock.calls[0][0].action).toBe("unreachable");
    await vi.advanceTimersByTimeAsync(60000);
    expect(sockets.length).toBe(1);
  });

  it("a wrong password at the first connect ends without retry, also when locked out", async () => {
    const { link, ev, last } = setup();
    link.connect();
    last().open();
    last().text({ t: "chal", v: 2, nonce: NONCE });
    last().nodeClose(4429);
    expect(ev.onEnd.mock.calls[0][0].action).toBe("lockedOut");
  });

  it("gives up after the node stayed away too long", async () => {
    const { link, ev, last, login } = setup();
    link.connect();
    await login();
    last().nodeClose(1006);
    for (let i = 0; i < 12 && !ev.onEnd.mock.calls.length; i++) {
      await vi.advanceTimersByTimeAsync(30000);
      last().nodeClose(1006);
    }
    expect(ev.onEnd.mock.calls[0][0].action).toBe("gaveUp");
  });

  it("backs off 2, 5, 10, then every 15 s and reports the next try", async () => {
    const { link, last, login } = setup();
    const retries: (number | null)[] = [];
    link["ev"].onRetry = (at) => retries.push(at === null ? null : Math.round((at - Date.now()) / 1000));
    link.connect();
    await login();
    last().nodeClose(1006);
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(15000);
      last().nodeClose(1006);
    }
    expect(retries.slice(1, 6)).toEqual([2, 5, 10, 15, 15]);
    expect(retries[0]).toBeNull();   // the "ok" of the first login: no try pending
  });

  it("counts a connect that hangs (node off) as failed after 8 s", async () => {
    const { link, sockets, last, login } = setup();
    link.connect();
    await login();
    last().nodeClose(1006);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sockets.length).toBe(2);   // this connect never opens
    await vi.advanceTimersByTimeAsync(8000);
    expect(sockets[1].closed).toBe(1000);
    expect(link.state).toBe("waiting");
  });

  it("gives up against a node that stays off, also after the app was in the background", async () => {
    const { link, ev, login } = setup();
    link.connect();
    await login();
    link.pause();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    link.resumeLink();
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000 + 30000);
    expect(ev.onEnd.mock.calls[0][0].action).toBe("gaveUp");
  });

  it("with auto reconnect off a lost link ends, the background still reconnects", async () => {
    const { link, ev, sockets, last, login } = setup();
    link.setAutoReconnect(false);
    link.connect();
    await login();
    link.pause();
    link.resumeLink();
    expect(sockets.length).toBe(2);
    await login();
    last().nodeClose(1006);
    expect(ev.onEnd.mock.calls[0][0].action).toBe("reconnect");
  });

  it("switching auto reconnect off while waiting ends the link", async () => {
    const { link, ev, last, login } = setup();
    link.connect();
    await login();
    last().nodeClose(1006);
    expect(link.state).toBe("waiting");
    link.setAutoReconnect(false);
    expect(ev.onEnd.mock.calls[0][0].action).toBe("reconnect");
  });

  it("network lost drops the session at once, network back tries at once", async () => {
    const { link, ev, sockets, login } = setup();
    link.connect();
    await login();
    link.networkLost();
    expect(sockets[0].closed).toBe(1000);
    expect(ev.onDown).toHaveBeenCalledTimes(1);
    expect(link.state).toBe("waiting");
    expect(sockets.length).toBe(1);
    link.networkBack();
    expect(sockets.length).toBe(2);
    await login();
    expect(ev.onUp).toHaveBeenLastCalledWith(false);
  });

  it("network back does not cut a lockout short", async () => {
    const { link, sockets, last, login } = setup();
    link.connect();
    await login();
    last().nodeClose(4429);
    link.networkBack();
    expect(sockets.length).toBe(1);
    await vi.advanceTimersByTimeAsync(59000);
    expect(sockets.length).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sockets.length).toBe(2);
  });

  it("network back does nothing while up or paused", async () => {
    const { link, sockets, login } = setup();
    link.connect();
    await login();
    link.networkBack();
    link.pause();
    link.networkBack();
    link.networkLost();
    expect(sockets.length).toBe(1);
    expect(link.state).toBe("paused");
  });

  it("pause closes cleanly, resumeLink reconnects", async () => {
    const { link, ev, sockets, login } = setup();
    link.connect();
    await login();
    link.pause();
    expect(sockets[0].closed).toBe(1000);
    expect(ev.onDown).toHaveBeenCalledTimes(1);
    expect(link.state).toBe("paused");
    await vi.advanceTimersByTimeAsync(60000);
    expect(sockets.length).toBe(1);
    link.resumeLink();
    expect(sockets.length).toBe(2);
    await login();
    expect(ev.onUp).toHaveBeenLastCalledWith(false);
  });

  it("disconnect ends with user and closes 1000", async () => {
    const { link, ev, sockets, login } = setup();
    link.connect();
    await login();
    link.disconnect();
    expect(sockets[0].closed).toBe(1000);
    expect(ev.onEnd).toHaveBeenCalledWith({ action: "user" });
    expect(ev.onDown).not.toHaveBeenCalled();
  });
});
