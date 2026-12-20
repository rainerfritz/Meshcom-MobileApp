import { describe, expect, it } from "vitest";
import { normalizeNodeJson } from "./NodeJson";

describe("normalizeNodeJson", () => {
  it("fills a missing QNH in the WX json with the default", () => {
    const { data, fixed } = normalizeNodeJson({ TYP: "W", TEMP: 21.5, TOUT: 19.9, HUM: 52.6, PRES: 1007.2, ALT: 49, GAS: 41.3, CO2: 0 });
    expect(data.QNH).toBe(0);
    expect(data.TEMP).toBe(21.5);
    expect(data.VBUS).toBe(0);
    expect(fixed).toContain("QNH missing");
  });

  it("replaces null and unusable values, converts numeric strings", () => {
    const { data, fixed } = normalizeNodeJson({ TYP: "G", LAT: null, LON: "16.3167", ALT: "abc", SFIX: 1, DATE: 5 });
    expect(data.LAT).toBe(0);
    expect(data.LON).toBe(16.3167);
    expect(data.ALT).toBe(0);
    expect(data.SFIX).toBe(true);
    expect(data.DATE).toBe("5");
    expect(fixed).toEqual(expect.arrayContaining(["LAT=null", 'ALT="abc"']));
  });

  it("keeps the numeric node ID as a string and the GCB defaults", () => {
    const { data } = normalizeNodeJson({ TYP: "I", FWVER: "C 4.35 a", CALL: "OE1KFR-2", ID: 3215539008, BATV: 3.9 });
    expect(data.ID).toBe("3215539008");
    expect(data.GCB0).toBe(0);
    expect(data.BATV).toBe(3.9);
  });

  it("keeps fields the app does not know", () => {
    const { data, fixed } = normalizeNodeJson({ TYP: "IS2", CHG: "charging", CHGMA: 312, NEW: "x" });
    expect(data).toEqual({ TYP: "IS2", CHG: "charging", CHGMA: 312, NEW: "x" });
    expect(fixed).toEqual([]);
  });

  it("fills ATXT and NAME of the APRS settings", () => {
    const { data } = normalizeNodeJson({ TYP: "SA", SYMID: "/", SYMCD: "#" });
    expect(data.ATXT).toBe("");
    expect(data.NAME).toBe("");
  });

  it("fills UTCOF and MQRG of the node settings", () => {
    const { data } = normalizeNodeJson({ TYP: "SN", GW: false });
    expect(data.UTCOF).toBe(0);
    expect(data.MQRG).toBe(0);
    expect(data.DISP).toBe(true);
  });

  it("passes the optional fw 4.41a keys of W and S1 through and never invents them", () => {
    const w = normalizeNodeJson({ TYP: "W", TEMP: 3.2, UVI: 2.5, WSPD: 12.3, WGST: 20.1 });
    expect(w.data.UVI).toBe(2.5);
    expect(w.data.WSPD).toBe(12.3);
    expect(w.data.WGST).toBe(20.1);
    const s1 = normalizeNodeJson({ TYP: "S1", SHT: false, SHTF: false, "226TX": true, WINDC: 2.4000001 });
    expect(s1.data["226TX"]).toBe(true);
    expect(s1.data.WINDC).toBe(2.4000001);
    const bare = normalizeNodeJson({ TYP: "S1", SHT: false });
    expect("226TX" in bare.data).toBe(false);
    expect("WINDC" in bare.data).toBe(false);
    expect("UVI" in normalizeNodeJson({ TYP: "W" }).data).toBe(false);
  });

  it("leaves types without defaults untouched", () => {
    const mh = { TYP: "MH", CALL: "OE1KFR-2" };
    expect(normalizeNodeJson(mh).data).toBe(mh);
    expect(normalizeNodeJson({ TYP: "AL", ON: 1 }).fixed).toEqual([]);
  });

  it("does not turn missing validity keys of W into 0 and keeps them when sent", () => {
    const old = normalizeNodeJson({ TYP: "W", TEMP: 21.5, QNH: 1000 });
    expect("VOK" in old.data).toBe(false);
    expect("VBAD" in old.data).toBe(false);
    expect("UVI" in old.data).toBe(false);
    const nw = normalizeNodeJson({ TYP: "W", TEMP: 21.5, VOK: 1, VBAD: 4, UVI: 0 });
    expect(nw.data.VOK).toBe(1);
    expect(nw.data.VBAD).toBe(4);
    expect(nw.data.UVI).toBe(0);
  });

  it("does not add the INA226 keys to an S1 of a node without INA226", () => {
    const { data } = normalizeNodeJson({ TYP: "S1", SHT: false, SHTF: false });
    for (const k of ["226", "INA226", "SHUNT", "IMAX", "SAMP", "226F"]) expect(k in data).toBe(false);
    const withIna = normalizeNodeJson({ TYP: "S1", SHT: false, SHTF: false, "226F": false, "226": true });
    expect(withIna.data.INA226).toBe(false);
    expect(withIna.data.SHUNT).toBe(0);
  });
});
