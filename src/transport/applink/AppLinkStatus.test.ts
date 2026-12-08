import { describe, it, expect } from "vitest";
import { parseAlJson, overLanPlan, usedOverLan } from "./AppLinkStatus";

describe("parseAlJson", () => {
  it("reads the AL answer", () => {
    expect(parseAlJson({ TYP: "AL", ON: 1, IP: "10.0.0.32", PORT: 8002, PW: 1, SES: 0 }, 5)).toEqual(
      { on: true, ip: "10.0.0.32", port: 8002, pw: true, ses: false, at: 5 });
  });
  it("ignores other JSON", () => {
    expect(parseAlJson({ TYP: "SW", IP: "1.2.3.4" })).toBeNull();
    expect(parseAlJson({ TYP: "AL" })).toBeNull();
  });
});

describe("overLanPlan", () => {
  it("a node without AppLink (no AL in SW) is not supported", () => {
    expect(overLanPlan({ IP: "10.0.0.32" }).supported).toBe(false);
    expect(overLanPlan(null).supported).toBe(false);
  });
  it("AppLink on with password: nothing to set", () => {
    expect(overLanPlan({ IP: "10.0.0.32", AL: 1, ALPW: 1 })).toEqual(
      { supported: true, ip: "10.0.0.32", setPassword: false, enable: false });
  });
  it("off and without password: set both", () => {
    expect(overLanPlan({ IP: "10.0.0.32", AL: 0, ALPW: 0 })).toEqual(
      { supported: true, ip: "10.0.0.32", setPassword: true, enable: true });
  });
  it("no usable address without a LAN connection", () => {
    expect(overLanPlan({ IP: "0.0.0.0", AL: 0, ALPW: 1 }).ip).toBe("");
    expect(overLanPlan({ IP: "", AL: 0, ALPW: 1 }).ip).toBe("");
  });
});

describe("usedOverLan", () => {
  const used = { host: "10.0.0.32", call: "OE1KFR-7", lastSeen: 1000 };
  it("a saved node that was connected over the LAN", () => {
    expect(usedOverLan([used], "10.0.0.32", "")).toBe(true);
    expect(usedOverLan([{ ...used, host: "oe1kfr-7.local" }], "10.0.0.32", "oe1kfr-7")).toBe(true);
  });
  it("saved but never connected, or not saved", () => {
    expect(usedOverLan([{ ...used, lastSeen: 0 }], "10.0.0.32", "OE1KFR-7")).toBe(false);
    expect(usedOverLan([], "10.0.0.32", "OE1KFR-7")).toBe(false);
    expect(usedOverLan([used], "10.0.0.33", "OE1KFR-1")).toBe(false);
  });
  it("an unset callsign matches nothing", () => {
    expect(usedOverLan([{ ...used, host: "x", call: "XX" }], "", "XX")).toBe(false);
  });
});
