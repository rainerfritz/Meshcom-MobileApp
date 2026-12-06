import { describe, it, expect } from "vitest";
import {
  appLinkUrl, computeAuthMac, parseControl, closeAction, ResumeCounter, helloFrame,
  authMsg, resumeMsg,
} from "./AppLinkProtocol";

describe("appLinkUrl", () => {
  it("adds port and path", () => {
    expect(appLinkUrl("192.168.1.20")).toBe("ws://192.168.1.20:8002/applink");
    expect(appLinkUrl(" dk5en-1.local ")).toBe("ws://dk5en-1.local:8002/applink");
    expect(appLinkUrl("192.168.1.20:9000")).toBe("ws://192.168.1.20:9000/applink");
    expect(appLinkUrl("fe80::1")).toBe("ws://[fe80::1]:8002/applink");
  });

  it("rejects empty and URL-like input", () => {
    expect(appLinkUrl("")).toBeNull();
    expect(appLinkUrl("ws://1.2.3.4/x")).toBeNull();
    expect(appLinkUrl("a b")).toBeNull();
  });
});

describe("computeAuthMac", () => {
  // vectors from Python: hmac.new(pwd, b"MCAPPLINK1" + nonce, hashlib.sha256)
  it("matches the reference HMAC", async () => {
    expect(await computeAuthMac("secret", "000102030405060708090a0b0c0d0e0f"))
      .toBe("d9682ef87ae8fab2245f1e213ad150c0c66f4d4eeae96883339c22f3f1e9a4c0");
    expect(await computeAuthMac("abcdefghijklmn", "ffeeddccbbaa99887766554433221100"))
      .toBe("c6fb3793bcf87ab732c07ef5603f5890810d63b4ebed4b18d20709e936085ce0");
  });

  it("strips trailing spaces like the node", async () => {
    expect(await computeAuthMac("secret   ", "000102030405060708090a0b0c0d0e0f"))
      .toBe(await computeAuthMac("secret", "000102030405060708090a0b0c0d0e0f"));
  });

  it("refuses an empty password or a bad nonce", async () => {
    expect(await computeAuthMac("  ", "000102030405060708090a0b0c0d0e0f")).toBeNull();
    expect(await computeAuthMac("secret", "0001")).toBeNull();
    expect(await computeAuthMac("secret", "zz0102030405060708090a0b0c0d0e0f")).toBeNull();
  });
});

describe("parseControl", () => {
  it("reads the login messages", () => {
    expect(parseControl('{"t":"chal","v":2,"nonce":"ab","call":"DK5EN-1","fw":"4.35a","hw":"HELTEC_V3","x":1}'))
      .toEqual({ t: "chal", v: 2, nonce: "ab", call: "DK5EN-1", fw: "4.35a", hw: "HELTEC_V3" });
    expect(parseControl('{"t":"ok","mtu":257,"caps":["bye","status","resume"],"boot":3141592653}'))
      .toEqual({ t: "ok", mtu: 257, caps: ["bye", "status", "resume"], boot: 3141592653 });
    expect(parseControl('{"t":"ok","mtu":257}')).toEqual({ t: "ok", mtu: 257, caps: undefined, boot: undefined });
    expect(parseControl('{"t":"err","code":"auth"}')).toEqual({ t: "err", code: "auth" });
  });

  it("reads bye, sq and gap", () => {
    expect(parseControl('{"t":"bye","reason":"takeover","by":"lan","ip":"192.168.1.20"}'))
      .toEqual({ t: "bye", reason: "takeover", back: undefined, by: "lan", ip: "192.168.1.20" });
    expect(parseControl('{"t":"sq","n":1235}')).toEqual({ t: "sq", n: 1235 });
    expect(parseControl('{"t":"gap","from":1200,"to":1219}')).toEqual({ t: "gap", from: 1200, to: 1219 });
  });

  it("ignores unknown types and broken input", () => {
    expect(parseControl('{"t":"future"}')).toBeNull();
    expect(parseControl("not json")).toBeNull();
    expect(parseControl('{"t":"sq"}')).toBeNull();
    expect(parseControl("[1]")).toBeNull();
  });
});

describe("closeAction", () => {
  it("maps the contract close codes", () => {
    expect(closeAction(1000)).toBe("none");
    expect(closeAction(1001)).toBe("reconnect");
    expect(closeAction(1006)).toBe("reconnect");
    expect(closeAction(1009)).toBe("reconnect");
    expect(closeAction(4408)).toBe("reconnect");
    expect(closeAction(4401)).toBe("password");
    expect(closeAction(4403)).toBe("disabled");
    expect(closeAction(4409)).toBe("takenOver");
    expect(closeAction(4429)).toBe("lockedOut");
  });
});

describe("ResumeCounter", () => {
  it("counts in order, drops duplicates, reports holes", () => {
    const r = new ResumeCounter();
    r.onOk(7);
    expect(r.onSeq(1)).toBe("new");
    expect(r.onSeq(2)).toBe("new");
    expect(r.onSeq(2)).toBe("dup");
    expect(r.onSeq(4)).toBe("hole");
    expect(r.last).toBe(2);
    r.onGap(3, 3);
    expect(r.onSeq(4)).toBe("new");
  });

  it("starts over after a node reboot", () => {
    const r = new ResumeCounter();
    r.onOk(7);
    r.onSeq(1);
    r.onOk(7);
    expect(r.last).toBe(1);
    r.onOk(8);
    expect(r.last).toBe(0);
  });
});

describe("frames", () => {
  it("builds hello, auth and resume", () => {
    expect(Array.from(new Uint8Array(helloFrame().buffer))).toEqual([4, 0x10, 0x20, 0x30]);
    expect(authMsg("ab")).toBe('{"t":"auth","mac":"ab"}');
    expect(resumeMsg(3, 12)).toBe('{"t":"resume","boot":3,"last":12}');
  });
});
